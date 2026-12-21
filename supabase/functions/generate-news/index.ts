// Edge Function: generate-news
// Arma una nota a partir de datos reales de la base (resultados, eventos de la transmisión,
// estrategias, campeonato y tendencia de los autos) y la deja PENDIENTE de aprobación.
// Ninguna nota se publica sola: la revisa y la publica un admin desde el panel.
// La llaman los admins (con su sesión) o el reloj de carrera (secreto compartido).
// La IA es Gemini (Google). La clave vive como secret de Supabase (GEMINI_API_KEY) y el modelo
// se puede cambiar con el secret GEMINI_MODEL. Si ese modelo está saturado, prueba con otros automáticamente. Si no hay clave, se arma un borrador con plantilla,
// sin IA, para que los admins lo completen.
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';

const DEFAULT_MODEL = 'gemini-flash-latest';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const KINDS: Record<string, string> = {
  cronica: 'Crónica de la carrera: cómo se dio, de la largada a la bandera a cuadros, con los momentos clave.',
  figura: 'La figura de la fecha: el piloto (o equipo) que más se destacó y por qué, con datos.',
  estrategia: 'Análisis de estrategia: paradas, neumáticos, undercuts, Safety Car y quién ganó o perdió con sus decisiones.',
  previa: 'Previa del próximo Gran Premio: el circuito, cómo llega cada uno, qué está en juego en el campeonato.',
  auge: 'Nota de tendencia: qué equipo está en auge (o en baja) y por qué, según resultados y la evolución pública del auto.',
  silly: 'Silly season: rumores y especulación de mercado de pases para la próxima temporada, en tono de rumor (sin afirmar hechos que no están en los datos).',
  sesion: 'Resumen de la sesión (práctica, clasificación o sprint): quién dominó, los tiempos de arriba, qué se vio de cada equipo y los incidentes, sin inventar nada que no esté en los datos.',
};

const SYSTEM = `Sos redactor de la sección de noticias de CM'S F1, un campeonato simulado de Fórmula 1 entre community managers argentinos.
Escribís en español rioplatense (vos, tenés), con tono periodístico deportivo, claro y con ritmo, sin exagerar.
No uses "che" ni "boludo". No inventes hechos: usá sólo los datos que te paso. Si algo no está en los datos, no lo afirmes.
Las cifras de rendimiento de los autos son secretas: nunca des valores numéricos de atributos; como mucho hablá de tendencias.
Título corto y con gancho (máx. 90 caracteres), bajada de una o dos oraciones, y entre 4 y 8 párrafos de cuerpo.
Nada de listas ni markdown en el cuerpo: párrafos de texto corrido.`;

// Esquema de respuesta (formato de Gemini): título, bajada y párrafos
const SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    dek: { type: 'STRING' },
    paragraphs: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['title', 'dek', 'paragraphs'],
  propertyOrdering: ['title', 'dek', 'paragraphs'],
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

async function writeWithGemini(key: string, _model: string, prompt: string) {
  const { data, model } = await geminiRequest(key, {
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0.8, maxOutputTokens: 8192 },
  });
  if (data?.promptFeedback?.blockReason) throw new Error(`Gemini bloqueó el pedido (${data.promptFeedback.blockReason}).`);
  const cand = data?.candidates?.[0];
  if (!cand) throw new Error('Gemini no devolvió ninguna nota.');
  if (cand.finishReason === 'MAX_TOKENS') throw new Error('La nota quedó cortada; probá de nuevo.');
  if (cand.finishReason && !['STOP', 'FINISH_REASON_UNSPECIFIED'].includes(cand.finishReason)) throw new Error(`Gemini cortó la nota (${cand.finishReason}).`);
  const text = (cand.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
  const parsed = JSON.parse(text);
  return { parsed, model: data.modelVersion ?? model };
}

