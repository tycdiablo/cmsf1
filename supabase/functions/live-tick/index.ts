// Edge Function: live-tick
// Con `loop` (interruptor live_loop) queda prendida ~2 minutos con la carrera en memoria: transmite primero y guarda después,
// así la transmisión no depende de que la base conteste rápido. Sin `loop`, un paso por llamada como siempre:
// avanza cada carrera en tiempo real hasta "ahora menos 3 segundos" y guarda sólo lo que ya pasó.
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

// ── Motor siempre prendido ───────────────────────────────────────────────────────────────────────────────────────────
const BOOT = Date.now();          // el tiempo máximo se cuenta desde que arranca este proceso, no desde el pedido (ver lifeEnd)
const LIFE_MS = 118000;           // después pasa la posta a otro
const STEP_MS = 3000;
const HOLD_MS = 45000;            // lo máximo que se transmite sin haber podido guardar
const REPEAT = 10;                // cada mensaje repite las vueltas y eventos de los últimos pasos: el que se cortó no pregunta nada
/** Hasta cuándo trabaja este pedido. Un proceso vive 150 s en el plan gratis y 400 s en Pro, y Supabase le puede mandar otro pedido mientras no pasó la mitad:
 *  si llega con más de 100 s de vida es un proceso de los largos, y tiene otra vuelta entera por delante. 0 = ya no alcanza, que lo tome otro. */
function lifeEnd() { const age = Date.now() - BOOT; return age < LIFE_MS - 15000 ? BOOT + LIFE_MS : age < 260000 ? Date.now() + LIFE_MS : 0; }
let END = BOOT + LIFE_MS;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const limit = <T,>(p: PromiseLike<T>, ms: number): Promise<T | null> => Promise.race([Promise.resolve(p).catch(() => null), wait(ms).then(() => null)]);
let looping = false;

/** Un solo WebSocket para mandar. Los permisos se revisan una vez, al entrar al canal; por el otro camino, la base los revisa en cada mensaje. */
function sender() {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, url = `${Deno.env.get('SUPABASE_URL')!.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${key}&vsn=1.0.0`;
  let ws: WebSocket | null = null, ref = 0, opened = 0; const ready = new Set<string>(), asked = new Map<string, number>(), st = { ws: 0, rest: 0, fail: 0 };
  const say = (topic: string, event: string, payload: unknown) => ws!.send(JSON.stringify({ topic, event, payload, ref: String(++ref) }));
  const open = () => {
    if (ws && ws.readyState <= 1) return;
    if (Date.now() - opened < 3000) return;
    opened = Date.now(); ready.clear(); asked.clear();
    try {
      ws = new WebSocket(url);
      ws.onmessage = (e) => { try { const m = JSON.parse(e.data); if (m.event === 'phx_reply' && m.payload?.status === 'ok' && asked.has(m.topic)) ready.add(m.topic); if (m.event === 'phx_close' || m.event === 'phx_error') { ready.delete(m.topic); asked.delete(m.topic); } } catch { /* otro mensaje */ } };
      ws.onerror = () => {}; ws.onclose = () => { ready.clear(); asked.clear(); };
    } catch { ws = null; }
  };
  const join = (topic: string) => {
    const t = `realtime:${topic}`; open();
    if (ws?.readyState !== 1 || ready.has(t) || Date.now() - (asked.get(t) ?? 0) < 8000) return;
    asked.set(t, Date.now());
    say(t, 'phx_join', { config: { broadcast: { ack: false, self: false }, presence: { key: '' }, postgres_changes: [], private: true }, access_token: key });
  };
  const beat = setInterval(() => { try { if (ws?.readyState === 1) say('phoenix', 'heartbeat', {}); } catch { /* se reconecta solo */ } }, 20000);
  return {
    st, join,
    async send(topic: string, payload: unknown) {
      join(topic);
      if (ws?.readyState === 1 && ready.has(`realtime:${topic}`)) { try { say(`realtime:${topic}`, 'broadcast', { type: 'broadcast', event: 'tick', payload }); st.ws++; return; } catch { /* sigue por el otro camino */ } }
      try { const c = await broadcast([{ topic, event: 'tick', payload, private: true }]); if (c < 300) st.rest++; else st.fail++; } catch { st.fail++; }
    },
    close() { clearInterval(beat); try { ws?.close(); } catch { /* ya estaba cerrado */ } },
  };
}

/** Una sesión en memoria. */
async function openSim(admin: any, sim_id: number) {
  const { data: L, error } = await admin.rpc('live_load', { p_sim: sim_id });
  if (error || !L) throw new Error(error?.message ?? 'No pude leer la sesión.');
  const step = isRt(L.input);
  if (L.input?.engine !== ENGINE_VERSION && !step) throw new Error(`Motor ${L.input?.engine} no es ${ENGINE_VERSION}.`);
  const input = step ? rtInput(L) : L.input, rnd = step ? rt.cryptoRnd() : null;
  const state = L.state ?? (step ? rt.initState(input, rnd) : initState(input, L.seed));
  const h = Number(L.horizon_ms);
  return { id: sim_id, L, step, input, rnd, state, h, saved: h, zero: Date.now() - Number(L.now_ms), dec: new Map((L.decisions ?? []).map((d: any) => [d.id, d])) as Map<number, any>,
    pend: { laps: [], events: [], weather: [] } as any, ring: [] as any[], tried: new Set<number>(), job: null as Promise<void> | null, walling: false, radar: Math.floor(h / 30000), over: false, late: 0, slow: 0, err: null as string | null };
}

