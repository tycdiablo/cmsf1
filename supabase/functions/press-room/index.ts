// Edge Function: press-room
// Arma la conferencia de prensa de una sesión terminada: preguntas de periodistas (IA, Gemini) basadas
// en la data real de la sesión, para los jefes de cada equipo y para los pilotos.
// La llama cualquier usuario con sesión iniciada al abrir la sala; se genera una sola vez por sesión.
// Un admin puede pedir regenerarla (force) mientras nadie haya contestado.
// La clave de Gemini vive como secret de Supabase (GEMINI_API_KEY). Sin clave: preguntas de plantilla.
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';

const DEFAULT_MODEL = 'gemini-flash-latest';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const SESSION: Record<string, string> = {
  practica1: 'Práctica 1', practica2: 'Práctica 2', practica3: 'Práctica 3', practica4: 'Práctica 4', practica5: 'Práctica 5',
  clasificacion: 'Clasificación', clasificacion_sprint: 'Clasificación sprint', sprint: 'Sprint', carrera: 'Carrera',
};

const SYSTEM = `Sos el moderador de la conferencia de prensa de CM'S F1, un campeonato simulado de Fórmula 1 entre community managers argentinos.
Armás las preguntas que hacen distintos periodistas (de medios ficticios con nombres creíbles, variados: radios, portales, diarios, canales de streaming) a los jefes de equipo y a los pilotos después de una sesión.
Escribís en español rioplatense (vos, tenés), en tono periodístico: preguntas concretas, con un dato real de la sesión, algunas filosas o picantes (rivalidades, errores, estrategia, presión del jefe, futuro, mercado), otras más amables. Nada de insultos ni temas personales fuera de lo deportivo.
No uses "che" ni "boludo". No inventes hechos: basate sólo en los datos. Las cifras de rendimiento de los autos son secretas.
Cada pregunta: una o dos oraciones, máximo 300 caracteres, dirigida a una sola persona.`;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    preguntas: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          para: { type: 'STRING', enum: ['equipo', 'piloto'] },
          id: { type: 'INTEGER' },
          medio: { type: 'STRING' },
          pregunta: { type: 'STRING' },
        },
        required: ['para', 'id', 'medio', 'pregunta'],
        propertyOrdering: ['para', 'id', 'medio', 'pregunta'],
      },
    },
  },
  required: ['preguntas'],
};



// ───────────── Gemini con respaldo: si el modelo está saturado (503/429/500), prueba con los otros.
// Orden: GEMINI_MODEL (si está) → los de esta lista → los de GEMINI_FALLBACK_MODELS (secret opcional, separados por coma).
const FALLBACK_MODELS = ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-flash-lite-latest', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];
const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function modelChain(): string[] {
  const extra = (Deno.env.get('GEMINI_FALLBACK_MODELS') ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  return [...new Set([Deno.env.get('GEMINI_MODEL') || DEFAULT_MODEL, ...FALLBACK_MODELS, ...extra])];
}

/** Llama a generateContent probando modelo por modelo. Devuelve la respuesta ya leída y el modelo que contestó. */
async function geminiRequest(key: string, body: unknown): Promise<{ data: any; model: string }> {
  const models = modelChain();
  let lastMsg = 'error desconocido';
  for (let round = 0; round < 2; round++) {
    for (const model of models) {
      let res: Response;
      try {
        res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(40000),
        });
      } catch (e) {
        lastMsg = `${model}: no respondió a tiempo`;
        continue; // timeout o corte de red: sigue con el próximo modelo
      }
      const data = await res.json().catch(() => ({}));
      if (res.ok) return { data, model };
      const msg = data?.error?.message ?? 'error desconocido';
      lastMsg = `${model} respondió ${res.status}: ${msg}`;
      // Saturado, límite de uso o modelo que ya no existe → próximo modelo. Cualquier otro error (clave, pedido mal armado) corta.
      const overloaded = RETRY_STATUS.has(res.status) || res.status === 404 || /overload|high demand|unavailable|quota/i.test(msg);
      if (!overloaded) throw new Error(`Gemini respondió ${res.status}: ${msg}`);
    }
    if (round === 0) await wait(2000); // una segunda vuelta por todos, por si se liberó alguno
  }
  throw new Error(`Gemini está saturado en todos sus modelos ahora (${lastMsg}). Probá de nuevo en unos minutos.`);
}

