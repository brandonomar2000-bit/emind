// Fase 1: Contexto. Registra objetivo/audiencia/dominio/restricciones y congela
// la intención original (I*0, version 0).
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

Deno.serve(async (req) => {
  const pre = handleOptions(req);
  if (pre) return pre;

  try {
    const { objetivo, audiencia, dominio, restricciones } = await req.json();
    if (!objetivo || typeof objetivo !== "string" || !objetivo.trim()) {
      return jsonResponse({ error: "objetivo es requerido" }, 400);
    }

    const db = serviceClient();

    const { data: sesion, error: errSesion } = await db
      .from("research_sessions")
      .insert({ objetivo, audiencia, dominio, restricciones, status: "contexto" })
      .select()
      .single();
    if (errSesion) throw errSesion;

    const { data: intencion, error: errIntencion } = await db
      .from("intenciones")
      .insert({ session_id: sesion.id, version: 0, texto: objetivo })
      .select()
      .single();
    if (errIntencion) throw errIntencion;

    return jsonResponse({ sesion, intencion });
  } catch (e) {
    console.error(e);
    return jsonResponse({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
