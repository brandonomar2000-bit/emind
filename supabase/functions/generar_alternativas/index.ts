// Fase 3+4 fusionadas: Divergencia (el panel genera alternativas) + Poda
// (Agente de Coherencia: compuertas no compensables, nunca un promedio).
// Archivo autocontenido para pegar directo en el Dashboard de Supabase.
//
// Límite honesto de esta demo: la compuerta factual no verifica fuentes contra
// internet real; cada modelo debe marcar "no_verificable" cualquier afirmación sin
// respaldo citable, y la compuerta solo pasa si no quedan afirmaciones así.
// La compuerta de fidelidad de intención también es parcialmente autorreferencial
// (el mismo modelo que generó la alternativa la juzga), lo cual el propio paper en
// el que se basa este prototipo señala como fuente de sesgo conocida.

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
function diversidad(pesos: number[]) {
  const suma = pesos.reduce((a, b) => a + b, 0) || 1;
  const normalizados = pesos.map((p) => p / suma);
  const d = shannonEntropyNats(normalizados);
  const alternativasEfectivas = Math.exp(d);
  const ln2 = Math.log(2);
  const dentroDeBanda = d >= ln2 - 1e-9 && d <= 2 * ln2 + 1e-9;
  return { d, alternativasEfectivas, dentroDeBanda };
}
function qRhoGeometrico(valores: number[]): number {
  const normalizados = valores.map((v) => v / 5);
  const producto = normalizados.reduce((a, b) => a * b, 1);
  return Math.pow(producto, 1 / normalizados.length);
}

// ---------- función ----------
interface CandidataRaw {
  texto: string;
  n: number;
  p: number;
  c: number;
  f: number;
  t: number;
  peso: number;
  compuerta_factual: boolean;
  compuerta_intencion: boolean;
  compuerta_consentimiento: boolean;
  motivo_rechazo: string;
}

function systemGenerador(intencionOriginal: string) {
  return `Eres parte de un panel que propone formulaciones alternativas de un problema de
investigación, y además las audita con honestidad, no con benevolencia.

Propón 2 alternativas de formulación distintas entre sí. Para cada una, evalúa en escala 1 a 5
(N=nitidez, P=propósito claro, C=coherencia interna, F=falsabilidad, T=transversalidad/alcance),
asigna un peso de 0 a 1 que refleje tu confianza relativa en que esa alternativa es la mejor
lectura de la intención del investigador (los pesos de tus 2 alternativas no tienen que sumar 1),
y aplica 3 compuertas de forma estricta y NO compensable:

- compuerta_factual: false si la alternativa afirma algo fáctico sin respaldo citable o
  verificable; marca explícitamente cualquier afirmación "no_verificable".
- compuerta_intencion: false si la alternativa se aleja de lo que el investigador pidió
  originalmente. Intención original literal, contra la que debes juzgar con escepticismo,
  no con indulgencia: "${intencionOriginal}"
- compuerta_consentimiento: false solo si la alternativa requeriría datos personales o
  sensibles sin base de consentimiento declarada; en esta demo, por defecto true salvo que
  la propia alternativa lo contradiga.

Responde SOLO con un array JSON de 2 objetos con las claves exactas:
texto, n, p, c, f, t, peso, compuerta_factual, compuerta_intencion, compuerta_consentimiento,
motivo_rechazo (string, vacío si todas las compuertas pasan).
Sin texto adicional ni markdown.`;
}

