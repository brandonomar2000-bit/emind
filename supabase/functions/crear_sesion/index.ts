// Fase 1: Contexto. Registra objetivo/audiencia/dominio/restricciones y congela
// la intención original (I*0, version 0).

import { handleOptions, jsonResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/db.ts";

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
    return jsonResponse({ error: String(e?.message ?? e) }, 500);
  }
});