async function askGemini(key: string, prompt: string) {
  const { data, model } = await geminiRequest(key, {
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.9, maxOutputTokens: 8192 },
  });
  const cand = data?.candidates?.[0];
  if (!cand) throw new Error('Gemini no devolvió preguntas.');
  if (cand.finishReason === 'MAX_TOKENS') throw new Error('Las preguntas quedaron cortadas.');
  const text = (cand.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
  return { list: JSON.parse(text).preguntas ?? [], model: data.modelVersion ?? model };
}

const fmtMs = (ms: number | null) => {
  if (!ms) return null;
  const m = Math.floor(ms / 60000), s = (ms % 60000) / 1000;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  let simId = 0;
  try {
    const body = await req.json();
    simId = Number(body.sim_id);
    if (!simId) return json({ error: 'Falta la sesión.' }, 400);
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: u } = await admin.auth.getUser(token);
    if (!u?.user) return json({ error: 'Tenés que iniciar sesión.' }, 401);
    const { data: prof } = await admin.from('profiles').select('role').eq('id', u.user.id).single();
    const isAdmin = prof?.role === 'admin';

    const { data: sim } = await admin.from('race_sims').select('id, race_id, session, status, ends_at, input').eq('id', simId).single();
    if (!sim || sim.status !== 'terminada') return json({ error: 'La sesión todavía no terminó.' }, 400);
    if (new Date(sim.ends_at).getTime() < Date.now() - 72 * 3600e3 && !isAdmin) return json({ error: 'La conferencia de esta sesión ya cerró.' }, 400);

    // Una sola generación por sesión (la fila de la sala funciona de candado)
    const { data: claimed } = await admin.from('press_rooms').insert({ sim_id: sim.id, race_id: sim.race_id, session: sim.session }).select('sim_id');
    if (!claimed?.length) {
      const { data: room } = await admin.from('press_rooms').select('status, created_at').eq('sim_id', sim.id).single();
      const stale = room?.status === 'generando' && Date.now() - new Date(room.created_at).getTime() > 4 * 60e3;
      let retake = room?.status === 'error' || stale;
      if (body.force && isAdmin) {
        const { count } = await admin.from('press_answers').select('id', { count: 'exact', head: true }).eq('sim_id', sim.id);
        if (count) return json({ error: 'Ya hay respuestas: no se puede regenerar.' }, 400);
        retake = true;
      }
      if (!retake) return json({ status: room?.status ?? 'generando' });
      await admin.from('press_questions').delete().eq('sim_id', sim.id);
      await admin.from('press_rooms').update({ status: 'generando', error: null, created_at: new Date().toISOString() }).eq('sim_id', sim.id);
    }

    const facts = await gatherFacts(admin, sim);
    const key = Deno.env.get('GEMINI_API_KEY');
    let rows: any[] = [], model: string | null = null;
    const teamIds = new Set(facts.equipos.map((t: any) => t.id));
    const driverIds = new Set(facts.equipos.flatMap((t: any) => t.pilotos.map((p: any) => p.id)));
    if (key) {
      try {
        const r = await askGemini(key, `Sesión: ${facts.sesion} del ${facts.gp}.\n` +
          `Armá 1 pregunta para el jefe de cada equipo (para: "equipo", id del equipo) y 1 para cada piloto (para: "piloto", id del piloto). ` +
          `A los protagonistas (los de adelante, los que tuvieron problemas, los que sorprendieron) hacéles una segunda pregunta.\n\nDatos (JSON):\n${JSON.stringify(facts)}`);
        model = r.model;
        rows = r.list.filter((q: any) => q?.pregunta && (q.para === 'equipo' ? teamIds.has(q.id) : driverIds.has(q.id)))
          .map((q: any, i: number) => ({ sim_id: sim.id, sort: i, outlet: String(q.medio ?? '').slice(0, 60) || null,
            question: String(q.pregunta).slice(0, 400), team_id: q.para === 'equipo' ? q.id : null, driver_id: q.para === 'piloto' ? q.id : null }));
      } catch (e) {
        console.error(e);
      }
    }
    if (!rows.length) rows = templateQuestions(sim.id, facts);
    const { error } = await admin.from('press_questions').insert(rows);
    if (error) throw error;
    await admin.from('press_rooms').update({ status: 'lista', ai_model: model, ready_at: new Date().toISOString() }).eq('sim_id', sim.id);
    return json({ status: 'lista', questions: rows.length, ai: !!model });
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    if (simId) await admin.from('press_rooms').update({ status: 'error', error: msg.slice(0, 500) }).eq('sim_id', simId);
    return json({ error: msg }, 500);
  }
});

