// Edge Function: simulate-race
// Congela las entradas de una sesión, genera la semilla, publica el hash (commit) y
// guarda la sesión completa con la hora a la que se revela cada vuelta y cada evento.
// La llaman los admins (con su sesión) o el reloj automático de la base (con un secreto compartido).
// La autenticación la hace la propia función (verify_jwt desactivado para aceptar al reloj).
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import { simulate, commitHash, outputHash, ENGINE_VERSION } from './engine.js';
import { trazado } from './trazados.js';

const LIVE_ENGINE = 'cmsf1-sim/9'; // motor en tiempo real (web/src/sim/live.js), lo corre la función live-tick
const STEP_ENGINE = 'cmsf1-rt/1'; // motor paso a paso (web/src/sim/rt.js), con el interruptor rt_engine

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const rnd = () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;

// Los atributos detallados del piloto (drivers.attrs) mueven la valoración que usa el motor, comparados contra la
// propia valoración (no contra 50: así todos los de atributos altos quedaban en 100).
// Misma fórmula que web/src/lib/attrs.js → effectiveRating. Sin atributos cargados, queda la valoración pública.
function effectiveRating(rating: number, attrs: Record<string, number> | null) {
  if (!attrs || !Object.keys(attrs).length) return rating;
  const g = (k: string) => (Number.isFinite(Number(attrs[k])) && attrs[k] != null ? Number(attrs[k]) : rating);
  const delta = (g('pace') - rating) * 0.35 + (g('qualy') - rating) * 0.1 + (g('consistency') - rating) * 0.1 + (g('overtaking') - rating) * 0.05;
  return Math.max(1, Math.min(100, Math.round(rating + delta)));
}

