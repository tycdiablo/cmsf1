// Gemini con respaldo, compartido por generate-news, press-room y ai-assist.
// Orden: GEMINI_MODEL (si está) → los de esta lista → GEMINI_FALLBACK_MODELS (secret opcional, separados por coma).
// Probados el 24/12: hydrogen 3 s, flash-lite 1 s, flash a veces saturado; helium existe pero no contestó en 35 s, por eso va último.
const MODELS = ['gemini-4-hydrogen', 'gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-helium'];
const RETRY = new Set([404, 408, 429, 500, 502, 503, 504]);
const API = 'https://generativelanguage.googleapis.com/v1beta/models';

export function modelChain(): string[] {
  const extra = (Deno.env.get('GEMINI_FALLBACK_MODELS') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return [...new Set([Deno.env.get('GEMINI_MODEL') || MODELS[0], ...MODELS, ...extra])];
}

/** Prueba modelo por modelo sin pasarse de `budgetMs` en total: si nadie contesta, falla a tiempo para usar la plantilla. */
export async function geminiRequest(key: string, body: unknown, budgetMs = 90000): Promise<{ data: any; model: string }> {
  const end = Date.now() + budgetMs;
  let last = 'error desconocido';
  for (let round = 0; round < 2; round++) {
    for (const model of modelChain()) {
      const left = end - Date.now();
      if (left < 3000) break;
      let res: Response, data: any;
      try {
        res = await fetch(`${API}/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(body), signal: AbortSignal.timeout(Math.min(35000, left)),
        });
        data = await res.json();
      } catch { last = `${model}: no respondió a tiempo`; continue; }
      if (res.ok) return { data, model };
      const msg = data?.error?.message ?? 'error desconocido';
      last = `${model} respondió ${res.status}: ${msg}`;
      // Saturado, sin cuota o modelo que no existe → el próximo. Otro error (clave, pedido mal armado) corta.
      if (!RETRY.has(res.status) && !/overload|high demand|unavailable|quota/i.test(msg)) throw new Error(`Gemini respondió ${res.status}: ${msg}`);
    }
    if (round === 0 && end - Date.now() > 8000) await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Gemini está saturado en todos sus modelos ahora (${last}). Probá de nuevo en unos minutos.`);
}

/** Modelos que la clave puede usar para escribir texto. */
export async function listModels(key: string): Promise<string[]> {
  const r = await fetch(`${API}?pageSize=200`, { headers: { 'x-goog-api-key': key }, signal: AbortSignal.timeout(15000) });
  const d = await r.json();
  return (d.models ?? []).filter((m: any) => m.supportedGenerationMethods?.includes('generateContent')).map((m: any) => String(m.name).replace('models/', ''));
}

/** Prueba corta de cada modelo del respaldo: si contesta con esta clave y cuánto tarda. */
export function probeModels(key: string, models = modelChain()) {
  return Promise.all(models.slice(0, 8).map(async (model) => {
    const t0 = Date.now();
    try {
      const r = await fetch(`${API}/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, signal: AbortSignal.timeout(35000),
        body: JSON.stringify({ contents: [{ parts: [{ text: 'Escribí tres oraciones en español sobre una carrera de autos.' }] }], generationConfig: { responseMimeType: 'application/json', responseSchema: { type: 'OBJECT', properties: { texto: { type: 'STRING' } }, required: ['texto'] } } }),
      });
      const d = await r.json();
      return { model, status: r.status, ms: Date.now() - t0, msg: String(d?.error?.message ?? d?.candidates?.[0]?.content?.parts?.at(-1)?.text ?? '').slice(0, 220) };
    } catch (e) { return { model, status: 0, ms: Date.now() - t0, msg: String(e).slice(0, 120) }; }
  }));
}
