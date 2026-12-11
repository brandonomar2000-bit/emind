// Fase 5: la alternativa ganadora se convierte en problema operacionalizado
// (pregunta, variables, mecanismo, evidencia esperada, condición de refutación).

import { handleOptions, jsonResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/db.ts";
import { callClaude, parseJsonLoose } from "../_shared/llm.ts";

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
    return jsonResponse({ error: String(e?.message ?? e) }, 500);
  }
});