async function gatherFacts(admin: any, sim: any) {
  const { data: race } = await admin.from('races').select('name, round, season_id, circuits(name)').eq('id', sim.race_id).single();
  const [{ data: entries }, { data: teams }] = await Promise.all([
    admin.from('season_entries').select('driver_id, team_id, drivers(name)').eq('season_id', race.season_id),
    admin.from('teams').select('id, name, principal_name'),
  ]);
  const tName = (id: number) => teams?.find((t: any) => t.id === id)?.name ?? '—';
  const dName = (id: number) => entries?.find((e: any) => e.driver_id === id)?.drivers?.name ?? `#${id}`;
  const facts: any = { gp: race.name, fecha: race.round, circuito: race.circuits?.name, sesion: SESSION[sim.session] ?? sim.session };
  let ran: Set<number>;
  if (sim.session === 'carrera' || sim.session === 'sprint') {
    const { data: res } = await admin.from('race_results').select('driver_id, team_id, position, grid, status, time_text, fastest_lap').eq('race_id', sim.race_id).eq('session', sim.session);
    facts.resultado = (res ?? []).sort((a: any, b: any) => (a.position ?? 99) - (b.position ?? 99))
      .map((r: any) => ({ pos: r.position ?? 'abandono', piloto: dName(r.driver_id), equipo: tName(r.team_id), largo: r.grid, tiempo: r.time_text, vuelta_rapida: r.fastest_lap || undefined }));
    ran = new Set((res ?? []).map((r: any) => r.driver_id));
  } else {
    const { data: res } = await admin.from('qualifying_results').select('driver_id, pos, best_ms, laps, q1_ms, q2_ms, q3_ms').eq('sim_id', sim.id).order('pos');
    facts.clasificacion_de_la_sesion = (res ?? []).map((r: any) => ({ pos: r.pos, piloto: dName(r.driver_id), equipo: tName(entries?.find((e: any) => e.driver_id === r.driver_id)?.team_id),
      mejor_vuelta: fmtMs(r.best_ms), vueltas: r.laps, quedo_en: r.q3_ms ? 'Q3' : r.q2_ms ? 'Q2' : r.q1_ms ? 'Q1' : undefined }));
    ran = new Set((res ?? []).map((r: any) => r.driver_id));
  }
  const { data: feed } = await admin.rpc('live_feed', { p_sim: sim.id, p_after_lap: 0, p_after_seq: -1 });
  const evs = (feed?.events ?? []).filter((e: any) => !['overtake', 'pit', 'sector', 'lap'].includes(e.kind));
  facts.momentos = evs.slice(0, 40).map((e: any) => `V${e.lap}: ${e.text}`);
  facts.adelantamientos = (feed?.events ?? []).filter((e: any) => e.kind === 'overtake').length || undefined;
  facts.clima = sim.input?.weather;
  facts.equipos = (teams ?? []).map((t: any) => ({ id: t.id, equipo: t.name, jefe: t.principal_name,
    pilotos: (entries ?? []).filter((e: any) => e.team_id === t.id && ran.has(e.driver_id)).map((e: any) => ({ id: e.driver_id, nombre: e.drivers?.name })) }))
    .filter((t: any) => t.pilotos.length);
  return facts;
}

// Sin IA: preguntas de plantilla con el resultado de cada uno
function templateQuestions(simId: number, f: any) {
  const list = f.resultado ?? f.clasificacion_de_la_sesion ?? [];
  const rows: any[] = [];
  let i = 0;
  for (const t of f.equipos) {
    const mine = list.filter((r: any) => r.equipo === t.equipo).map((r: any) => `${r.piloto} (P${r.pos})`).join(' y ');
    rows.push({ sim_id: simId, sort: i++, outlet: 'Sala de prensa', team_id: t.id, driver_id: null,
      question: `¿Qué balance hacés de la ${f.sesion} para ${t.equipo}${mine ? `, con ${mine}` : ''}?` });
    for (const p of t.pilotos) {
      const r = list.find((x: any) => x.piloto === p.nombre);
      rows.push({ sim_id: simId, sort: i++, outlet: 'Sala de prensa', team_id: null, driver_id: p.id,
        question: r ? `Terminaste ${typeof r.pos === 'number' ? `P${r.pos}` : 'sin completar la sesión'} en la ${f.sesion}. ¿Cómo la viviste desde adentro del auto?` : `¿Cómo te fue en la ${f.sesion}?` });
    }
  }
  return rows;
}