// Lo que es de cada equipo nunca va en la parte pública de la sesión (race_sims.input la lee cualquiera)
const SECRET = ['cars', 'strategies', 'custom_strategies', 'auto_new', 'plans', 'prep', 'practice', 'pu_wear'];
function splitInput(input: any) {
  const publicInput: any = {}, hidden: any = { drivers: input.drivers };
  for (const [k, v] of Object.entries(input)) if (v !== undefined) (SECRET.includes(k) ? hidden : publicInput)[k] = v;
  publicInput.drivers = input.drivers.map(({ rating: _r, ...d }: any) => d); // la valoración de la sesión incluye el setup
  return { publicInput, hidden };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

    // ¿Quién llama? Un admin con su sesión, o el reloj automático de la base (secreto compartido).
    const body = await req.json();
    let actor: { id: string | null; name: string };
    const cronSecret = req.headers.get('x-cron-secret');
    if (cronSecret) {
      const { data: ok } = await admin.rpc('check_cron_secret', { p: cronSecret });
      if (!ok) return json({ error: 'Secreto inválido.' }, 403);
      actor = { id: null, name: 'Sistema (automático)' };
    } else {
      const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
      const { data: u } = await admin.auth.getUser(token);
      if (!u?.user) return json({ error: 'Tenés que iniciar sesión.' }, 401);
      const { data: prof } = await admin.from('profiles').select('role, display_name').eq('id', u.user.id).single();
      if (prof?.role !== 'admin') return json({ error: 'Sólo los admins pueden programar simulaciones.' }, 403);
      actor = { id: u.user.id, name: prof.display_name };
    }
    // Si falla una llamada automática, queda anotado en la sesión para verlo en el panel
    const fail = async (msg: string, status = 400) => {
      if (cronSecret && body.race_id && body.session) {
        await admin.from('race_sessions').update({ last_auto_error: msg }).eq('race_id', body.race_id).eq('session', body.session);
      }
      return json({ error: msg }, status);
    };

    const { data: settings } = await admin.from('settings').select('*').single();
    let raceId: number = body.race_id;
    const SESSIONS = ['practica1', 'practica2', 'practica3', 'practica4', 'practica5', 'clasificacion', 'clasificacion_sprint', 'sprint', 'carrera'];
    const session: string = SESSIONS.includes(body.session) ? body.session : 'carrera';
    const isRace = session === 'carrera' || session === 'sprint';

    // Sesión de prueba: se crea en la temporada oculta "Pruebas"
    if (body.action === 'test') {
      if (cronSecret) return json({ error: 'No.' }, 403);
      const { data: season } = await admin.from('seasons').select('id').eq('number', 99).single();
      const mins = Math.min(120, Math.max(2, Number(body.minutes) || 3));
      const { data: last } = await admin.from('races').select('round').eq('season_id', season!.id).order('round', { ascending: false }).limit(1);
      const { data: circ } = await admin.from('circuits').select('name').eq('id', body.circuit_id).single();
      if (!circ) return json({ error: 'Elegí un circuito.' }, 400);
      const { data: race, error } = await admin.from('races').insert({
        season_id: season!.id, round: (last?.[0]?.round ?? 0) + 1, name: `Prueba en ${circ.name}`,
        circuit_id: body.circuit_id, starts_at: new Date(Date.now() + mins * 60000).toISOString(), status: 'programada',
        show_live: body.show_live !== false,
      }).select('id').single();
      if (error) throw error;
      raceId = race.id;
      // Prueba de una sesión que no es la carrera: se le crea su horario y modo
      if (body.session && body.session !== 'carrera') {
        await admin.from('race_sessions').insert({
          race_id: race.id, session: body.session, starts_at: new Date(Date.now() + mins * 60000).toISOString(),
          mode: body.mode === 'instantanea' ? 'instantanea' : 'progresiva', duration_min: Number(body.duration_min) || null,
        });
      }
    }

    const { data: race } = await admin.from('races').select('*').eq('id', raceId).single();
    if (!race) return fail('No existe esa carrera.', 404);
    if (race.status === 'terminada') return fail('La carrera ya se corrió.');
    // Test de pretemporada: su carrera de apoyo vive en la temporada oculta; los pilotos son los que eligieron los admins
    const { data: pretest } = await admin.from('pretests').select('id, season_id, cancelled').eq('race_id', race.id).maybeSingle();
    if (pretest?.cancelled) return fail('Ese test está cancelado.');
    const { data: sess } = await admin.from('race_sessions').select('*').eq('race_id', race.id).eq('session', session).maybeSingle();
    const mode: string = isRace ? 'progresiva' : (sess?.mode ?? 'progresiva');
    const planned = new Date(sess?.starts_at ?? (session === 'sprint' ? race.sprint_at : race.starts_at));
    if (isNaN(planned.getTime())) return fail('Cargale fecha y hora a la sesión.');
    let startsAt = planned;
    if (mode === 'instantanea') startsAt = new Date(Math.max(Date.now() + 5000, planned.getTime()));
    else if (startsAt.getTime() < Date.now() + 60000) return fail('La sesión tiene que empezar al menos 1 minuto en el futuro.');

    // La carrera larga con la grilla de su clasificación, si hubo sesión de clasificación
    let grid: number[] | undefined;
    if (isRace) {
      const qSession = session === 'sprint' ? 'clasificacion_sprint' : 'clasificacion';
      const { data: qs } = await admin.from('race_sessions').select('session').eq('race_id', race.id).eq('session', qSession).maybeSingle();
      if (qs) {
        const { data: qsim } = await admin.from('race_sims').select('id, status').eq('race_id', race.id).eq('session', qSession).neq('status', 'anulada').maybeSingle();
        if (!qsim || qsim.status !== 'terminada') return fail('Primero tiene que terminar la clasificación: la grilla sale de ahí.');
        const { data: qr } = await admin.from('qualifying_results').select('driver_id, pos').eq('sim_id', qsim.id).order('pos');
        grid = (qr ?? []).map((x: any) => x.driver_id);
      }
    }

    const [{ data: circuit }, { data: entriesAll }, { data: teams }, { data: liveFlag }, { data: tyreFlag }] = await Promise.all([
      admin.from('circuits').select('*').eq('id', race.circuit_id).single(),
      pretest
        ? admin.from('pretest_drivers').select('driver_id, team_id, drivers(id, name, rating, number, attrs)').eq('pretest_id', pretest.id)
        : admin.from('season_entries').select('driver_id, team_id, drivers(id, name, rating, number, attrs, active, role_kind, team_id)').eq('season_id', race.season_id),
      admin.from('teams').select('id, name'),
      admin.from('feature_flags').select('enabled').eq('key', 'live_engine').maybeSingle(),
      admin.from('feature_flags').select('enabled').eq('key', 'tyre_allocation').maybeSingle(),
    ]);
    // Física del motor en vivo: qué partes están prendidas queda congelado en las entradas (entra al hash)
    const { data: physFlags } = await admin.from('feature_flags').select('key, enabled')
      .in('key', ['car_physics', 'tyre_model', 'ers_modes', 'drs_rules', 'dirty_air', 'track_evolution']);
    const pf = (k: string) => !!physFlags?.find((x: any) => x.key === k)?.enabled;
    const physicsAll = { brakes: pf('car_physics'), tyre: pf('tyre_model'), ers: pf('ers_modes'), drs: pf('drs_rules'), dirty: pf('dirty_air'), evo: pf('track_evolution') };
    const physicsOn = Object.fromEntries(Object.entries(physicsAll).filter(([, v]) => v));
    // Sesión de prueba corta: se puede limitar la cantidad de pilotos (ej. 3)
    const maxDrivers = body.action === 'test' && Number(body.max_drivers) ? Math.max(1, Math.round(Number(body.max_drivers))) : null;
    // Grilla: la inscripción de la temporada queda para la historia (puntos de un piloto con un equipo anterior o como
    // titular antes de pasar a reserva), pero a la sesión van sólo los titulares activos con el equipo en el que están
    // ahora, y una sola vez cada uno (antes corrían reservas y pilotos que habían cambiado de equipo, duplicados).
    const seen = new Set<number>();
    const grid0 = pretest ? (entriesAll ?? []) : (entriesAll ?? []).filter((e: any) => {
      const d = e.drivers;
      if (!d || seen.has(d.id)) return false;
      const ok = d.active !== false && (d.role_kind ?? 'titular') !== 'reserva' && (d.team_id == null || d.team_id === e.team_id);
      if (ok) seen.add(d.id);
      return ok;
    });
    const entries = maxDrivers ? grid0.slice(0, maxDrivers) : grid0;
    // Motor en tiempo real (flag live_engine): carreras, sprints, prácticas, tests y clasificación "en vivo".
    // Las sesiones "de una" (instantáneas) siguen con el sellado previo del motor v8.
    const live = !!liveFlag?.enabled && (isRace || mode === 'progresiva');
    const { data: stepFlag } = await admin.from('feature_flags').select('enabled').eq('key', 'rt_engine').maybeSingle();
    const liveEngine = stepFlag?.enabled ? STEP_ENGINE : LIVE_ENGINE;
    if (!circuit) return fail('La carrera no tiene circuito.');
    // Versión del trazado con la que se corre esta sesión (editar el circuito después no la cambia)
    const { data: cv } = await admin.from('circuit_versions').select('id').eq('circuit_id', circuit.id).order('version', { ascending: false }).limit(1).maybeSingle();
    const circuitVersion = cv?.id ?? null;
    if (!entries?.length) return fail(pretest ? 'El test no tiene pilotos.' : 'La temporada no tiene pilotos inscriptos.');
    const teamIds = [...new Set(entries.map((e: any) => e.team_id))].sort((a, b) => a - b);
    const { data: cars } = await admin.from('car_attributes').select('*').eq('season_id', pretest?.season_id ?? race.season_id).in('team_id', teamIds);
    // Auto de cada piloto (mejoras y piezas asignadas a un auto): sólo se manda si es distinto del auto del equipo
    const { data: driverCars } = await admin.from('car_attributes_driver').select('*').eq('season_id', pretest?.season_id ?? race.season_id).in('team_id', teamIds);
    // Estrategias elegidas por los jefes y penalizaciones de grilla pendientes (sólo carrera y sprint)
    const { data: priv } = await admin.rpc('race_inputs_private', { p_race: race.id });
    // La sprint tiene su propia estrategia (mig 117: sprint_strategies / sprint_custom_strategies)
    const strategies = !isRace ? [] : (session === 'sprint' ? priv?.sprint_strategies ?? [] : priv?.strategies ?? [])
      .filter((x: any) => entries.some((e: any) => e.driver_id === x.driver_id));
    const customStrategies = !isRace ? [] : (session === 'sprint' ? priv?.sprint_custom_strategies ?? [] : priv?.custom_strategies ?? [])
      .filter((x: any) => entries.some((e: any) => e.driver_id === x.driver_id));
    // Setups (suman o restan unos puntos de valoración) y planes de sesión que armaron los jefes de equipo
    const setupBonus = new Map<number, number>((priv?.setups ?? []).map((x: any) => [x.driver_id, Number(x.bonus) || 0]));
    const plans = isRace ? [] : (priv?.plans ?? []).filter((x: any) => x.session === session && entries.some((e: any) => e.driver_id === x.driver_id));
    const penalties = isRace && session === 'carrera' ? (priv?.penalties ?? []).filter((x: any) => teamIds.includes(x.team_id)) : [];
    // Largan desde la calle de boxes: rompieron el parc fermé o se pasaron de componentes en el finde (pit_starts, mig 128)
    const { data: pitRows } = isRace ? await admin.from('pit_starts').select('driver_id, team_id, reasons').eq('race_id', race.id).eq('session', session).order('id') : { data: [] };
    const pitStart = (pitRows ?? []).filter((x: any) => entries.some((e: any) => e.driver_id === x.driver_id))
      .map((x: any) => ({ driver_id: x.driver_id, team_id: x.team_id, reason: (x.reasons ?? []).join(' · ') }));
    // El motor instantáneo (sin vivo) no tiene calle de boxes: ahí larga último
    const gridPens = [...penalties, ...(live ? [] : pitStart.map((x: any) => ({ ...x, places: 99 })))];

    // Automático y gomas (prácticas y clasificación en vivo): juegos nuevos que el jefe aprobó y equipos en "Lo decido yo"
    const { data: autoFlag } = await admin.from('feature_flags').select('enabled').eq('key', 'auto_tyres').maybeSingle();
    const autoTyres = live && !isRace && !!autoFlag?.enabled;
    const autoIn = autoTyres ? (await admin.rpc('session_auto_inputs', { p_race: race.id, p_session: session })).data : null;
    // Desgaste de la unidad de potencia (pu_units): con el interruptor pu_wear, los componentes gastados rompen más seguido
    const { data: puFlag } = await admin.from('feature_flags').select('enabled').eq('key', 'pu_wear').maybeSingle();
    const puWearOn = live && !!puFlag?.enabled;
    let puWear: Record<string, Record<string, number>> | undefined;
    if (puWearOn) {
      const { data: pu } = await admin.from('pu_units').select('driver_id, part, wear').eq('season_id', race.season_id).eq('status', 'en_uso');
      puWear = {};
      for (const u of pu ?? []) (puWear[u.driver_id] ??= {})[u.part] = Math.round(Number(u.wear) * 10) / 10;
    }
    const autoNew = autoIn?.auto_new ? Object.fromEntries(Object.entries(autoIn.auto_new).filter(([id]) => entries.some((e: any) => String(e.driver_id) === id)).sort(([a], [b]) => Number(a) - Number(b))) : {};
    const manualDrivers: number[] = autoIn?.manual_teams?.length ? entries.filter((e: any) => autoIn.manual_teams.includes(e.team_id)).map((e: any) => e.driver_id) : [];

    const realLaps = circuit.laps ?? 57;
    const raceLaps = race.laps ?? Math.max(5, Math.round((realLaps * settings.race_distance_pct) / 100));
    // En las carreras de prueba se pueden elegir las vueltas (3 a 30)
    const testLaps = body.action === 'test' && Number(body.laps) ? Math.min(30, Math.max(3, Math.round(Number(body.laps)))) : null;
    const laps = testLaps ?? (session === 'sprint' ? Math.max(3, Math.round(raceLaps / 3)) : raceLaps);
    const corners = (Array.isArray(circuit.corners) ? circuit.corners : [])
      .map((c: any) => (typeof c === 'string' ? c : c?.name)).filter(Boolean);
    const air = Math.round((14 + rnd() * 18) * 10) / 10;

    // Duración de prácticas y tandas de la clasificación (en tiempo de sesión)
    const baseLap = Math.round(Number(circuit.base_lap_s ?? 90) * 1000);
    const dur = (sess?.duration_min ?? (session.startsWith('practica') ? 20 : 18)) * 60000;
    const avail = Math.max(6 * baseLap, dur - 2 * 60000 - 3 * baseLap);
    const format = session.startsWith('practica') ? { duration_ms: dur }
      // Tandas de la clasificación: los minutos que eligieron los admins, o un reparto del tiempo de la sesión
      : session.startsWith('clasificacion') ? {
        q1_ms: sess?.q1_min ? Math.round(Number(sess.q1_min) * 60000) : Math.round(avail * 0.4),
        q2_ms: sess?.q2_min ? Math.round(Number(sess.q2_min) * 60000) : Math.round(avail * 0.33),
        q3_ms: sess?.q3_min ? Math.round(Number(sess.q3_min) * 60000) : Math.round(avail * 0.27), break_ms: 60000 }
      : undefined;

    // Juegos de neumáticos del fin de semana (sólo motor en vivo): lo que le quedó a cada piloto en la última sesión
    let tyreSets: any, tyreUsed: any;
    if (live && tyreFlag?.enabled) {
      const alloc = settings.tyre_allocation ?? { S: 8, M: 3, H: 2, I: 4, W: 3 };
      const { data: usage } = await admin.from('tyre_usage').select('driver_id, new_left, used, saved_at, race_sims!inner(status)')
        .eq('race_id', race.id).neq('race_sims.status', 'anulada').order('saved_at', { ascending: true });
      tyreSets = { default: alloc }; tyreUsed = {};
      // Elección de gomas del fin de semana (mig 114): lo que eligió cada jefe para cada piloto; las de lluvia quedan fijas.
      // Si el piloto ya corrió una sesión de este finde, manda lo que le quedó (tyre_usage, abajo).
      if (settings.tyre_choice?.enabled) {
        const { data: ch } = await admin.from('tyre_choices').select('driver_id, alloc').eq('race_id', race.id);
        for (const c of ch ?? []) tyreSets[c.driver_id] = { ...alloc, ...c.alloc };
      }
      for (const u of usage ?? []) { tyreSets[u.driver_id] = u.new_left; tyreUsed[u.driver_id] = u.used; }
    }
    // Cupo de juegos nuevos que se pueden estrenar en esta sesión (como en la F1)
    const newMax = live && tyreFlag?.enabled ? settings.tyre_new_limits?.[session] : null;
    // Tandas largas de las prácticas: en carrera (y sprint) cada piloto cuida mejor los compuestos que probó
    let prep: any, practice: any;
    if (live && isRace) {
      const { data: lr } = await admin.rpc('long_run_data', { p_race: race.id });
      if (lr && Object.keys(lr).length) prep = lr;
    }
    // Conocimiento de pista: vueltas cronometradas en las prácticas (clasificación, sprint y carrera)
    if (live && !session.startsWith('practica')) {
      const { data: pl } = await admin.rpc('practice_laps_data', { p_race: race.id });
      if (pl && Object.keys(pl).length) practice = pl;
    }

    // Entradas congeladas (todo esto entra al hash)
    const input = {
      engine: live ? liveEngine : ENGINE_VERSION,
      race: { id: race.id, name: race.name, round: race.round, sprint: session === 'sprint', session },
      format,
      grid,
      strategies: strategies.length ? strategies.map((x: any) => ({ driver_id: x.driver_id, plan: x.plan })) : undefined,
      custom_strategies: customStrategies.length ? customStrategies.map((x: any) => ({ driver_id: x.driver_id, start: x.start, ...(x.start_set ? { start_set: x.start_set } : {}), stops: x.stops })) : undefined,
      plans: plans.length ? plans.map((x: any) => ({ session: x.session, driver_id: x.driver_id, mode: x.mode, runs: x.runs, tow_for: x.tow_for ?? null, tow_seg: x.tow_seg ?? null })) : undefined,
      physics: live && Object.keys(physicsOn).length ? physicsOn : undefined,
      tyre_sets: tyreSets,
      tyre_used: tyreUsed && Object.keys(tyreUsed).length ? tyreUsed : undefined,
      tyre_rules: newMax && Object.keys(newMax).length ? { new_max: newMax } : undefined,
      prep,
      practice,
      auto_new: autoTyres ? autoNew : undefined,
      pu_wear: puWear && Object.keys(puWear).length ? puWear : undefined,
      // Vida de los juegos usados fijada por los admins para esta carrera (ej. [78, 86])
      used_life: live && tyreSets && Array.isArray(race.used_tyre_life) && race.used_tyre_life.length === 2 ? race.used_tyre_life.map(Number) : undefined,
      // "Lo decido yo" no vuelve solo a boxes en prácticas, gomas pasadas de vida pueden pinchar y hay banderas rojas (motor en vivo)
      features: live ? { manual_hold: true, punctures: true, red_flags: true, run_laps: true, tyre_wear: true, box_once: true, team_orders: true, wear_v2: true, race_v2: true, sc_v2: true, defend_v2: true, team_radios: true, orders_v2: true, luck_v2: true, react_v1: true, realism_v1: true, pits_v2: true, tyre_msg_v1: true, limp_pass_v1: true, cancel_v2: true, life_v2: true, sprint_strat_v1: true, pit_defer_v1: true, box_v2: true, auto_brain_v1: true, ...(pitStart.length ? { pit_start_v1: true } : {}), ...(puWearOn ? { pu_wear_v1: true } : {}), ...(autoTyres ? { auto_tyres_v1: true, auto_tyres_v2: true } : {}) } : undefined,
      pit_start: live && pitStart.length ? pitStart.map((x: any) => ({ driver_id: x.driver_id, reason: x.reason })) : undefined,
      grid_penalties: gridPens.length ? gridPens.map((x: any) => ({ team_id: x.team_id, places: x.places, ...(x.driver_id != null ? { driver_id: x.driver_id, reason: x.reason } : {}) })) : undefined,
      circuit: {
        slug: circuit.slug, name: circuit.name, laps, real_laps: realLaps,
        base_lap_ms: baseLap, kind: circuit.kind,
        ...(live && stepFlag?.enabled ? trazado(circuit.slug) ?? {} : {}), // sectores y rectas reales (sólo los usa el motor paso a paso)
        overtaking: circuit.overtaking, pit_loss_ms: Math.round(Number(circuit.pit_loss_s ?? 21) * 1000),
        corners, turns: circuit.turns ?? 14,
        // Duración de cada compuesto en este circuito (Panel → Circuitos); si falta, el motor usa sus valores por defecto
        // En la sprint la duración (fracción de la carrera) se pasa a la distancia de la sprint: el duro dura las mismas vueltas
        ...(circuit.tyre_life ? { tyre_life: session === 'sprint' && laps < raceLaps
          ? Object.fromEntries(Object.entries(circuit.tyre_life).map(([k, v]) => [k, Math.round(Number(v) * raceLaps / laps * 1000) / 1000]))
          : circuit.tyre_life } : {}),
        // Cantidad de zonas de DRS (las cargadas en Panel → Circuitos; si no hay, 2)
        ...(live && physicsOn.drs ? { drs_zones: Array.isArray(circuit.drs_zones) && circuit.drs_zones.length ? Math.min(4, circuit.drs_zones.length) : 2 } : {}),
      },
      weather: {
        air_c: air, track_c: Math.round((air + 6 + rnd() * 14) * 10) / 10, wind_kmh: Math.round(rnd() * 25),
        wind_dir: Math.floor(rnd() * 360), humidity: Math.round(30 + rnd() * 55), rain_prob: Math.round(rnd() < 0.25 ? 20 + rnd() * 60 : rnd() * 15),
      },
      teams: (teams ?? []).filter((t: any) => teamIds.includes(t.id)).map((t: any) => ({ id: t.id, name: t.name })).sort((a: any, b: any) => a.id - b.id),
      drivers: entries.map((e: any) => ({ id: e.drivers.id, name: e.drivers.name, team_id: e.team_id, rating: Math.max(1, Math.min(100, Math.round((effectiveRating(e.drivers.rating, e.drivers.attrs) + (setupBonus.get(e.drivers.id) ?? 0)) * 10) / 10)), number: e.drivers.number ?? null }))
        .sort((a: any, b: any) => a.id - b.id),
      cars: teamIds.map((id) => {
        const c: any = cars?.find((x: any) => x.team_id === id) ?? {};
        return { team_id: id, power: c.power ?? 50, drag: c.drag ?? 50, downforce: c.downforce ?? 50, grip: c.grip ?? 50,
          efficiency: c.efficiency ?? 50, tyre_wear: c.tyre_wear ?? 50, reliability: c.reliability ?? 50, pit_crew: c.pit_crew ?? 50 };
      }).concat((driverCars ?? []).filter((dc: any) => entries.some((e: any) => e.driver_id === dc.driver_id && e.team_id === dc.team_id)).filter((dc: any) => {
        const c: any = cars?.find((x: any) => x.team_id === dc.team_id) ?? {};
        return ['power', 'drag', 'downforce', 'grip', 'efficiency', 'tyre_wear', 'reliability', 'pit_crew'].some((k) => (dc[k] ?? 50) !== (c[k] ?? 50));
      }).sort((a: any, b: any) => a.driver_id - b.driver_id).map((dc: any) => ({ team_id: dc.team_id, driver_id: dc.driver_id, power: dc.power, drag: dc.drag, downforce: dc.downforce,
        grip: dc.grip, efficiency: dc.efficiency, tyre_wear: dc.tyre_wear, reliability: dc.reliability, pit_crew: dc.pit_crew }))),
    };

    const seed = hex(crypto.getRandomValues(new Uint8Array(16)));
    if (live) {
      // Tiempo real: NO se simula nada ahora. Se publica el hash (semilla + entradas) y la función live-tick
      // la va calculando mientras pasa. La semilla y el registro de órdenes se publican con el resultado oficial.
      const inputHash = await commitHash(seed, input);
      const { publicInput, hidden } = splitInput(input);
      const maxEnd = new Date(startsAt.getTime() + Math.round(laps * baseLap * 3) + 30 * 60000); // tope: la hora real de fin la pone el motor
      const { data: simId, error } = await admin.rpc('store_race_sim', {
        p: {
          race_id: race.id, session, engine_version: liveEngine, input: publicInput, hidden, input_hash: inputHash, output_hash: 'pendiente',
          seed, laps_total: laps, starts_at: startsAt.toISOString(), ends_at: maxEnd.toISOString(),
          live_scale: 1, quali_reveal_at: startsAt.toISOString(), created_by: actor.id ?? '', created_by_name: actor.name,
          results: [], fastest: null, quali: [], laps: [], events: [], weather: [],
        },
      });
      if (error) return fail(error.message);
      await admin.from('race_sims').update({ live: true, circuit_version_id: circuitVersion }).eq('id', simId);
      // Equipos que eligieron "Lo decido yo" por defecto: sus pilotos arrancan así (el jefe los manda a pista)
      if (manualDrivers.length) await admin.rpc('live_seed_manual', { p_sim: simId, p_drivers: manualDrivers });
      if (penalties.length) await admin.rpc('mark_penalties_applied', { p_race: race.id, p_ids: penalties.map((x: any) => x.id) });
      if (cronSecret) await admin.from('race_sessions').update({ last_auto_error: null }).eq('race_id', race.id).eq('session', session);
      return json({ sim_id: simId, race_id: race.id, input_hash: inputHash, starts_at: startsAt, live: true });
    }
    const out = simulate(input, seed);
    const [inputHash, outHash] = await Promise.all([commitHash(seed, input), outputHash(out)]);

    // Reloj de la transmisión. Progresiva: ritmo real (~1:30 por vuelta). Instantánea: todo se ve al empezar.
    const instant = mode === 'instantanea';
    const scale = 1;
    const at = (ms: number) => new Date(startsAt.getTime() + (instant ? 0 : Math.round(ms * scale))).toISOString();
    const prevTotal = new Map<number, number>();
    const lapRows = out.laps.map((r: any) => {
      // Carrera: cada vuelta se revela cuando empieza (para mover el auto en el mapa). Prácticas y qualy: al completarla.
      const from = !isRace || r.status === 'dnf' ? r.total_ms : (prevTotal.get(r.driver_id) ?? 0);
      if (r.status !== 'dnf') prevTotal.set(r.driver_id, r.total_ms);
      return { ...r, reveal_at: at(from) };
    });
    const lapStart = new Map<number, string>();
    for (const r of lapRows) if (!lapStart.has(r.lap) || r.reveal_at < lapStart.get(r.lap)!) lapStart.set(r.lap, r.reveal_at);
    const lastMs = Math.max(0, out.duration_ms, ...out.laps.map((r: any) => r.total_ms), ...out.events.map((e: any) => e.t));
    const endsAt = new Date(startsAt.getTime() + (instant ? 10000 : Math.round(lastMs * scale) + 15000));
    // Resultados de la tabla: en prácticas y qualy al terminar la sesión; la grilla interna de la carrera, 5 min antes
    const qualiReveal = !isRace ? endsAt : new Date(Math.max(Date.now(), startsAt.getTime() - 5 * 60000));

    // Autos y estrategias son secretos hasta que termina la sesión: se publican junto con la semilla.
    // El hash publicado ahora ya los incluye, así que no se pueden cambiar.
    const { publicInput, hidden } = splitInput(input);
    const { data: simId, error } = await admin.rpc('store_race_sim', {
      p: {
        race_id: race.id, session, engine_version: ENGINE_VERSION, input: publicInput, hidden, input_hash: inputHash, output_hash: outHash,
        seed, laps_total: out.laps_total, starts_at: startsAt.toISOString(), ends_at: endsAt.toISOString(),
        live_scale: scale, quali_reveal_at: qualiReveal.toISOString(),
        created_by: actor.id ?? '', created_by_name: actor.name,
        results: out.results, fastest: out.fastest,
        quali: out.quali,
        laps: lapRows,
        events: out.events.map((e: any) => ({ ...e, reveal_at: at(e.t) })),
        weather: out.weather.map((w: any, i: number) => ({ ...w, flag: out.flags[i]?.flag ?? 'verde', reveal_at: lapStart.get(w.lap) ?? at(0) })),
      },
    });
    if (error) return fail(error.message);
    if (circuitVersion) await admin.from('race_sims').update({ circuit_version_id: circuitVersion }).eq('id', simId);
    if (penalties.length) await admin.rpc('mark_penalties_applied', { p_race: race.id, p_ids: penalties.map((x: any) => x.id) });
    if (cronSecret) await admin.from('race_sessions').update({ last_auto_error: null }).eq('race_id', race.id).eq('session', session);
    return json({ sim_id: simId, race_id: race.id, input_hash: inputHash, starts_at: startsAt, ends_at: endsAt });
  } catch (e) {
    return json({ error: (e as Error).message ?? String(e) }, 500);
  }
});
