// Llamadas a las 2 familias de LLM del panel. Nunca se llaman desde el cliente:
// solo desde estas Edge Functions, con las keys guardadas como secrets de Supabase.

const ANTHROPIC_MODEL = Deno.env.get("ANTHROPIC_MODEL") ?? "claude-sonnet-5-5";
const GEMINI_MODEL = Deno.env.get("GEMINI_MODEL") ?? "gemini-flash-latest";

export function parseJsonLoose(texto: string): unknown {
  let limpio = texto.trim();
  // Defensa contra fences de markdown (```json ... ```), que algunos modelos agregan
  // aunque se les pida JSON puro.
  limpio = limpio.replace(/^```(json)?/i, "").replace(/```$/i, "").trim();
  try {
    return JSON.parse(limpio);
  } catch {
    const inicioArr = limpio.indexOf("[");
    const inicioObj = limpio.indexOf("{");
    const inicio =
      inicioArr === -1 ? inicioObj : inicioObj === -1 ? inicioArr : Math.min(inicioArr, inicioObj);
    const fin = Math.max(limpio.lastIndexOf("]"), limpio.lastIndexOf("}"));
    if (inicio >= 0 && fin > inicio) {
      return JSON.parse(limpio.slice(inicio, fin + 1));
    }
    throw new Error(`No se pudo parsear JSON de la respuesta del modelo: ${texto.slice(0, 200)}`);
  }
}

export async function callClaude(systemPrompt: string, userPrompt: string): Promise<string> {
  const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
  if (!apiKey) throw new Error("Falta el secret ANTHROPIC_API_KEY en el proyecto de Supabase.");

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: ANTHROPIC_MODEL,
      max_tokens: 2048,
      system: systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
    }),
  });

  if (!res.ok) {
    const detalle = await res.text();
    throw new Error(`Anthropic API (${res.status}): ${detalle.slice(0, 300)}`);
  }
  const data = await res.json();
  return data.content?.[0]?.text ?? "";
}

export async function callGemini(systemPrompt: string, userPrompt: string): Promise<string> {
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

  if (!res.ok) {
    const detalle = await res.text();
    throw new Error(`Gemini API (${res.status}): ${detalle.slice(0, 300)}`);
  }
  const data = await res.json();
  return data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
}

export const AGENTE_CLAUDE = ANTHROPIC_MODEL;
export const AGENTE_GEMINI = GEMINI_MODEL;
