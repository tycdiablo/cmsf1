// Edge Function: live-tick
// Avanza cada carrera en tiempo real hasta "ahora menos 3 segundos" y guarda sólo lo que ya pasó.
// La llama el reloj de la base cada 5 segundos (secreto compartido) o un admin a mano.
// Si un paso falla o llega tarde, el siguiente sigue desde el último estado guardado: el motor
// avanza todo lo atrasado y la base ignora lo que ya estaba (no hay eventos duplicados).
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import { initState, advance, replay, outputHash, commitHash, ENGINE_VERSION, weatherPlan } from './live.js';
import * as rt from './rt.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
// Motor paso a paso (cmsf1-rt): el azar se sortea en el momento y no se guarda ninguna semilla de la carrera. `plan_seed` sólo fija
// el pronóstico inicial y el plan del automático, para que sean los mismos que ya se vieron antes de largar.
const isRt = (input: any) => input?.engine === rt.ENGINE_VERSION;
const rtInput = (L: any) => ({ ...L.input, plan_seed: L.seed });
const SAFETY_MS = 800; // margen para que una orden recién enviada ya esté guardada antes de usarla (latencia mínima)

// ── Transmisión por WebSocket (Realtime): lo mismo que ya devuelven live_positions y live_feed (público), una sola vez para
// todos. Canal privado de sólo lectura. Se prende con el interruptor `realtime`; si falla, la página sigue preguntando.
let rtFlag = { on: false, at: 0 };
async function realtimeOn(admin: any) {
  if (Date.now() - rtFlag.at > 30000) {
    const { data } = await admin.from('feature_flags').select('enabled').eq('key', 'realtime').maybeSingle();
    rtFlag = { on: !!data?.enabled, at: Date.now() };
  }
  return rtFlag.on;
}
const pick = (o: any, keys: string[]) => Object.fromEntries(keys.map((k) => [k, o[k] ?? null]));
/** Igual que la función live_positions de la base: sólo datos públicos del estado (nada de desgaste, batería ni órdenes). */
function publicPositions(st: any) {
  const num = (x: any) => (x == null ? null : Number(x));
  return {
    kind: st.kind ?? 'race',
    freeze: 'rfUntil' in st ? { from: num(st.rfFrom), until: num(st.rfUntil) } : null,
    cars: Object.entries(st.cars ?? {}).map(([id, c]: [string, any]) => ({
      id: Number(id),
      w: c.out ? 'out' : c.done ? 'fin' : c.elim ? 'elim' : st.kind === 'session' && c.where != null && c.where !== 'track' ? 'garage' : 'track',
      k: c.lapKind ?? null, s: num(c.sec), t0: num(c.tStart), te: num(c.tEnd), ls: num(c.lapStart), sm: c.secMs ?? null,
      lap: Number(c.laps ?? 0), tyre: c.tyre ?? null, ...(Array.isArray(c.tr) && !c.out && !c.elim && !(st.kind === 'session' && c.where !== 'track') ? { tr: c.nx ? [...c.tr, c.nx] : c.tr } : {}), pin: !!c.pitThisLap && typeof c.pitThisLap === 'object' && !Array.isArray(c.pitThisLap), drs: !!c.drs,
    })).sort((a, b) => a.id - b.id),
  };
}
async function broadcast(messages: any[]) {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/realtime/v1/api/broadcast`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` },
    body: JSON.stringify({ messages }), signal: AbortSignal.timeout(1500),
  });
  return r.status;
}
/** Muro de boxes: a cada jefe que lo está mirando, sus autos y nada más, por su canal privado (qué y a quién lo decide la base). */
async function castWall(admin: any, sim_id: number) {
  const { data, error } = await admin.rpc('live_wall_cast', { p_sim: sim_id });
  if (error || !data?.length) return error?.message ?? 0;
  return await broadcast(data.map((m: any) => ({ topic: m.topic, event: 'tick', payload: m.payload, private: true })));
}
async function castTick(sim_id: number, prev: number, h: number, state: any, got: any) {
  const payload = {
    h, prev, done: !!state.done, pos: state.done ? null : publicPositions(state),
    laps: got.laps.map((l: any) => ({ ...pick(l, ['lap', 'driver_id', 'pos', 'lap_ms', 'total_ms', 'gap_ms', 'int_ms', 'tyre', 'tyre_age', 'pits', 'status', 'pen_ms', 'segment', 'secs']), deleted: !!l.deleted })),
    events: got.events.map((e: any) => ({ ...pick(e, ['seq', 't', 'lap', 'kind', 'text', 'radio']), drivers: e.drivers ?? [] })),
    weather: got.weather.map(({ t: _t, ...w }: any) => w),
  };
  return await broadcast([{ topic: `live:${sim_id}`, event: 'tick', payload, private: true }]);
}

