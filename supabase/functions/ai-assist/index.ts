// Edge Function: ai-assist
// Ayudas con IA (Gemini) basadas en los datos de la página. Nada se publica solo.
//   stock_images  (admin)  busca fotos de stock (Pexels o Unsplash) para una nota
//   news_topic    (admin)  nota sobre un tema con la información que pasan los admins → queda PENDIENTE
//   bio_driver    (admin)  biografía de un piloto con sus datos
//   bio_team      (admin)  historia/biografía de un equipo
//   sanction_advice (admin) sugiere una sanción para un incidente (la decide un admin)
//   radio         (admin)  radio de equipo acorde al radio_style del piloto
//   team_tips     (jefe/admin) sugerencias para el jefe de su equipo (sección Mi equipo)
//   team_brief    (jefe/admin) resumen en JSON del equipo, pensado para que lo lea un agente (p. ej. Claude)
//   setup_help    (jefe/admin) propone un setup para un piloto suyo según el circuito y la opinión del piloto (no guarda nada)
// Si el modelo está saturado prueba con otros (GEMINI_FALLBACK_MODELS opcional).
// Secrets: GEMINI_API_KEY (+ GEMINI_MODEL opcional), PEXELS_API_KEY o UNSPLASH_ACCESS_KEY.
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';

const DEFAULT_MODEL = 'gemini-flash-latest';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const SYSTEM = `Sos parte del equipo de CM'S F1, un campeonato simulado de Fórmula 1 entre community managers argentinos.
Escribís en español rioplatense (vos, tenés). No inventes hechos: usá sólo los datos que te paso.
Las cifras de rendimiento de los autos y los atributos internos son secretos: no des números, como mucho tendencias.`;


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

async function gemini(prompt: string, schema?: unknown, temperature = 0.8): Promise<any> {
  const key = Deno.env.get('GEMINI_API_KEY');
  if (!key) throw new Error('Falta configurar la clave de Gemini (secret GEMINI_API_KEY en Supabase).');
  const { data } = await geminiRequest(key, {
    systemInstruction: { parts: [{ text: SYSTEM }] },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { ...(schema ? { responseMimeType: 'application/json', responseSchema: schema } : {}), temperature, maxOutputTokens: 8192 },
  });
  const cand = data?.candidates?.[0];
  if (!cand) throw new Error('Gemini no devolvió respuesta.');
  const text = (cand.content?.parts ?? []).map((p: any) => p.text ?? '').join('');
  return schema ? JSON.parse(text) : text;
}

const slugify = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'nota';