Deno.serve(async (req) => {
  const pre = handleOptions(req);
  if (pre) return pre;

  try {
    const { session_id, intencion_version_id, metrica_diagnostico_id, aclaracion_respuesta } =
      await req.json();
    if (!session_id || !intencion_version_id) {
      return jsonResponse({ error: "session_id e intencion_version_id son requeridos" }, 400);
    }

    const db = serviceClient();

    if (aclaracion_respuesta && metrica_diagnostico_id) {
      await db
        .from("aclaraciones")
        .update({ respuesta: aclaracion_respuesta })
        .eq("metrica_diagnostico_id", metrica_diagnostico_id)
        .is("respuesta", null);
    }

    const [{ data: sesion, error: errSesion }, { data: intencion, error: errIntencion }] =
      await Promise.all([
        db.from("research_sessions").select("*").eq("id", session_id).single(),
        db.from("intenciones").select("*").eq("id", intencion_version_id).single(),
      ]);
    if (errSesion || !sesion) return jsonResponse({ error: "Sesión no encontrada" }, 404);
    if (errIntencion || !intencion) return jsonResponse({ error: "Intención no encontrada" }, 404);

    let contexto = `Objetivo: ${sesion.objetivo}
Audiencia: ${sesion.audiencia ?? "no especificada"}
Dominio: ${sesion.dominio ?? "no especificado"}
Restricciones: ${sesion.restricciones ?? "ninguna"}
Intención registrada: ${intencion.texto}`;
    if (aclaracion_respuesta) {
      contexto += `\nAclaración del investigador: ${aclaracion_respuesta}`;
    }

    const system = systemGenerador(intencion.texto);
    const [claudeRaw, geminiRaw] = await Promise.all([
      callClaude(system, contexto),
      callGemini(system, contexto),
    ]);

    const candidatasClaude = (parseJsonLoose(claudeRaw) as CandidataRaw[]).map((c) => ({
      ...c,
      agente: AGENTE_CLAUDE,
    }));
    const candidatasGemini = (parseJsonLoose(geminiRaw) as CandidataRaw[]).map((c) => ({
      ...c,
      agente: AGENTE_GEMINI,
    }));
    const candidatas = [...candidatasClaude, ...candidatasGemini];

    const procesadas = candidatas.map((c) => {
      const pasaCompuertas =
        Boolean(c.compuerta_factual) && Boolean(c.compuerta_intencion) && Boolean(c.compuerta_consentimiento);
      const qRho = pasaCompuertas ? qRhoGeometrico([c.n, c.p, c.c, c.f, c.t]) : null;
      return { ...c, pasaCompuertas, qRho };
    });

    const queEntranEnDiversidad = procesadas.filter((p) => p.pasaCompuertas);
    const mejorQRho = Math.max(0, ...queEntranEnDiversidad.map((p) => p.qRho ?? 0));

    const filasAlternativas = procesadas.map((p) => ({
      session_id,
      intencion_version_id,
      agente: p.agente,
      texto: p.texto,
      n_valor: p.n,
      p_valor: p.p,
      c_valor: p.c,
      f_valor: p.f,
      t_valor: p.t,
      q_rho: p.qRho,
      compuerta_factual: Boolean(p.compuerta_factual),
      compuerta_intencion: Boolean(p.compuerta_intencion),
      compuerta_consentimiento: Boolean(p.compuerta_consentimiento),
      decision: !p.pasaCompuertas
        ? "rechazada"
        : p.qRho === mejorQRho
        ? "pasa_recomendada"
        : "pasa_archivada",
      motivo_rechazo: p.motivo_rechazo || null,
    }));

    const { data: alternativasInsertadas, error: errAlt } = await db
      .from("alternativas")
      .insert(filasAlternativas)
      .select();
    if (errAlt) throw errAlt;

    const pesos = queEntranEnDiversidad.map((p) => Number(p.peso) || 0.01);
    const { d, alternativasEfectivas, dentroDeBanda } =
      pesos.length > 0 ? diversidad(pesos) : { d: 0, alternativasEfectivas: 0, dentroDeBanda: false };

    const { data: metricaDivergencia, error: errDiv } = await db
      .from("metricas_divergencia")
      .insert({
        session_id,
        diversidad_d: d,
        alternativas_efectivas: alternativasEfectivas,
        dentro_de_banda: dentroDeBanda,
      })
      .select()
      .single();
    if (errDiv) throw errDiv;

    await db.from("research_sessions").update({ status: "divergencia_poda" }).eq("id", session_id);

    return jsonResponse({ alternativas: alternativasInsertadas, metrica_divergencia: metricaDivergencia });
  } catch (e) {
    console.error(e);
    return jsonResponse({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