/** Guarda en segundo plano lo que haya sin guardar. Si falla se vuelve a intentar con todo junto (la base ignora lo repetido). */
function save(admin: any, S: any, extra: any = {}) {
  if (S.job) return S.job;
  const h = S.h, n = { laps: S.pend.laps.length, events: S.pend.events.length, weather: S.pend.weather.length }, t0 = Date.now();
  const body = JSON.parse(JSON.stringify({ sim_id: S.id, prev_horizon: S.saved, horizon: h, state: S.state, ...S.pend, done: false, ...extra }));
  S.job = (async () => {
    const { data: r, error } = await admin.rpc('live_commit', { p: body }).abortSignal(AbortSignal.timeout(20000));
    if (error) { S.err = error.message; S.tried.add(h); return; }
    if (r === 'conflicto' && S.tried.size) { // ¿el intento anterior sí se había guardado y sólo se perdió la respuesta?
      const { data: L } = await admin.rpc('live_load', { p_sim: S.id });
      const at = Number(L?.horizon_ms); if (S.tried.has(at)) { S.saved = at; S.tried.clear(); return; }
    }
    if (r !== 'ok') { S.over = true; S.err = r; return; }
    S.saved = h; S.tried.clear(); S.err = null;
    for (const k of ['laps', 'events', 'weather'] as const) S.pend[k].splice(0, n[k]);
    if (Date.now() - t0 > 2000) S.slow++;
  })().catch((e) => { S.err = (e as Error).message; S.tried.add(h); }).finally(() => { S.job = null; });
  return S.job;
}

async function finish(admin: any, S: any, out: any) {
  const { state } = S;
  const extra: any = { done: true };
  // El motor paso a paso no se recalcula: lo transmitido ES el resultado. El anterior, sí, desde la semilla.
  // (con el paso a paso, el resultado sale entero del estado; las vueltas para la huella son las de este tramo)
  const full = S.step ? rt.toOutput(state, S.pend) : replay(S.L.input, S.L.seed, [...S.dec.values()].sort((a, b) => a.t - b.t || a.id - b.id));
  Object.assign(extra, { results: full.results, fastest: full.fastest, quali: full.quali, output_hash: await outputHash(full), laps_total: full.laps_total, end_ms: state.finishT ?? S.h });
  if (!S.step) state.results = full.results;
  for (let i = 0; i < 20 && !S.over; i++) {
    if (S.job) await S.job;
    if (S.over) break;
    await save(admin, S, extra);
    if (!S.err && S.saved === S.h) break;
    await wait(1500);
    if (Date.now() > END + 24000) break; // el que sigue retoma desde lo último guardado
  }
  if (S.saved !== S.h) return;
  if (full.tyres?.length) await admin.rpc('live_save_tyres', { p_sim: S.id, p_tyres: full.tyres });
  const p = pushPayload(S, out, true); await S.send(`live:${S.id}`, p);
}

function pushPayload(S: any, got: any, done: boolean) {
  const one = {
    prev: S.prev, h: S.h,
    laps: got.laps.map((l: any) => ({ ...pick(l, ['lap', 'driver_id', 'pos', 'lap_ms', 'total_ms', 'gap_ms', 'int_ms', 'tyre', 'tyre_age', 'pits', 'status', 'pen_ms', 'segment', 'secs']), deleted: !!l.deleted })),
    events: got.events.map((e: any) => ({ ...pick(e, ['seq', 't', 'lap', 'kind', 'text', 'radio']), drivers: e.drivers ?? [] })),
    weather: got.weather.map(({ t: _t, ...w }: any) => w),
  };
  S.ring.push(one); if (S.ring.length > REPEAT) S.ring.shift();
  const all = (k: string) => S.ring.flatMap((x: any) => x[k]);
  // `from`: desde qué momento están completas las vueltas y eventos de este mensaje (ver feedMerge.js)
  return { h: S.h, prev: S.prev, from: S.ring[0].prev, done, pos: done ? null : publicPositions(S.state), laps: all('laps'), events: all('events'), weather: all('weather') };
}

async function wallOf(admin: any, S: any, tx: any) {
  if (S.walling) return;
  S.walling = true;
  try { const { data } = await admin.rpc('live_wall_cast', { p_sim: S.id }).abortSignal(AbortSignal.timeout(6000)); await Promise.all((data ?? []).map((m: any) => tx.send(m.topic, m.payload))); } catch { /* el muro no frena la transmisión */ }
  S.walling = false;
}