async function stock(query: string) {
  const px = Deno.env.get('PEXELS_API_KEY');
  const un = Deno.env.get('UNSPLASH_ACCESS_KEY');
  if (px) {
    const r = await fetch(`https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&per_page=12&orientation=landscape`, { headers: { Authorization: px } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Pexels respondió ${r.status}`);
    return (d.photos ?? []).map((p: any) => ({ url: p.src.large2x ?? p.src.large, thumb: p.src.medium, credit: `${p.photographer} (Pexels)` }));
  }
  if (un) {
    const r = await fetch(`https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=12&orientation=landscape`, { headers: { Authorization: `Client-ID ${un}` } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Unsplash respondió ${r.status}`);
    return (d.results ?? []).map((p: any) => ({ url: p.urls.regular, thumb: p.urls.small, credit: `${p.user?.name} (Unsplash)` }));
  }
  throw new Error('Falta configurar PEXELS_API_KEY (o UNSPLASH_ACCESS_KEY) como secret de Supabase para buscar fotos de stock.');
}

async function driverFacts(admin: any, id: number) {
  const { data: d } = await admin.from('drivers').select('name, number, nationality, rating, bio, role_kind, radio_style, aliases, team_id, teams:team_id(name), principal:principal_team_id(name)').eq('id', id).single();
  const { data: st } = await admin.from('driver_standings').select('season_id, points, wins, podiums, poles, starts, dnfs').eq('driver_id', id);
  const { data: ss } = await admin.from('seasons').select('id, name');
  const name = Object.fromEntries((ss ?? []).map((s: any) => [s.id, s.name]));
  return { piloto: d, temporadas: (st ?? []).map((x: any) => ({ temporada: name[x.season_id], ...x, season_id: undefined })) };
}

async function teamFacts(admin: any, id: number) {
  const { data: t } = await admin.from('teams').select('name, full_name, principal_name, base, founded, history, motto, aliases').eq('id', id).single();
  const { data: st } = await admin.from('constructor_standings').select('season_id, points, wins, podiums').eq('team_id', id);
  const { data: ss } = await admin.from('seasons').select('id, name');
  const name = Object.fromEntries((ss ?? []).map((s: any) => [s.id, s.name]));
  const { data: dr } = await admin.from('drivers').select('name, number, rating').eq('team_id', id).eq('active', true);
  return { equipo: t, pilotos: dr, temporadas: (st ?? []).map((x: any) => ({ temporada: name[x.season_id], ...x, season_id: undefined })) };
}

async function teamBrief(admin: any, teamId: number) {
  const { data: season } = await admin.from('seasons').select('id, name, number').eq('status', 'activa').eq('hidden', false).limit(1).single();
  const sid = season?.id;
  const [team, ds, cs, drivers, fin, car, eng, rd, races, pen, ledger] = await Promise.all([
    admin.from('teams').select('id, name, principal_name').eq('id', teamId).single(),
    admin.from('driver_standings').select('driver_id, points, wins, podiums').eq('season_id', sid),
    admin.from('constructor_standings').select('team_id, points, wins').eq('season_id', sid),
    admin.from('season_entries').select('driver_id, drivers(name, number, rating, radio_style, car_slot, role_kind)').eq('season_id', sid).eq('team_id', teamId),
    admin.from('team_finances').select('balance, spent, infra, tunnel_hours').eq('season_id', sid).eq('team_id', teamId).maybeSingle(),
    admin.from('car_attributes').select('*').eq('season_id', sid).eq('team_id', teamId).maybeSingle(),
    admin.from('team_engines').select('price_paid, engines(name, profile, power, top_speed, acceleration, durability, efficiency, drivability, cooling)').eq('season_id', sid).eq('team_id', teamId).maybeSingle(),
    admin.from('rd_projects').select('status, outcome_label, design_done_at, build_done_at, rd_catalog:catalog_id(area, part, level)').eq('season_id', sid).eq('team_id', teamId).order('started_at', { ascending: false }).limit(8),
    admin.from('races').select('id, round, name, status, starts_at, circuit_id').eq('season_id', sid).order('round'),
    admin.from('grid_penalties').select('places, reason').eq('season_id', sid).eq('team_id', teamId).is('applied_race_id', null),
    admin.from('finance_ledger').select('at, amount, kind, description').eq('season_id', sid).eq('team_id', teamId).order('at', { ascending: false }).limit(10),
  ]);
  const sortedC = (cs.data ?? []).sort((a: any, b: any) => b.points - a.points);
  return {
    temporada: season?.name, equipo: team.data,
    posicion_constructores: sortedC.findIndex((x: any) => x.team_id === teamId) + 1 || null,
    constructores: sortedC.slice(0, 10),
    pilotos: (drivers.data ?? []).map((e: any) => ({ id: e.driver_id, ...e.drivers, campeonato: (ds.data ?? []).find((x: any) => x.driver_id === e.driver_id) ?? null })),
    finanzas: fin.data, auto: car.data, motor: eng.data, proyectos_id: rd.data,
    proximas_carreras: (races.data ?? []).filter((r: any) => r.status === 'programada').slice(0, 3),
    ultimas_carreras: (races.data ?? []).filter((r: any) => r.status === 'terminada').slice(-3),
    penalizaciones_pendientes: pen.data, movimientos: ledger.data,
    como_actuar: 'Con la cuenta del jefe de equipo podés usar las mismas funciones de la página: set_strategy (estrategia de carrera) y las de I+D (ver docs/CLAUDE-JEFE-DE-EQUIPO.md).',
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
    const body = await req.json();
    const kind: string = body.kind;
    // El reloj de carrera puede pedir las valoraciones con el secreto compartido (sólo ese tipo de pedido)
    let prof: any = null;
    let isAdmin = false;
    let serverMode = false;
    const cronSecret = req.headers.get('x-cron-secret');
    if (cronSecret) {
      const { data: ok } = await admin.rpc('check_cron_secret', { p: cronSecret });
      if (!ok) return json({ error: 'Secreto inválido.' }, 403);
      if (kind !== 'race_ratings') return json({ error: 'Secreto inválido para este pedido.' }, 403);
      serverMode = true;
      isAdmin = true;
    } else {
      const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      const { data: u } = await admin.auth.getUser(token);
      if (!u?.user) return json({ error: 'Tenés que iniciar sesión.' }, 401);
      const { data: p2 } = await admin.from('profiles').select('role, team_id, display_name').eq('id', u.user.id).single();
      prof = p2;
      isAdmin = prof?.role === 'admin';
    }

    if (kind === 'team_tips' || kind === 'team_brief') {
      const teamId = Number(isAdmin ? (body.team_id ?? prof?.team_id) : prof?.team_id);
      if (!teamId || (!isAdmin && prof?.role !== 'jefe')) return json({ error: 'Sólo para jefes de equipo.' }, 403);
      const brief = await teamBrief(admin, teamId);
      if (kind === 'team_brief') return json({ brief });
      const r = await gemini(`Sos el ingeniero de datos del jefe de equipo. Con este resumen de su equipo, dale entre 4 y 6 sugerencias concretas y priorizadas para las próximas carreras (estrategia, inversión en I+D, motor, plata, penalizaciones pendientes, duelo entre sus pilotos). Cada una en una oración corta y accionable, con el porqué. No inventes datos.\n\nDatos (JSON):\n${JSON.stringify(brief)}`,
        { type: 'OBJECT', properties: { tips: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['tips'] }, 0.6);
      return json({ tips: r.tips ?? [] });
    }

    if (kind === 'setup_help') {
      if (!isAdmin && prof?.role !== 'jefe') return json({ error: 'Sólo para jefes de equipo.' }, 403);
      const raceId = Number(body.race_id), driverId = Number(body.driver_id);
      if (!raceId || !driverId) return json({ error: 'Falta la carrera o el piloto.' }, 400);
      // La opinión del piloto se pide con la sesión del usuario: la base valida que el piloto sea de su equipo
      const userDb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
        global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
      const { data: fb, error: fe } = await userDb.rpc('setup_feedback', { p_race: raceId, p_driver: driverId });
      if (fe) return json({ error: fe.message }, 403);
      const [{ data: race }, { data: drv }] = await Promise.all([
        admin.from('races').select('name, circuits(name, slug, kind, overtaking, laps, turns, length_km)').eq('id', raceId).single(),
        admin.from('drivers').select('name').eq('id', driverId).single(),
      ]);
      const KEYS = ['front_wing', 'rear_wing', 'ride_height', 'suspension', 'differential', 'brake_bias', 'tyre_pressure', 'gearing'];
      const cur = Object.fromEntries(KEYS.map((k) => [k, Math.max(0, Math.min(100, Math.round(Number(body.current?.[k] ?? 50))))]));
      const r = await gemini(`Sos el ingeniero de pista de un equipo de F1 simulada. Proponé un setup para ${drv?.name ?? 'el piloto'} en ${race?.name ?? 'la próxima carrera'}.
Cada parámetro va de 0 a 100 (50 = neutro):
- front_wing / rear_wing: más alto = más carga y grip en curva, menos velocidad punta.
- ride_height: más alto = más tolerante a pianos y baches (callejeros, lluvia), menos carga.
- suspension: más alto = más rígida, mejor en curvas rápidas y circuitos lisos.
- differential: más alto = más tracción a la salida, más subviraje en la entrada.
- brake_bias: más alto = frenada más adelante.
- tyre_pressure: más alto = menos resistencia pero menos grip y más desgaste.
- gearing: más alto = marchas largas para rectas largas.
Circuito: ${JSON.stringify(race?.circuits ?? {})} (kind: velocidad = rectas largas, lento = curvas lentas, mixto = intermedio).
Setup actual: ${JSON.stringify(cur)}.
Opinión del piloto sobre el setup guardado (si "available" es false todavía no probó el auto; "subir/bajar" con "poco" ≈ 5-10 puntos y "mucho" ≈ 15-25): ${JSON.stringify(fb)}.
Si hay opinión del piloto, priorizala. Si no, partí del tipo de circuito. Devolvé los 8 valores, el preset más parecido y una explicación corta (2 o 3 oraciones, rioplatense) de qué cambiaste y por qué. No inventes datos ni digas que conocés el ideal secreto del piloto.`,
        { type: 'OBJECT', properties: {
          values: { type: 'OBJECT', properties: Object.fromEntries(KEYS.map((k) => [k, { type: 'NUMBER' }])), required: KEYS },
          preset: { type: 'STRING', enum: ['velocidad', 'equilibrado', 'carga', 'callejero', 'lluvia'] },
          explanation: { type: 'STRING' } }, required: ['values', 'explanation'] }, 0.4);
      const values = Object.fromEntries(KEYS.map((k) => [k, Math.max(0, Math.min(100, Math.round(Number(r.values?.[k] ?? cur[k]))))]));
      return json({ values, preset: r.preset ?? null, explanation: String(r.explanation ?? '').slice(0, 600) });
    }

    if (kind === 'race_ratings') {
      if (!isAdmin) return json({ error: 'Sólo los admins pueden pedir valoraciones.' }, 403);
      const simId = Number(body.sim_id);
      if (!simId) return json({ error: 'Falta la sesión (sim_id).' }, 400);
      const { data: sim } = await admin.from('race_sims').select('id, race_id, session, status').eq('id', simId).single();
      if (!sim) return json({ error: 'No existe esa sesión.' }, 400);
      if (sim.status !== 'terminada') return json({ error: 'La sesión todavía no terminó.' }, 400);
      if (!['carrera', 'sprint'].includes(sim.session)) return json({ error: 'Las valoraciones se calculan tras la carrera o el sprint.' }, 400);
      const { data: dupP } = await admin.from('rating_proposals').select('id, status').eq('sim_id', simId).order('created_at', { ascending: false }).limit(1);
      if (dupP?.[0] && dupP[0].status !== 'rechazada') return json({ skipped: 'Ya existe una propuesta para esta sesión.', proposal_id: dupP[0].id });
      const { data: race } = await admin.from('races').select('id, name, season_id').eq('id', sim.race_id).single();
      const { data: results } = await admin.from('race_results').select('driver_id, team_id, position, status, grid, fastest_lap, time_text').eq('race_id', sim.race_id).eq('session', sim.session);
      if (!results?.length) return json({ error: 'Esta sesión no tiene resultados cargados.' }, 400);
      const drvIds = [...new Set(results.map((r: any) => r.driver_id))];
      const [{ data: drvs }, { data: teams }, { data: logs }] = await Promise.all([
        admin.from('drivers').select('id, name, rating').in('id', drvIds),
        admin.from('teams').select('id, name'),
        admin.from('driver_rating_log').select('driver_id, delta, at').in('driver_id', drvIds).order('at', { ascending: false }).limit(200),
      ]);
      const ratingOf = Object.fromEntries((drvs ?? []).map((d: any) => [d.id, d.rating]));
      const nameOf = Object.fromEntries((drvs ?? []).map((d: any) => [d.id, d.name]));
      const teamName = Object.fromEntries((teams ?? []).map((t: any) => [t.id, t.name]));
      const recentOf: Record<number, number[]> = {};
      for (const l of logs ?? []) {
        if ((recentOf[l.driver_id] ?? []).length < 2) (recentOf[l.driver_id] ??= []).push(Number(l.delta));
      }
      const matePos = (r: any) => {
        const mates = results.filter((x: any) => x.team_id === r.team_id && x.driver_id !== r.driver_id && x.status === 'fin' && x.position != null);
        return mates.length ? Math.min(...mates.map((x: any) => x.position)) : null;
      };
      const hechos = [...results].sort((a: any, b: any) => (a.position ?? 99) - (b.position ?? 99)).map((r: any) => ({
        driver_id: r.driver_id, piloto: nameOf[r.driver_id] ?? `#${r.driver_id}`, equipo: teamName[r.team_id] ?? '—',
        posicion: r.position, estado: r.status, grilla: r.grid, vuelta_rapida: r.fastest_lap || undefined,
        abandono: r.status === 'fin' ? undefined : r.time_text,
        rating_actual: ratingOf[r.driver_id], compañero_pos: matePos(r),
        suma_ultimas_2: (recentOf[r.driver_id] ?? []).reduce((a: number, b: number) => a + b, 0),
      }));
      const r = await gemini(`Valoraciones dinámicas de ${sim.session} en ${race?.name ?? 'la carrera'}. Para CADA piloto que corrió, proponé un delta ENTERO entre -2 y +2 (0 si no hay mérito ni demérito claro) y una razón corta en rioplatense.
Criterios, en orden: 1) remontada o caída respecto de la grilla (largar P20 y llegar P3 es un gran mérito); 2) duelo con su compañero de equipo (compañero_pos); 3) resultado destacado: victoria, podio o vuelta rápida suman; 4) abandono por accidente propio resta; abandono por falla mecánica NO resta; 5) NO uses la posición esperada según el rating: un piloto de los de arriba que remonta merece crédito aunque no llegue a su posición "esperada", y uno de atrás que termina donde largó no suma puntos por eso solo. Respetá el tope de ±5 en tres carreras: si suma_ultimas_2 ya va alto, achicá el delta positivo (y al revés si va muy negativo).
Datos de la carrera (JSON): ${JSON.stringify(hechos)}`,
        { type: 'OBJECT', properties: { proposals: { type: 'ARRAY', items: { type: 'OBJECT', properties: { driver_id: { type: 'NUMBER' }, delta: { type: 'NUMBER' }, reason: { type: 'STRING' } }, required: ['driver_id', 'delta', 'reason'] } } }, required: ['proposals'] }, 0.3);
      const validIds = new Set(drvIds);
      const proposals = (Array.isArray(r?.proposals) ? r.proposals : [])
        .filter((p: any) => validIds.has(Number(p.driver_id)))
        .map((p: any) => ({ driver_id: Number(p.driver_id), delta: Math.max(-2, Math.min(2, Math.round(Number(p.delta) || 0))), reason: String(p.reason ?? '').slice(0, 200) }));
      if (!proposals.length) return json({ error: 'La IA no devolvió propuestas válidas.' }, 400);
      const { data: ins, error: ierr } = await admin.from('rating_proposals').insert({
        season_id: race?.season_id ?? null, race_id: sim.race_id, session: sim.session, sim_id: simId,
        proposals, ai_model: 'Gemini', created_by_name: serverMode ? 'IA (automática)' : (prof?.display_name ?? 'Admin'),
      }).select('id').single();
      if (ierr) throw ierr;
      return json({ proposal_id: ins.id, count: proposals.length });
    }

    if (!isAdmin) return json({ error: 'Sólo los admins pueden usar esta ayuda.' }, 403);

    if (kind === 'stock_images') {
      const q = String(body.query ?? '').trim();
      if (!q) return json({ error: 'Escribí qué querés buscar.' }, 400);
      return json({ images: await stock(q) });
    }

    if (kind === 'bio_driver') {
      const f = await driverFacts(admin, Number(body.driver_id));
      const text = await gemini(`Escribí la biografía de este piloto para su perfil (2 o 3 párrafos, tono periodístico deportivo, sin listas ni markdown). Usá sólo estos datos:\n${JSON.stringify(f)}\n\nAyuda del admin (opcional): ${body.hint ?? 'ninguna'}`);
      return json({ text: String(text).trim() });
    }

    if (kind === 'bio_team') {
      const f = await teamFacts(admin, Number(body.team_id));
      const text = await gemini(`Escribí la historia del equipo para su perfil (3 o 4 párrafos, tono periodístico deportivo, sin listas ni markdown). Usá sólo estos datos:\n${JSON.stringify(f)}\n\nAyuda del admin (opcional): ${body.hint ?? 'ninguna'}`);
      return json({ text: String(text).trim() });
    }

    if (kind === 'radio') {
      const f = await driverFacts(admin, Number(body.driver_id));
      const style = f.piloto?.radio_style || 'neutro';
      const r = await gemini(`Escribí 3 mensajes de radio de equipo para ${f.piloto?.name} en esta situación: ${body.situation ?? 'carrera normal'}.\nEstilo de radio del piloto (respetalo): ${style}.\nCada mensaje, una línea, como si fuera el ingeniero hablándole al piloto (o el piloto respondiendo).`,
        { type: 'OBJECT', properties: { radios: { type: 'ARRAY', items: { type: 'STRING' } } }, required: ['radios'] }, 0.9);
      return json({ radios: r.radios ?? [] });
    }

    if (kind === 'sanction_advice') {
      const f = body.driver_id ? await driverFacts(admin, Number(body.driver_id)) : null;
      const r = await gemini(`Sos un comisario deportivo. Con la descripción del incidente, proponé una sanción justa y proporcional, como en la Fórmula 1 real (advertencia, multa en millones, puntos de penalización, segundos, posiciones en carrera, posiciones en la grilla de la próxima carrera, puntos de superlicencia, descalificación o salida desde el pitlane). Los admins deciden: sos sólo una ayuda. Explicá el motivo en 1 o 2 oraciones.\n\nIncidente: ${body.incident}\nTipo: ${body.incident_type ?? 'sin especificar'}\nReincidencia / contexto del piloto: ${JSON.stringify(f)}`,
        { type: 'OBJECT', properties: { kind: { type: 'STRING', enum: ['advertencia', 'multa', 'puntos', 'tiempo', 'posiciones_carrera', 'grilla', 'superlicencia', 'descalificacion', 'pitlane'] }, amount: { type: 'NUMBER' }, reason: { type: 'STRING' } }, required: ['kind', 'amount', 'reason'] }, 0.4);
      return json({ suggestion: r });
    }

    if (kind === 'news_topic') {
      const topic = String(body.topic ?? '').trim(), info = String(body.info ?? '').trim();
      if (!topic || !info) return json({ error: 'Falta el tema o la información.' }, 400);
      const team = body.team_id ? await teamFacts(admin, Number(body.team_id)) : null;
      const r = await gemini(`Escribí una nota de prensa sobre este tema.\nTema: ${topic}\n\nInformación que pasaron los admins (es la fuente principal; no agregues hechos que no estén acá o en los datos):\n${info}\n\nDatos de la página (opcional): ${JSON.stringify(team)}\n\nTítulo corto con gancho (máx. 90 caracteres), bajada de una o dos oraciones y entre 4 y 8 párrafos de texto corrido sin markdown. Además, una consulta corta en inglés para buscar fotos de stock relacionadas.`,
        { type: 'OBJECT', properties: { title: { type: 'STRING' }, dek: { type: 'STRING' }, paragraphs: { type: 'ARRAY', items: { type: 'STRING' } }, image_query: { type: 'STRING' } }, required: ['title', 'dek', 'paragraphs', 'image_query'] });
      const paragraphs = (r.paragraphs ?? []).map(String).filter(Boolean);
      if (!r.title || !paragraphs.length) throw new Error('La IA devolvió una nota vacía; probá de nuevo.');
      let images: string[] = [];
      let imageNote = '';
      if (body.stock) {
        try { images = (await stock(String(r.image_query || topic))).slice(0, 3).map((x: any) => x.url); } catch (e) { imageNote = (e as Error).message; }
      }
      const { data: news, error } = await admin.from('news').insert({
        slug: `${slugify(r.title)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36).slice(0, 5)}`,
        title: String(r.title).slice(0, 140), dek: r.dek, body: paragraphs.join('\n\n'),
        team_id: body.team_id ?? null, status: 'pendiente', kind: 'manual', ai_generated: true,
        image_url: images[0] ?? null, images,
        author_name: `Redacción CM'S F1 (IA) · pedido de ${prof?.display_name ?? 'admin'}`,
      }).select('id, slug').single();
      if (error) throw error;
      return json({ news, imageNote });
    }

    return json({ error: 'Pedido desconocido.' }, 400);
  } catch (e) {
    return json({ error: (e as Error).message ?? String(e) }, 500);
  }
});