const slugify = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'nota';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const body = await req.json();
    const cronSecret = req.headers.get('x-cron-secret');
    if (cronSecret) {
      const { data: ok } = await admin.rpc('check_cron_secret', { p: cronSecret });
      if (!ok) return json({ error: 'Secreto inválido.' }, 403);
    } else {
      const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      const { data: u } = await admin.auth.getUser(token);
      if (!u?.user) return json({ error: 'Tenés que iniciar sesión.' }, 401);
      const { data: prof } = await admin.from('profiles').select('role').eq('id', u.user.id).single();
      if (prof?.role !== 'admin') return json({ error: 'Sólo los admins pueden generar notas.' }, 403);
    }

    const kind: string = KINDS[body.kind] ? body.kind : 'cronica';
    // Notas de sesión: salen de una sesión puntual (sim_id), no de la carrera
    let simId: number | null = body.sim_id ?? null;
    let simSession: string | null = null;
    if (simId) {
      const { data: srow } = await admin.from('race_sims').select('race_id, session, status').eq('id', simId).single();
      if (!srow) return json({ error: 'No existe esa sesión.' }, 400);
      if (srow.status !== 'terminada') return json({ error: 'La sesión todavía no terminó.' }, 400);
      body.race_id = srow.race_id; simSession = srow.session;
    }
    const { data: season } = body.season_id
      ? await admin.from('seasons').select('id, number, name').eq('id', body.season_id).single()
      : body.race_id
        ? await admin.from('races').select('seasons(id, number, name)').eq('id', body.race_id).single().then((r: any) => ({ data: r.data?.seasons }))
        : await admin.from('seasons').select('id, number, name').eq('status', 'activa').eq('hidden', false).order('number', { ascending: false }).limit(1).single();
    if (!season) return json({ error: 'No encontré la temporada.' }, 400);

    // Las notas que dependen de una carrera necesitan una carrera
    let raceId: number | null = body.race_id ?? null;
    const needsDone = ['cronica', 'figura', 'estrategia'].includes(kind);
    if (!raceId && needsDone) {
      const { data: last } = await admin.from('races').select('id').eq('season_id', season.id).eq('status', 'terminada').order('round', { ascending: false }).limit(1);
      raceId = last?.[0]?.id ?? null;
    }
    if (!raceId && kind === 'previa') {
      const { data: next } = await admin.from('races').select('id').eq('season_id', season.id).eq('status', 'programada').order('round').limit(1);
      raceId = next?.[0]?.id ?? null;
    }
    if (kind === 'sesion' && !simId && raceId) {
      const { data: lastSim } = await admin.from('race_sims').select('id, session').eq('race_id', raceId).eq('status', 'terminada').neq('session', 'carrera').order('id', { ascending: false }).limit(1).maybeSingle();
      simId = lastSim?.id ?? null; simSession = lastSim?.session ?? null;
    }
    if (!raceId && kind !== 'auge' && kind !== 'silly') return json({ error: 'No hay una carrera para esta nota.' }, 400);
    if (kind === 'sesion' && !simId) return json({ error: 'No hay una sesión terminada para esta nota.' }, 400);

    // Una sola nota automática por sesión / por carrera (si ya existe sin foto, se le genera la foto)
    if (simId) {
      const { data: dup } = await admin.from('news').select('id, image_url').eq('sim_id', simId).limit(1);
      if (dup?.length) {
        if (dup[0].image_url || (kind !== 'sesion' && kind !== 'cronica')) return json({ skipped: 'Ya existe la noticia de esta sesión.', news_id: dup[0].id });
        const f2 = await gatherFacts(admin, season, raceId, kind, body.team_id ?? null, simId, simSession);
        const imgRes = await generateNewsImage(admin, f2, kind, simId);
        if (imgRes.url) {
          const { error: uerr } = await admin.from('news').update({ image_url: imgRes.url }).eq('id', dup[0].id);
          if (uerr) return json({ skipped: 'Ya existía sin foto: se generó la imagen pero no se pudo guardar.', news_id: dup[0].id, image_url: null, image_error: `no se pudo guardar la imagen: ${uerr.message}` });
        }
        return json({ skipped: 'Ya existía sin foto: se intentó generar la imagen.', news_id: dup[0].id, image_url: imgRes.url, image_error: imgRes.reason ?? null });
      }
    } else if (cronSecret && raceId) {
      const { data: dup } = await admin.from('news').select('id').eq('race_id', raceId).eq('kind', kind).neq('status', 'descartada').limit(1);
      if (dup?.length) return json({ skipped: 'Ya existe.' });
    }

    const facts = await gatherFacts(admin, season, raceId, kind, body.team_id ?? null, simId, simSession);
    const key = Deno.env.get('GEMINI_API_KEY');
    let title: string, dek: string, paragraphs: string[], ai = false, model: string | null = null;
    if (key) {
      let r: { parsed: any; model: string } | null = null;
      try {
        r = await writeWithGemini(key, Deno.env.get('GEMINI_MODEL') || DEFAULT_MODEL,
          `Tipo de nota: ${KINDS[kind]}\n\nDatos (JSON):\n${JSON.stringify(facts)}\n\nEscribí la nota.`);
      } catch (e) {
        // Si Gemini está saturado en todos sus modelos, la crónica no se pierde: queda el borrador con plantilla.
        if (kind !== 'cronica' && kind !== 'sesion') throw e;
      }
      if (r) {
        title = String(r.parsed.title ?? '').slice(0, 140);
        dek = String(r.parsed.dek ?? '');
        paragraphs = (Array.isArray(r.parsed.paragraphs) ? r.parsed.paragraphs : []).map(String).filter(Boolean);
        if (!title || !paragraphs.length) throw new Error('Gemini devolvió una nota vacía; probá de nuevo.');
        ai = true;
        model = r.model;
      } else {
        ({ title, dek, paragraphs } = kind === 'sesion' ? templateSesion(facts) : templateCronica(facts));
      }
    } else {
      if (kind !== 'cronica' && kind !== 'sesion') return json({ error: 'Falta configurar la clave de Gemini (secret GEMINI_API_KEY en Supabase).' }, 400);
      ({ title, dek, paragraphs } = kind === 'sesion' ? templateSesion(facts) : templateCronica(facts));
    }

    const imgRes = (kind === 'sesion' || kind === 'cronica') ? await generateNewsImage(admin, facts, kind, simId) : { url: null, reason: null as string | null };
    const imageUrl = imgRes.url;
    const suffix = crypto.getRandomValues(new Uint32Array(1))[0].toString(36).slice(0, 5);
    const { data: news, error } = await admin.from('news').insert({
      slug: `${slugify(title)}-${suffix}`,
      title, dek, body: paragraphs.join('\n\n'), image_url: imageUrl,
      race_id: raceId, team_id: body.team_id ?? null, sim_id: simId,
      status: 'pendiente', kind, ai_generated: ai, ai_model: model, source: facts,
      author_name: ai ? 'Redacción CM\'S F1 (IA)' : 'Borrador automático',
    }).select('id, slug').single();
    if (error) throw error;
    return json({ news_id: news.id, slug: news.slug, ai, image_url: imageUrl, image_error: imgRes.reason });
  } catch (e) {
    return json({ error: (e as Error).message ?? String(e) }, 500);
  }
});

