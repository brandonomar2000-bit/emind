// Fase 5: la alternativa ganadora se convierte en problema operacionalizado
// (pregunta, variables, mecanismo, evidencia esperada, condición de refutación).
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

const ANTHROPIC_MODEL = Deno.env.get("ANTHROPIC_MODEL") ?? "claude-sonnet-5-5";

function parseJsonLoose(texto: string): unknown {
  let limpio = texto.trim();
  limpio = limpio.replace(/^```(json)?/i, "").replace(/```$/i, "").trim();
  try {
    return JSON.parse(limpio);
  } catch {
    const inicioArr = limpio.indexOf("[");
    const inicioObj = limpio.indexOf("{");
    const inicio = inicioArr === -1 ? inicioObj : inicioObj === -1 ? inicioArr : Math.min(inicioArr, inicioObj);
    const fin = Math.max(limpio.lastIndexOf("]"), limpio.lastIndexOf("}"));
    if (inicio >= 0 && fin > inicio) return JSON.parse(limpio.slice(inicio, fin + 1));
    throw new Error(`No se pudo parsear JSON de la respuesta del modelo: ${texto.slice(0, 200)}`);
  }
}

async function callClaude(systemPrompt: string, userPrompt: string): Promise<string> {
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) throw new Error("Falta el secret ANTHROPIC_API_KEY en el proyecto de Supabase.");
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: 2048,
      system: systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
    }),
  });
  if (!res.ok) throw new Error(`Anthropic API (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return data.content?.[0]?.text ?? "";
}

interface OperacionalizadoRaw {
  pregunta_investigacion: string;
  variables: string;
  mecanismo: string;
  evidencia_esperada: string;
  condicion_refutacion: string;
}

const SYSTEM = `Convierte una formulación de investigación ya aprobada en un problema
operacionalizado y falsable. Responde SOLO con un objeto JSON con las claves exactas:
pregunta_investigacion, variables, mecanismo, evidencia_esperada, condicion_refutacion.
condicion_refutacion debe ser una condición concreta y observable bajo la cual la hipótesis
se consideraría refutada, no una vaguedad. Sin texto adicional ni markdown.`;

Deno.serve(async (req) => {
  const pre = handleOptions(req);
  if (pre) return pre;

  try {
    const { alternativa_id } = await req.json();
    if (!alternativa_id) return jsonResponse({ error: "alternativa_id es requerido" }, 400);

    const db = serviceClient();
    const { data: alternativa, error: errAlt } = await db
      .from("alternativas")
      .select("*")
      .eq("id", alternativa_id)
      .single();
    if (errAlt || !alternativa) return jsonResponse({ error: "Alternativa no encontrada" }, 404);

    const raw = await callClaude(SYSTEM, alternativa.texto);
    const operacionalizado = parseJsonLoose(raw) as OperacionalizadoRaw;

    const { data: insertado, error: errInsert } = await db
      .from("problemas_operacionalizados")
      .insert({
        alternativa_id,
        pregunta_investigacion: operacionalizado.pregunta_investigacion,
        variables: operacionalizado.variables,
        mecanismo: operacionalizado.mecanismo,
        evidencia_esperada: operacionalizado.evidencia_esperada,
        condicion_refutacion: operacionalizado.condicion_refutacion,
      })
      .select()
      .single();
    if (errInsert) throw errInsert;

    await db
      .from("research_sessions")
      .update({ status: "operacionalizacion" })
      .eq("id", alternativa.session_id);

    return jsonResponse({ problema_operacionalizado: insertado });
  } catch (e) {
    console.error(e);
    return jsonResponse({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