/** Un paso: pide las órdenes nuevas (si la base no contesta a tiempo, sigue sin ellas y entran en el próximo), avanza, transmite y guarda. */
async function tickSim(admin: any, S: any, worker: string, tx: any) {
  const after = Math.max(0, ...S.dec.keys());
  const res: any = await limit(admin.rpc('live_sync', { p_sim: S.id, p_worker: worker, p_after: after }).abortSignal(AbortSignal.timeout(1500)), 1600);
  if (res?.data) {
    if (!res.data.ok) { S.over = true; S.err = 'sin turno o sesión cerrada'; return; }
    S.zero = Math.min(S.zero, Date.now() - Number(res.data.now_ms)); // la respuesta siempre llega después de medida: vale la que menos tardó
    for (const d of res.data.decisions) S.dec.set(d.id, d);
  } else S.late++;
  const now = Date.now() - S.zero;
  if (now < 1000) return;
  if (S.h - S.saved > HOLD_MS && S.saved >= 0) { save(admin, S); return; } // la base no guarda hace rato: se la espera
  const horizon = Math.floor(now - SAFETY_MS);
  if (horizon <= S.h) return;
  const decs = [...S.dec.values()].sort((a, b) => a.t - b.t || a.id - b.id);
  const got = S.step ? rt.advance(S.state, S.input, S.rnd, decs, horizon) : advance(S.state, S.input, S.L.seed, decs, horizon);
  S.prev = S.h; S.h = horizon;
  for (const k of ['laps', 'events', 'weather']) S.pend[k].push(...got[k]);
  if (S.state.done) { S.send = tx.send; await finish(admin, S, got); S.over = true; return; }
  tx.send(`live:${S.id}`, pushPayload(S, got, false));
  save(admin, S).then(() => {
    if (S.over || S.err) return;
    wallOf(admin, S, tx);
    const r = Math.floor(S.h / 30000);
    if (S.step && r !== S.radar) { S.radar = r; admin.rpc('live_update_radar', { p_sim: S.id, p_plan: rt.radar(S.state, S.L.input), p_base: Math.round(Number(S.L.input.circuit?.base_lap_ms) || 90000) }).then(() => {}, () => {}); }
  });
}

async function runLoop(admin: any, secret: string) {
  const end = lifeEnd();
  if (looping || !end) return; // este proceso ya está ocupado o por terminar: lo toma otro
  looping = true; END = end;
  const worker = crypto.randomUUID(), sims: any[] = []; let tx: any = null, chain = false, steps = 0;
  try {
    const { data: c, error } = await admin.rpc('live_claim', { p_worker: worker });
    if (error || !c?.ok) return;
    let ids: number[] = c.sims ?? [];
    if (ids.length) limit(pending(admin), 60000); // radar, planes y carreras por reanudar: con una sesión corriendo no la demoran
    else { await pending(admin); ids = (await admin.rpc('live_claim', { p_worker: worker })).data?.sims ?? []; }
    if (!ids.length) return;
    tx = sender(); ids.forEach((id) => tx.join(`live:${id}`));
    for (const id of ids) { try { sims.push(await openSim(admin, id)); } catch (e) { await admin.rpc('live_error', { p_sim: id, p_msg: (e as Error).message }); } }
    while (sims.some((S) => !S.over) && Date.now() < END) {
      const t0 = Date.now(); steps++;
      for (const S of sims) if (!S.over) { tx.join(`live:${S.id}`); try { await tickSim(admin, S, worker, tx); } catch (e) { S.over = true; S.err = (e as Error).message; limit(admin.rpc('live_error', { p_sim: S.id, p_msg: S.err }), 3000); } }
      await wait(Math.max(200, STEP_MS - (Date.now() - t0)));
    }
    // Antes de pasar la posta queda todo guardado
    for (const S of sims) { for (let i = 0; i < 12 && !S.over && S.saved !== S.h && Date.now() < END + 22000; i++) { await save(admin, S); if (S.err) await wait(1000); } if (S.job) await S.job; }
    chain = sims.some((S) => !S.over);
  } finally {
    await limit(admin.rpc('live_release', { p_worker: worker }), 4000);
    if (sims.length) console.log(JSON.stringify({ motor: worker.slice(0, 8), steps, sims: sims.map((S) => ({ id: S.id, h: S.h, saved: S.saved, late: S.late, slow: S.slow, err: S.err })), tx: tx?.st }));
    tx?.close(); looping = false;
    // Sigue otro enseguida, sin esperar al reloj de la base
    if (chain) await limit(fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/live-tick`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cron-secret': secret }, body: '{"loop":true}' }), 4000);
  }
}

/** Lo que hay que preparar aparte de avanzar: radar, planes para mostrar y carreras por reanudar. */
async function pending(admin: any) {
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
  return resumed;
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

  if (secret && (await req.json().catch(() => null))?.loop) {
    const run = runLoop(admin, secret).catch((e) => console.error('motor:', (e as Error).message));
    (globalThis as any).EdgeRuntime?.waitUntil?.(run);
    return json({ ok: true, loop: true }, 202);
  }
  const resumed = await pending(admin);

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
