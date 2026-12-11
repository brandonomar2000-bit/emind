// Fase 2: Diagnóstico.
// Panel de 2 familias genera interpretaciones de la intención vigente; se agrupan
// por significado; se mide la ambigüedad residual (Shannon + Miller-Madow) y se
// decide, con la regla de Fano, si hace falta preguntarle al investigador.

import { handleOptions, jsonResponse } from "../_shared/cors.ts";
import { serviceClient } from "../_shared/db.ts";
import { callClaude, callGemini, parseJsonLoose, AGENTE_CLAUDE, AGENTE_GEMINI } from "../_shared/llm.ts";
import { diagnosticar as calcularDiagnostico } from "../_shared/entropy.ts";

const SYSTEM_INTERPRETE = `Eres parte de un panel que interpreta intenciones de investigación ambiguas.
Dada la intención de un investigador y su contexto, propone 3 interpretaciones distintas y
plausibles de qué está tratando de averiguar realmente. No evalúes cuál es mejor, solo
genera variantes genuinamente distintas entre sí (no reformulaciones cosméticas).
Responde SOLO con un array JSON de 3 strings, sin texto adicional ni markdown.`;

const SYSTEM_CLUSTER = `Eres un clasificador semántico. Dada una lista numerada de interpretaciones de una
misma intención de investigación, agrúpalas por significado: dos interpretaciones van en el
mismo grupo solo si llevarían a conclusiones de investigación intercambiables. Responde SOLO
con un array JSON de enteros (uno por cada interpretación, en el mismo orden, empezando en 0),
donde el entero es el id de grupo. Sin texto adicional ni markdown.`;

Deno.serve(async (req) => {
  const pre = handleOptions(req);
  if (pre) return pre;

  try {
    const { session_id, intencion_version_id, epsilon_z } = await req.json();
    if (!session_id || !intencion_version_id) {
      return jsonResponse({ error: "session_id e intencion_version_id son requeridos" }, 400);
    }
    const epsilonZ = typeof epsilon_z === "number" ? epsilon_z : 0.10;

    const db = serviceClient();

    const [{ data: sesion, error: errSesion }, { data: intencion, error: errIntencion }] =
      await Promise.all([
        db.from("research_sessions").select("*").eq("id", session_id).single(),
        db.from("intenciones").select("*").eq("id", intencion_version_id).single(),
      ]);
    if (errSesion || !sesion) return jsonResponse({ error: "Sesión no encontrada" }, 404);
    if (errIntencion || !intencion) return jsonResponse({ error: "Intención no encontrada" }, 404);

    const contexto = `Objetivo: ${sesion.objetivo}
Audiencia: ${sesion.audiencia ?? "no especificada"}
Dominio: ${sesion.dominio ?? "no especificado"}
Restricciones: ${sesion.restricciones ?? "ninguna"}
Intención registrada: ${intencion.texto}`;

    const [claudeRaw, geminiRaw] = await Promise.all([
      callClaude(SYSTEM_INTERPRETE, contexto),
      callGemini(SYSTEM_INTERPRETE, contexto),
    ]);

    const interpretacionesClaude = parseJsonLoose(claudeRaw) as string[];
    const interpretacionesGemini = parseJsonLoose(geminiRaw) as string[];

    const todas = [
      ...interpretacionesClaude.map((texto) => ({ agente: AGENTE_CLAUDE, texto })),
      ...interpretacionesGemini.map((texto) => ({ agente: AGENTE_GEMINI, texto })),
    ];

    const listaNumerada = todas.map((i, idx) => `${idx}. ${i.texto}`).join("\n");
    const grupoRaw = await callClaude(SYSTEM_CLUSTER, listaNumerada);
    const grupos = parseJsonLoose(grupoRaw) as number[];

    if (grupos.length !== todas.length) {
      throw new Error("El clasificador no devolvió un grupo por cada interpretación.");
    }

    const resultado = calcularDiagnostico(grupos, epsilonZ);

    const { data: interpretacionesInsertadas, error: errInsertInterp } = await db
      .from("interpretaciones")
      .insert(
        todas.map((item, idx) => ({
          session_id,
          intencion_version_id,
          agente: item.agente,
          texto: item.texto,
          grupo_semantico: grupos[idx],
        })),
      )
      .select();
    if (errInsertInterp) throw errInsertInterp;

    const { data: metrica, error: errMetrica } = await db
      .from("metricas_diagnostico")
      .insert({
        session_id,
        intencion_version_id,
        er: resultado.er,
        er_corregida: resultado.erCorregida,
        p_max: resultado.pMax,
        umbral_epsilon: epsilonZ,
        requiere_pregunta: resultado.requierePregunta,
        n_min: resultado.nMin,
      })
      .select()
      .single();
    if (errMetrica) throw errMetrica;

    let aclaracion = null;
    if (resultado.requierePregunta) {
      const representantesPorGrupo = new Map<number, string>();
      todas.forEach((item, idx) => {
        const g = grupos[idx];
        if (!representantesPorGrupo.has(g)) representantesPorGrupo.set(g, item.texto);
      });
      const pregunta =
        `Tu intención admite al menos ${resultado.numClases} lecturas distintas. ` +
        `¿Cuál refleja mejor lo que buscas, o ninguna?\n` +
        [...representantesPorGrupo.entries()]
          .map(([g, texto]) => `(${g + 1}) ${texto}`)
          .join("\n");

      const { data: aclaracionInsertada, error: errAclaracion } = await db
        .from("aclaraciones")
        .insert({ metrica_diagnostico_id: metrica.id, pregunta })
        .select()
        .single();
      if (errAclaracion) throw errAclaracion;
      aclaracion = aclaracionInsertada;
    }

    await db.from("research_sessions").update({ status: "diagnostico" }).eq("id", session_id);

    return jsonResponse({
      interpretaciones: interpretacionesInsertadas,
      metrica,
      aclaracion,
    });
  } catch (e) {
    console.error(e);
    return jsonResponse({ error: String(e?.message ?? e) }, 500);
  }
});