// ─────────────────────────── Datos para la nota
async function gatherFacts(admin: any, season: any, raceId: number | null, kind: string, teamId: number | null, simId: number | null = null, simSession: string | null = null) {
  const [{ data: teams }, { data: drivers }, { data: ds }, { data: cs }] = await Promise.all([
    admin.from('teams').select('id, name, principal_name, motto'),
    admin.from('season_entries').select('driver_id, team_id, drivers(name, number)').eq('season_id', season.id),
    admin.from('driver_standings').select('driver_id, points, wins, podiums, dnfs').eq('season_id', season.id).order('points', { ascending: false }).limit(12),
    admin.from('constructor_standings').select('team_id, points, wins').eq('season_id', season.id).order('points', { ascending: false }),
  ]);
  const tName = (id: number) => teams?.find((t: any) => t.id === id)?.name ?? '—';
  const dName = (id: number) => drivers?.find((d: any) => d.driver_id === id)?.drivers?.name ?? `#${id}`;
  const facts: any = {
    temporada: season.name ?? `Temporada ${season.number}`,
    equipos: (teams ?? []).filter((t: any) => drivers?.some((d: any) => d.team_id === t.id))
      .map((t: any) => ({ equipo: t.name, jefe: t.principal_name, lema: t.motto, pilotos: drivers.filter((d: any) => d.team_id === t.id).map((d: any) => d.drivers?.name) })),
    campeonato_pilotos: (ds ?? []).map((x: any, i: number) => ({ pos: i + 1, piloto: dName(x.driver_id), puntos: Number(x.points), victorias: x.wins, podios: x.podiums, abandonos: x.dnfs })),
    campeonato_constructores: (cs ?? []).map((x: any, i: number) => ({ pos: i + 1, equipo: tName(x.team_id), puntos: Number(x.points), victorias: x.wins })),
  };
  // Resultados recientes (forma)
  const { data: recent } = await admin.from('races').select('id, round, name, circuits(name), race_results(driver_id, position, status, session)')
    .eq('season_id', season.id).eq('status', 'terminada').order('round', { ascending: false }).limit(4);
  facts.ultimas_carreras = (recent ?? []).map((r: any) => ({
    fecha: r.round, gp: r.name, podio: (r.race_results ?? []).filter((x: any) => x.session === 'carrera' && x.position && x.position <= 3)
      .sort((a: any, b: any) => a.position - b.position).map((x: any) => dName(x.driver_id)),
  }));
  if (kind === 'auge' || kind === 'silly') {
    const { data: trend } = await admin.rpc('car_trend', { p_season: season.id });
    const byTeam: Record<string, number[]> = {};
    for (const t of trend ?? []) (byTeam[tName(t.team_id)] ??= []).push(Number(t.rank));
    facts.ranking_del_auto_por_fecha = byTeam; // 1 = mejor auto de la grilla en esa fecha (sin valores)
    if (teamId) facts.equipo_foco = tName(teamId);
  }
  if (!raceId) return facts;

  const { data: race } = await admin.from('races').select('id, round, name, status, starts_at, laps, sprint, circuits(name, slug, country, kind, laps, overtaking)').eq('id', raceId).single();
  facts.carrera = { fecha: race.round, gp: race.name, circuito: race.circuits?.name, slug: race.circuits?.slug, pais: race.circuits?.country, tipo_de_circuito: race.circuits?.kind, dificultad_adelantar: race.circuits?.overtaking, estado: race.status, largada: race.starts_at };
  if (kind === 'previa') return facts;

  if (kind === 'sesion' && simId) {
    const LABELS: Record<string, string> = { practica1: 'Práctica 1', practica2: 'Práctica 2', practica3: 'Práctica 3', practica4: 'Práctica 4', practica5: 'Práctica 5', clasificacion: 'Clasificación', clasificacion_sprint: 'Clasificación sprint', sprint: 'Sprint' };
    const fmt = (ms: number | null) => !ms ? null : `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
    const teamOfD = Object.fromEntries((drivers ?? []).map((d: any) => [d.driver_id, d.team_id]));
    const { data: q } = await admin.from('qualifying_results').select('*').eq('sim_id', simId).order('pos');
    const { data: feed } = await admin.rpc('live_feed_session', { p_sim: simId, p_since: null, p_after_seq: -1 });
    const keep = ['crash', 'dnf', 'incident', 'spin', 'fastest', 'session', 'red', 'collision'];
    facts.sesion = {
      tipo: simSession, nombre: LABELS[simSession ?? ''] ?? simSession,
      tabla: (q ?? []).map((r: any) => ({ pos: r.pos, piloto: dName(r.driver_id), equipo: tName(teamOfD[r.driver_id]), equipo_id: teamOfD[r.driver_id], mejor: fmt(r.best_ms), mejor_ms: r.best_ms, vueltas: r.laps })),
      momentos: (feed?.events ?? []).filter((e: any) => keep.includes(e.kind)).slice(0, 30).map((e: any) => e.text),
    };
    return facts;
  }

  const { data: results } = await admin.from('race_results').select('driver_id, team_id, position, status, grid, fastest_lap, time_text').eq('race_id', raceId).eq('session', 'carrera');
  facts.resultado = (results ?? []).sort((a: any, b: any) => (a.position ?? 99) - (b.position ?? 99)).map((r: any) => ({
    pos: r.position, piloto: dName(r.driver_id), equipo: tName(r.team_id), equipo_id: r.team_id, largo: r.grid, tiempo: r.time_text, vuelta_rapida: r.fastest_lap || undefined,
  }));
  // Transmisión: eventos y estrategias (ya públicos porque la carrera terminó)
  const { data: sim } = await admin.from('race_sims').select('id, input, laps_total').eq('race_id', raceId).eq('session', 'carrera').eq('status', 'terminada').order('id', { ascending: false }).limit(1).maybeSingle();
  if (sim) {
    const { data: feed } = await admin.rpc('live_feed', { p_sim: sim.id, p_after_lap: 0, p_after_seq: -1 });
    const keep = ['start', 'crash', 'dnf', 'collision', 'sc', 'vsc', 'red', 'green', 'penalty', 'weather', 'fastest', 'finish', 'overtake', 'pit', 'spin'];
    const evs = (feed?.events ?? []).filter((e: any) => keep.includes(e.kind));
    const overtakes = evs.filter((e: any) => e.kind === 'overtake');
    facts.vueltas = sim.laps_total;
    facts.clima = sim.input?.weather;
    facts.adelantamientos_totales = overtakes.length;
    // Lo más importante entero; adelantamientos y paradas, resumidos
    facts.momentos = evs.filter((e: any) => !['overtake', 'pit'].includes(e.kind)).slice(0, 50).map((e: any) => `V${e.lap}: ${e.text}`);
    facts.adelantamientos_destacados = overtakes.filter((e: any, i: number) => i % Math.max(1, Math.ceil(overtakes.length / 15)) === 0).map((e: any) => `V${e.lap}: ${e.text}`);
    // Stints por piloto desde las vueltas
    const stints: Record<string, string[]> = {};
    let last: Record<number, string> = {};
    for (const l of (feed?.laps ?? []).sort((a: any, b: any) => a.lap - b.lap)) {
      if (last[l.driver_id] !== l.tyre) { (stints[dName(l.driver_id)] ??= []).push(`${l.tyre} desde V${l.lap}`); last[l.driver_id] = l.tyre; }
    }
    facts.estrategias = stints;
    facts.planes_elegidos_por_jefes = (sim.input?.strategies ?? []).map((s: any) => ({ piloto: dName(s.driver_id), plan: s.plan }));
  }
  const { data: r2 } = await admin.from('races').select('driver_of_day_id').eq('id', raceId).single();
  if (r2?.driver_of_day_id) facts.piloto_del_dia = dName(r2.driver_of_day_id);
  return facts;
}

// ── Foto automática: el auto del equipo protagonista con SU livery como referencia, en el circuito de la nota
const NIGHT_SLUGS = new Set(['jeddah', 'jeddah-corniche', 'marina-bay', 'singapur', 'singapore', 'las-vegas', 'losail']);
const TZ_BY_COUNTRY: Record<string, string> = {
  'Arabia Saudita': 'Asia/Riyadh', 'Bahréin': 'Asia/Bahrain', 'Catar': 'Asia/Qatar',
  'Singapur': 'Asia/Singapore', 'Emiratos Árabes Unidos': 'Asia/Dubai', 'Estados Unidos': 'America/New_York',
};
function isNightRace(facts: any, startsAt: string | null): boolean {
  const slug = String(facts.carrera?.slug ?? '').toLowerCase();
  if (NIGHT_SLUGS.has(slug)) return true;
  if (!startsAt) return false;
  try {
    const tz = TZ_BY_COUNTRY[facts.carrera?.pais ?? ''] ?? 'UTC';
    const h = Number(new Intl.DateTimeFormat('en-US', { hour: '2-digit', hour12: false, timeZone: tz }).format(new Date(startsAt)));
    return h >= 18 || h < 5;
  } catch { return false; }
}
function bytesToB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
async function stockPhoto(query: string): Promise<string | null> {
  try {
    const px = Deno.env.get('PEXELS_API_KEY');
    if (px) {
      const r = await fetch(`https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=6&orientation=landscape`, { headers: { Authorization: px }, signal: AbortSignal.timeout(15000) });
      if (r.ok) {
        const d: any = await r.json().catch(() => ({}));
        const p = d.photos?.[0];
        if (p?.src) return p.src.large2x ?? p.src.large ?? null;
      }
    }
    const un = Deno.env.get('UNSPLASH_ACCESS_KEY');
    if (un) {
      const r = await fetch(`https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=6&orientation=landscape`, { headers: { Authorization: `Client-ID ${un}` }, signal: AbortSignal.timeout(15000) });
      if (r.ok) {
        const d: any = await r.json().catch(() => ({}));
        return d.results?.[0]?.urls?.regular ?? null;
      }
    }
  } catch (e) { console.log('imagen: stock falló', (e as Error).message); }
  return null;
}

async function generateNewsImage(admin: any, facts: any, kind: string, simId: number | null): Promise<{ url: string | null; reason: string | null }> {
  try {
    const { data: flag } = await admin.from('feature_flags').select('enabled').eq('key', 'news_images').maybeSingle();
    if (flag && !flag.enabled) return { url: null, reason: 'las fotos automáticas están apagadas (news_images)' };
    const key = Deno.env.get('GEMINI_API_KEY');
    if (!key) return { url: null, reason: 'falta la clave de Gemini (GEMINI_API_KEY)' };
    const lead = kind === 'sesion' ? facts.sesion?.tabla?.[0] : facts.resultado?.[0];
    const teamId = lead?.equipo_id ?? null;
    if (!teamId) return { url: null, reason: 'no se identificó el equipo protagonista' };
    const { data: team } = await admin.from('teams').select('name, livery_url, color_primary, color_secondary').eq('id', teamId).single();
    if (!team) return { url: null, reason: 'no se encontró el equipo protagonista' };
    // Referencia: la livery cargada del equipo si existe; si no, se genera con sus colores
    let refBytes: Uint8Array | null = null;
    let mime = 'image/png';
    if (team.livery_url) {
      try {
        const imgRes = await fetch(team.livery_url, { signal: AbortSignal.timeout(20000) });
        if (imgRes.ok) {
          const b = new Uint8Array(await imgRes.arrayBuffer());
          if (b.length && b.length <= 10 * 1024 * 1024) {
            refBytes = b;
            mime = imgRes.headers.get('content-type')?.split(';')[0] || mime;
          }
        } else console.log(`imagen: no se pudo bajar la livery (${imgRes.status}), sigo con los colores`);
      } catch (e) { console.log('imagen: error bajando la livery, sigo con los colores:', (e as Error).message); }
    } else {
      console.log(`imagen: ${team.name} no tiene livery cargada, genero con sus colores`);
    }
    let startsAt: string | null = facts.carrera?.largada ?? null;
    if (simId) {
      const { data: srow } = await admin.from('race_sims').select('starts_at').eq('id', simId).maybeSingle();
      if (srow?.starts_at) startsAt = srow.starts_at;
    }
    const night = isNightRace(facts, startsAt);
    const wet = (facts.sesion?.momentos ?? []).some((m: string) => /lluvia|mojad/i.test(m)) || (facts.momentos ?? []).some((m: string) => /lluvia|mojad/i.test(m));
    const scene = `racing on track at ${facts.carrera?.circuito ?? 'a grand prix circuit'} (${facts.carrera?.pais ?? ''}) ${night ? 'at night under floodlights, dark sky, brightly lit track' : 'in daylight'}, ${wet ? 'wet track surface' : 'dry track'}, ${kind === 'sesion' ? 'during a practice session' : 'during a race'}, dynamic panning shot, speed sensation, professional sports photography, no text, no watermark.`;
    const prompt = refBytes
      ? `Photorealistic motorsport photo: a Formula 1 car with the exact same livery (colors and design) as the reference image, ${scene} No logos or liveries different from the reference.`
      : `Photorealistic motorsport photo: a Formula 1 car painted in the racing livery of team ${team.name} (main color ${team.color_primary ?? 'red'}, secondary color ${team.color_secondary ?? 'black'}), ${scene}`;
    const parts: any[] = [{ text: prompt }];
    if (refBytes) parts.push({ inlineData: { mimeType: mime, data: bytesToB64(refBytes) } });
    const model = Deno.env.get('GEMINI_IMAGE_MODEL') || 'gemini-2.5-flash-image';
    let b64: string | undefined;
    let lastErr = 'Gemini no devolvió imagen.';
    for (let attempt = 0; attempt < 3 && !b64; attempt++) {
      if (attempt > 0) await wait(attempt === 1 ? 6000 : 15000);
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { temperature: 0.7 },
        }),
        signal: AbortSignal.timeout(45000),
      });
      const resText = await res.text().catch(() => '');
      if (!res.ok) {
        console.log(`imagen: Gemini ${model} respondió ${res.status}: ${resText.slice(0, 300)}`);
        let apiMsg = '';
        try { apiMsg = JSON.parse(resText)?.error?.message ?? ''; } catch { /* sin detalle */ }
        lastErr = `Gemini respondió ${res.status}${apiMsg ? ': ' + String(apiMsg).slice(0, 120) : ''}`;
        if (res.status !== 429) break;
        continue;
      }
      let data: any = {};
      try { data = JSON.parse(resText); } catch { /* sin JSON */ }
      const cand = data?.candidates?.[0];
      const part = (cand?.content?.parts ?? []).find((p: any) => p.inline_data?.data || p.inlineData?.data);
      b64 = part?.inline_data?.data ?? part?.inlineData?.data;
      if (!b64) console.log('imagen: Gemini no devolvió imagen', model, cand?.finishReason ?? '', (cand?.content?.parts ?? []).map((p: any) => Object.keys(p).join('+')).join(','));
    }
    if (!b64) {
      const stockUrl = await stockPhoto(`Formula 1 ${facts.carrera?.circuito ?? 'racing'} ${night ? 'night' : ''}`);
      if (stockUrl) { console.log('imagen: uso foto de stock'); return { url: stockUrl, reason: null }; }
      return { url: null, reason: lastErr };
    }
    const path = `news-auto/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.png`;
    const { error } = await admin.storage.from('media').upload(path, b64ToBytes(b64), { contentType: 'image/png', upsert: false });
    if (error) { console.log('imagen: error subiendo', error.message); return { url: null, reason: `no se pudo guardar la imagen: ${error.message}` }; }
    return { url: admin.storage.from('media').getPublicUrl(path).data.publicUrl, reason: null };
  } catch (e) {
    console.log('imagen: error inesperado', (e as Error).message);
    return { url: null, reason: (e as Error).message };
  }
}

// Borrador sin IA (sesión): tabla de tiempos ordenada para que un admin lo complete
function templateSesion(f: any) {
  const t = f.sesion?.tabla ?? [];
  const [w, s, th] = t;
  const nombre = f.sesion?.nombre ?? 'La sesión';
  const gap = (x: any) => (x?.mejor_ms && w?.mejor_ms ? ` a ${((x.mejor_ms - w.mejor_ms) / 1000).toFixed(3)}` : '');
  const title = w ? `${w.piloto} lidera la ${nombre} en ${f.carrera?.gp}` : `Así fue la ${nombre} en ${f.carrera?.gp}`;
  const dek = w ? `${w.piloto} (${w.equipo}) marcó el mejor tiempo de la ${nombre}: ${w.mejor}, en el circuito de ${f.carrera?.circuito ?? ''}${s ? `, seguido por ${s.piloto}${gap(s)}` : ''}${th ? ` y ${th.piloto}${gap(th)}` : ''}.` : '';
  const masVueltas = [...t].sort((a: any, b: any) => (b.vueltas ?? 0) - (a.vueltas ?? 0))[0];
  const paragraphs = [
    w ? `${w.piloto} encabezó la ${nombre} en ${f.carrera?.gp} con un tiempo de ${w.mejor}, al volante del ${w.equipo}.` : '',
    t.length ? `Lo siguieron ${t.slice(1, 6).map((x: any) => `${x.piloto} (${x.mejor})`).join(', ')}.` : '',
    masVueltas ? `El que más rodó fue ${masVueltas.piloto}, con ${masVueltas.vueltas} vueltas registradas.` : '',
    (f.sesion?.momentos ?? []).length ? `Incidentes y novedades: ${(f.sesion.momentos ?? []).slice(0, 6).join(' ')}` : '',
    `Campeonato: ${(f.campeonato_pilotos ?? []).slice(0, 3).map((x: any) => `${x.piloto} ${x.puntos}`).join(', ')}.`,
    '[Borrador automático sin IA: completar y revisar antes de publicar.]',
  ].filter((p) => String(p).trim());
  return { title, dek, paragraphs };
}

// Borrador sin IA (sólo crónica): datos ordenados para que un admin lo complete
function templateCronica(f: any) {
  const res = f.resultado ?? [];
  const [w, s, t] = res;
  const title = w ? `${w.piloto} gana el ${f.carrera?.gp}` : `Así terminó el ${f.carrera?.gp}`;
  const dek = w ? `${w.piloto} (${w.equipo}) se quedó con la fecha ${f.carrera?.fecha} en ${f.carrera?.circuito}.${s ? ` Completaron el podio ${s.piloto}${t ? ` y ${t.piloto}` : ''}.` : ''}` : '';
  const dnfs = res.filter((r: any) => !r.pos);
  const paragraphs = [
    w ? `${w.piloto} largó ${w.largo ? `desde el puesto ${w.largo}` : ''} y cruzó primero la meta tras ${f.vueltas ?? ''} vueltas.` : '',
    (f.momentos ?? []).slice(0, 8).join(' '),
    dnfs.length ? `Abandonaron: ${dnfs.map((r: any) => `${r.piloto} (${r.tiempo})`).join(', ')}.` : 'No hubo abandonos.',
    `Campeonato: ${(f.campeonato_pilotos ?? []).slice(0, 3).map((x: any) => `${x.piloto} ${x.puntos}`).join(', ')}.`,
    '[Borrador automático sin IA: completar y revisar antes de publicar.]',
  ].filter((p) => p.trim());
  return { title, dek, paragraphs };
}