Deno.serve(async (req) => {
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const secret = req.headers.get('x-cron-secret');
  if (secret) {
    const { data: ok } = await admin.rpc('check_cron_secret', { p: secret });
    if (!ok) return json({ error: 'Secreto inválido.' }, 403);
  } else {
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: u } = await admin.auth.getUser(token);
    const { data: prof } = u?.user ? await admin.from('profiles').select('role').eq('id', u.user.id).single() : { data: null };
    if (prof?.role !== 'admin') return json({ error: 'No autorizado.' }, 401);
  }

  // Radar de lluvia: plan de clima de las sesiones que empiezan pronto (privado; la página sólo ve el radar)
  try {
    const { data: pend } = await admin.rpc('live_forecast_pending');
    for (const { sim_id } of pend ?? []) {
      const { data: L } = await admin.rpc('live_load', { p_sim: sim_id });
      if (L?.input && L.seed && isRt(L.input)) {
        if (!L.state) await admin.rpc('live_update_radar', { p_sim: sim_id, p_plan: rt.radar(rt.initState(rtInput(L)), L.input), p_base: Math.round(Number(L.input.circuit?.base_lap_ms) || 90000) });
        continue;
      }
      if (!L?.input || !L.seed || L.input?.engine !== ENGINE_VERSION) continue;
      await admin.rpc('live_save_forecast', { p_sim: sim_id, p_plan: weatherPlan(L.input, L.seed), p_base: Math.round(Number(L.input.circuit?.base_lap_ms) || 90000) });
    }
  } catch { /* el radar no frena la transmisión */ }

  // Plan con el que quedó armado cada auto, para que su jefe lo vea y cambie las paradas antes de largar
  try {
    const { data: pend } = await admin.rpc('live_plans_pending');
    for (const { sim_id } of pend ?? []) {
      const { data: L } = await admin.rpc('live_load', { p_sim: sim_id });
      if (!L?.input || !L.seed || (L.input?.engine !== ENGINE_VERSION && !isRt(L.input))) continue;
      const cars = Object.values((isRt(L.input) ? rt.initState(rtInput(L)) : initState(L.input, L.seed)).cars ?? {}) as any[];
      await admin.rpc('live_save_plans', { p_sim: sim_id, p_plans: cars.map((c) => ({ driver_id: c.id, tyre: c.tyre, stints: c.plan })) });
    }
  } catch { /* no frena la transmisión */ }

  // Carreras que se reanudan desde un momento exacto: se rearma ese estado con la semilla y las órdenes originales y
  // desde ahí sigue con una semilla nueva (secreta hasta el final, con su huella publicada al reanudar)
  const resumed: any[] = [];
  const { data: due, error: eDue } = await admin.rpc('live_resume_pending');
  if (eDue) resumed.push({ error: eDue.message });
  for (const r of due ?? []) {
    try {
      const pub = { ...r.input, resume: { at: r.cut_ms, seed: r.seed, lap: r.lap, sim: r.from_sim } }, full = { ...pub, ...r.hidden };
      if (isRt(full)) { // el estado exacto quedó guardado: sigue desde ahí con suerte nueva
        if (!r.state) throw new Error('No está guardado el estado de ese momento.');
        const { data: id, error: e } = await admin.rpc('live_resume_store', { p: { id: r.id, input: pub, hidden: r.hidden, seed: r.seed, input_hash: await commitHash(r.seed, full), state: r.state, laps: r.laps, events: r.events, weather: r.weather } });
        if (e) throw new Error(e.message);
        resumed.push({ from: r.from_sim, sim_id: id }); continue;
      }
      if (full.engine !== ENGINE_VERSION) throw new Error(`Motor ${full.engine} no es ${ENGINE_VERSION}.`);
      const seed = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
      const state = initState(full, seed), got = advance(state, full, seed, r.decisions, r.cut_ms);
      const { data: id, error: e } = await admin.rpc('live_resume_store', { p: { id: r.id, input: pub, hidden: r.hidden, seed, input_hash: await commitHash(seed, full), state, ...got } });
      if (e) throw new Error(e.message);
      resumed.push({ from: r.from_sim, sim_id: id });
    } catch (e) { resumed.push({ from: r.from_sim, error: (e as Error).message }); }
  }

  const { data: list, error } = await admin.rpc('live_running');
  if (error) return json({ error: error.message }, 500);
  const report: any[] = [];
  for (const { sim_id } of list ?? []) {
    try {
      const { data: L, error: e1 } = await admin.rpc('live_load', { p_sim: sim_id });
      if (e1 || !L) throw new Error(e1?.message ?? 'No pude leer la sesión.');
      const step = isRt(L.input);
      if (L.input?.engine !== ENGINE_VERSION && !step) throw new Error(`Motor ${L.input?.engine} no es ${ENGINE_VERSION}.`);
      const horizon = Math.floor(Number(L.now_ms) - SAFETY_MS);
      if (horizon <= Number(L.horizon_ms)) { report.push({ sim_id, skip: true }); continue; }
      const input = step ? rtInput(L) : L.input, rnd = step ? rt.cryptoRnd() : null;
      const state = L.state ?? (step ? rt.initState(input, rnd) : initState(input, L.seed));
      const got = step ? rt.advance(state, input, rnd, L.decisions, horizon) : advance(state, input, L.seed, L.decisions, horizon);
      let mismatch: string | null = null;
      const payload: any = {
        sim_id, prev_horizon: Number(L.horizon_ms), horizon, state,
        laps: got.laps, events: got.events, weather: got.weather, done: !!state.done,
      };
      if (state.done) {
        // Resultado oficial y huella: se recalcula todo desde la semilla y el registro (lo mismo que hará /verificar)
        // (el motor paso a paso no se recalcula: lo que se transmitió ES el resultado)
        const full = step ? rt.toOutput(state, got) : replay(L.input, L.seed, L.decisions);
        payload.results = full.results;
        payload.fastest = full.fastest;
        payload.quali = full.quali; // prácticas y clasificación: tabla oficial
        payload.tyres_left = full.tyres ?? null;
        payload.output_hash = await outputHash(full);
        payload.laps_total = full.laps_total;
        payload.end_ms = state.finishT ?? horizon;
        // El resultado oficial es SIEMPRE el recalculado (es el que se puede verificar con la semilla). Si no coincide con
        // la transmisión no se traba la sesión (antes quedaba colgada sin terminar): se publica igual y queda el aviso.
        if (JSON.stringify(full.results) !== JSON.stringify(state.results)) {
          const order = (r: any[]) => (r ?? []).map((x) => `${x.driver_id}:${x.status}:${x.laps}`).join(',');
          mismatch = order(full.results) === order(state.results)
            ? 'Aviso: el recálculo difiere en milisegundos de la transmisión (mismo orden). Se publicó el recalculado.'
            : 'Aviso: el recálculo cambia posiciones respecto de la transmisión. Se publicó el recalculado (el verificable).';
          state.results = full.results;
        }
      }
      const { data: r, error: e2 } = await admin.rpc('live_commit', { p: payload });
      if (e2) throw new Error(e2.message);
      if (r === 'ok' && step && !state.done && Math.floor(horizon / 30000) !== Math.floor(Number(L.horizon_ms) / 30000)) await admin.rpc('live_update_radar', { p_sim: sim_id, p_plan: rt.radar(state, L.input), p_base: Math.round(Number(L.input.circuit?.base_lap_ms) || 90000) });
      let cast: unknown = null, wall: unknown = null;
      if (r === 'ok') {
        try {
          if (await realtimeOn(admin)) {
            // Por separado: si falla el muro, la transmisión sale igual (y al revés)
            const safe = (p: Promise<unknown>) => p.catch((e) => (e as Error).message);
            [cast, wall] = await Promise.all([safe(castTick(sim_id, Number(L.horizon_ms), horizon, state, got)), state.done ? null : safe(castWall(admin, sim_id))]);
          }
        } catch (e) { cast = (e as Error).message; }
      }
      if (mismatch) await admin.rpc('live_error', { p_sim: sim_id, p_msg: mismatch });
      // Juegos de neumáticos que le quedan a cada piloto para el resto del fin de semana
      if (state.done && r === 'ok' && payload.tyres_left?.length) await admin.rpc('live_save_tyres', { p_sim: sim_id, p_tyres: payload.tyres_left });
      report.push({ sim_id, horizon, laps: got.laps.length, events: got.events.length, done: !!state.done, commit: r, cast, wall });
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      await admin.rpc('live_error', { p_sim: sim_id, p_msg: msg });
      report.push({ sim_id, error: msg });
    }
  }
  return json({ ok: true, report, ...(resumed.length ? { resumed } : {}) });
});
