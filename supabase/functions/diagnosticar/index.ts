// Fase 2: Diagnóstico. Archivo autocontenido para pegar directo en el Dashboard
// de Supabase (Edge Functions -> Create a new function), sin dependencias locales.
//
// Panel de 2 familias genera interpretaciones de la intención vigente; se agrupan
// por significado; se mide la ambigüedad residual (Shannon + Miller-Madow) y se
// decide, con la regla de Fano, si hace falta preguntarle al investigador.

import { createClient } from "jsr:@supabase/supabase-js@2";

// ---------- cors ----------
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

// ---------- db ----------
function serviceClient() {
  const url = Deno.env.get("SUPABASE_URL")!;
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SECRET_KEY")!;
  return createClient(url, key, { auth: { persistSession: false } });
}

// ---------- llm ----------
const ANTHROPIC_MODEL = Deno.env.get("ANTHROPIC_MODEL") ?? "claude-sonnet-5-5";
const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") ?? "gemini-flash-latest";
const AGENTE_CLAUDE = ANTHROPIC_MODEL;
const AGENTE_GEMINI = GEMINI_MODEL;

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

async function callGemini(systemPrompt: string, userPrompt: string): Promise<string> {
  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) throw new Error("Falta el secret GEMINI_API_KEY en el proyecto de Supabase.");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: { responseMimeType: "application/json" },
    }),
  });
  if (!res.ok) throw new Error(`Gemini API (${res.status}): ${(await res.text()).slice(0, 300)}`);
  const data = await res.json();
  return data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
}

// ---------- entropy ----------
function shannonEntropyNats(frecuencias: number[]): number {
  let h = 0;
  for (const p of frecuencias) if (p > 0) h += -p * Math.log(p);
  return h;
}
function millerMadowCorrection(h: number, numClases: number, n: number): number {
  if (n <= 0) return h;
  return h + (numClases - 1) / (2 * n);
}
function binaryEntropyNats(eps: number): number {
  if (eps <= 0 || eps >= 1) return 0;
  return -eps * Math.log(eps) - (1 - eps) * Math.log(1 - eps);
}
function fanoMinQuestions(erCorregida: number, epsilon: number, m: number): number {
  if (m < 2) return 0;
  const epsValido = Math.min(Math.max(epsilon, 1e-6), 1 - 1 / m - 1e-6);
  const termino = erCorregida - binaryEntropyNats(epsValido) - epsValido * Math.log(m - 1);
  if (termino <= 0) return 0;
  return Math.ceil(termino / Math.log(2));
}
function frecuenciasPorGrupo(grupos: number[]) {
  const conteo = new Map<number, number>();
  for (const g of grupos) conteo.set(g, (conteo.get(g) ?? 0) + 1);
  const n = grupos.length;
  const frecuencias = [...conteo.values()].map((c) => c / n);
  return { frecuencias, numClases: conteo.size };
}
function calcularDiagnostico(grupos: number[], epsilonZ: number) {
  const { frecuencias, numClases } = frecuenciasPorGrupo(grupos);
  const er = shannonEntropyNats(frecuencias);
  const erCorregida = millerMadowCorrection(er, numClases, grupos.length);
  const pMax = Math.max(...frecuencias);
  const requierePregunta = numClases >= 2 && pMax < 1 - epsilonZ;
  const nMin = requierePregunta ? fanoMinQuestions(erCorregida, epsilonZ, numClases) : 0;
  return { er, erCorregida, pMax, requierePregunta, nMin, numClases };
}

// ---------- función ----------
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
        [...representantesPorGrupo.entries()].map(([g, texto]) => `(${g + 1}) ${texto}`).join("\n");

      const { data: aclaracionInsertada, error: errAclaracion } = await db
        .from("aclaraciones")
        .insert({ metrica_diagnostico_id: metrica.id, pregunta })
        .select()
        .single();
      if (errAclaracion) throw errAclaracion;
      aclaracion = aclaracionInsertada;
    }

    await db.from("research_sessions").update({ status: "diagnostico" }).eq("id", session_id);

    return jsonResponse({ interpretaciones: interpretacionesInsertadas, metrica, aclaracion });
  } catch (e) {
    console.error(e);
    return jsonResponse({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
