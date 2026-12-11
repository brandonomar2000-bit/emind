// Fase 6: Confirmación. Se calcula U (certeza no autorizada, Ecuación 9) y, si la
// intención cambió, se versiona (I*0 -> I*1) en vez de sobrescribir.
// Archivo autocontenido para pegar directo en el Dashboard de Supabase.

import { createClient } from "jsr:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
function handleOptions(req: Request): Response | null {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  return null;
}
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
function serviceClient() {
  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY")!;
  return createClient(url, key, { auth: { persistSession: false } });
}

function certezaNoAutorizada(erOriginalNats: number, numAclaracionesRespondidas: number): number {
  const ln2 = Math.log(2);
  return erOriginalNats - numAclaracionesRespondidas * ln2;
}

interface ProblemaConAlternativa {
  alternativas: { session_id: string; intencion_version_id: string };
}

Deno.serve(async (req) => {
  const pre = handleOptions(req);
  if (pre) return pre;

  try {
    const { problema_operacionalizado_id, decision_humana, cambio_intencion, nuevo_texto_intencion } =
      await req.json();
    if (!problema_operacionalizado_id || !decision_humana) {
      return jsonResponse({ error: "problema_operacionalizado_id y decision_humana son requeridos" }, 400);
    }

    const db = serviceClient();

    const { data: problema, error: errProblema } = await db
      .from("problemas_operacionalizados")
      .select("*, alternativas(session_id, intencion_version_id)")
      .eq("id", problema_operacionalizado_id)
      .single();
    if (errProblema || !problema) return jsonResponse({ error: "Problema no encontrado" }, 404);

    const { alternativas: alternativaRef } = problema as unknown as ProblemaConAlternativa;
    const sessionId = alternativaRef.session_id;
    const intencionVersionId = alternativaRef.intencion_version_id;

    const { data: primeraMetrica, error: errMetrica } = await db
      .from("metricas_diagnostico")
      .select("*")
      .eq("session_id", sessionId)
      .order("created_at", { ascending: true })
      .limit(1)
      .single();
    if (errMetrica || !primeraMetrica) return jsonResponse({ error: "No hay diagnóstico previo" }, 404);

    const { data: metricasSesion } = await db
      .from("metricas_diagnostico")
      .select("id")
      .eq("session_id", sessionId);
    const idsMetricas = (metricasSesion ?? []).map((m) => m.id);

    const { count: numRespondidas } = await db
      .from("aclaraciones")
      .select("id", { count: "exact", head: true })
      .in("metrica_diagnostico_id", idsMetricas.length ? idsMetricas : ["00000000-0000-0000-0000-000000000000"])
      .not("respuesta", "is", null);

    const uValor = certezaNoAutorizada(primeraMetrica.er, numRespondidas ?? 0);

    let nuevaIntencionVersionId: string | null = null;
    if (cambio_intencion && nuevo_texto_intencion) {
      const { data: actual } = await db
        .from("intenciones")
        .select("version")
        .eq("id", intencionVersionId)
        .single();
      const { data: nuevaIntencion, error: errNueva } = await db
        .from("intenciones")
        .insert({
          session_id: sessionId,
          version: (actual?.version ?? 0) + 1,
          texto: nuevo_texto_intencion,
          parent_version_id: intencionVersionId,
          motivo_cambio: "ajuste en confirmación (fase 6)",
        })
        .select()
        .single();
      if (errNueva) throw errNueva;
      nuevaIntencionVersionId = nuevaIntencion.id;
    }

    const { data: confirmacion, error: errConfirmacion } = await db
      .from("confirmaciones")
      .insert({
        problema_operacionalizado_id,
        u_valor: uValor,
        cambio_intencion: Boolean(cambio_intencion),
        nueva_intencion_version_id: nuevaIntencionVersionId,
        decision_humana,
      })
      .select()
      .single();
    if (errConfirmacion) throw errConfirmacion;

    await db.from("research_sessions").update({ status: "cerrado" }).eq("id", sessionId);

    return jsonResponse({ confirmacion });
  } catch (e) {
    console.error(e);
    return jsonResponse({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
