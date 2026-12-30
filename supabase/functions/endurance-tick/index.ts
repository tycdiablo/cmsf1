// Edge Function: endurance-tick — corre las carreras de resistencia (24 h reales). Aparte de live-tick: no toca nada de la F1.
// Queda prendida ~2 minutos con la carrera en memoria, avanza cada 5 s, transmite por WebSocket (canal enduro:<id>, sólo datos públicos),
// guarda cada 15 s y al terminar su turno llama al siguiente. Si se corta, el reloj de la base (una vez por minuto) prende otra, que
// retoma desde lo último guardado: el azar viaja en el estado, así que recalcula exactamente lo mismo que ya se vio.
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import { init, advance, results, snapshot, wall } from './endurance.js';

const BOOT = Date.now(), LIFE_MS = 118000, STEP_MS = 5000, SAVE_S = 15, RING_S = 60;
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Hasta cuándo trabaja este pedido. Un proceso vive 150 s en el plan gratis y 400 s en Pro, y Supabase le puede mandar otro pedido mientras no pasó la mitad:
 *  si llega con más de 100 s de vida es un proceso de los largos, y tiene otra vuelta entera por delante. 0 = ya no alcanza, que lo tome otro. */
function lifeEnd() { const age = Date.now() - BOOT; return age < LIFE_MS - 15000 ? BOOT + LIFE_MS : age < 260000 ? Date.now() + LIFE_MS : 0; }
let busy = false;

/** Un WebSocket para mandar; si no está listo, por HTTP. */
function sender(topic: string) {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, base = Deno.env.get('SUPABASE_URL')!, t = `realtime:${topic}`;
  let ws: WebSocket | null = null, ref = 0, ready = false, opened = 0; const st = { ws: 0, http: 0, fail: 0 };
  const say = (tp: string, event: string, payload: unknown) => ws!.send(JSON.stringify({ topic: tp, event, payload, ref: String(++ref) }));
  const open = () => {
    if ((ws && ws.readyState <= 1) || Date.now() - opened < 4000) return;
    opened = Date.now(); ready = false;
    try {
      ws = new WebSocket(`${base.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${key}&vsn=1.0.0`);
      ws.onopen = () => say(t, 'phx_join', { config: { broadcast: { ack: false, self: false }, presence: { key: '' }, postgres_changes: [], private: true }, access_token: key });
      ws.onmessage = (e) => { try { const m = JSON.parse(e.data); if (m.topic === t && m.event === 'phx_reply' && m.payload?.status === 'ok') ready = true; if (m.topic === t && /phx_(close|error)/.test(m.event)) { ready = false; ws?.close(); } } catch { /* otro mensaje */ } };
      ws.onerror = () => {}; ws.onclose = () => { ready = false; };
    } catch { ws = null; }
  };
  const beat = setInterval(() => { try { if (ws?.readyState === 1) say('phoenix', 'heartbeat', {}); } catch { /* se reconecta */ } }, 20000);
  open();
  return {
    st,
    async send(payload: unknown) {
      open();
      if (ready && ws?.readyState === 1) { try { say(t, 'broadcast', { type: 'broadcast', event: 'tick', payload }); st.ws++; return; } catch { /* por HTTP */ } }
      try {
        const r = await fetch(`${base}/realtime/v1/api/broadcast`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: key, Authorization: `Bearer ${key}` }, body: JSON.stringify({ messages: [{ topic, event: 'tick', payload, private: true }] }), signal: AbortSignal.timeout(1500) });
        await r.body?.cancel(); if (r.ok) st.http++; else st.fail++;
      } catch { st.fail++; }
    },
    close() { clearInterval(beat); try { ws?.close(); } catch { /* ya estaba */ } },
  };
}

async function run(admin: any, secret: string) {
  const end = lifeEnd();
  if (busy || !end) return;
  busy = true;
  const worker = crypto.randomUUID(); let id: number | null = null, tx: any = null, chain = false, err: string | null = null, h = 0, late = 0;
  try {
    const { data: L, error } = await admin.rpc('endurance_claim_run', { p_worker: worker });
    if (error) throw new Error(error.message);
    if (!L) return;
    id = L.id;
    const cfg = { circuit: L.circuit, name: L.name, dur: Math.round(Number(L.hours) * 3600), over: L.over, rain: L.rain ?? undefined, entries: L.entries };
    const fresh = !L.state, st = L.state ?? init(cfg, L.seed);
    h = st.t;
    const orders = new Map<number, any>((L.orders ?? []).map((o: any) => [o.id, o]));
    let zero = Date.now() - Number(L.now_s) * 1000, saved = h, events: any[] = [], laps: any[] = [], ring: any[] = [], job: Promise<void> | null = null;
    const body = (extra: any = {}) => JSON.parse(JSON.stringify({ race: id, worker, h, state: st, snap: snapshot(st, cfg), walls: Object.fromEntries(L.entries.map((e: any) => [e.id, wall(st, cfg, e.id)])), events, laps, done: false, ...extra }));
    const save = (extra: any = {}) => {
      if (job) return job;
      const n = [events.length, laps.length], at = h, b = body(extra);
      job = (async () => {
        const { data: r, error: e } = await admin.rpc('endurance_commit', { p: b }).abortSignal(AbortSignal.timeout(15000));
        if (e) { late++; err = e.message; return; }
        if (r !== 'ok') { id = null; return; } // otro motor tiene el turno
        err = null; saved = at; events.splice(0, n[0]); laps.splice(0, n[1]);
      })().catch((e) => { late++; err = (e as Error).message; }).finally(() => { job = null; });
      return job;
    };
    if (fresh) { await save({ grid: st.grid }); if (err) throw new Error(err); }
    if (Date.now() - zero < -80000) return; // sólo armó la grilla: falta para largar
    tx = sender(`enduro:${L.id}`);
    while (id != null && !st.done && Date.now() < end) {
      const t0 = Date.now(), after = Math.max(st.lastOrder ?? 0, 0, ...orders.keys());
      const s: any = await Promise.race([admin.rpc('endurance_sync', { p_race: L.id, p_worker: worker, p_after: after }).then((x: any) => x, () => null), wait(2000).then(() => null)]);
      if (s?.data) { if (!s.data.ok) { id = null; break; } zero = Math.min(zero, Date.now() - Number(s.data.now_s) * 1000); for (const o of s.data.orders) orders.set(o.id, o); }
      const to = Math.floor((Date.now() - zero) / 1000 - 1);
      if (to > h && !(h - saved > 90)) { // si la base no guarda hace rato, se la espera
        // De a 10 minutos: si estuvo caída mucho tiempo no se pasa del límite de cálculo
        const got = advance(st, cfg, [...orders.values()], Math.min(to, h + 600));
        h = st.t; events.push(...got.events); laps.push(...got.laps); ring.push(...got.events); ring = ring.filter((e) => e.t > h - RING_S);
        for (const k of orders.keys()) if (k < st.lastOrder) orders.delete(k);
        if (!st.done) tx.send({ ...snapshot(st, cfg), ev: ring });
        if (st.done) {
          for (let i = 0; i < 15 && id != null; i++) { if (job) await job; await save({ done: true, results: results(st, cfg) }); if (!err) break; await wait(1500); }
          tx.send({ ...snapshot(st, cfg), ev: ring }); await wait(500); break;
        }
      }
      if (h - saved >= SAVE_S) save();
      await wait(Math.max(200, STEP_MS - (Date.now() - t0)));
    }
    for (let i = 0; i < 10 && id != null && !st.done && saved !== h; i++) { if (job) await job; if (saved === h) break; await save(); if (err) await wait(1000); }
    chain = id != null && !st.done;
  } catch (e) { err = (e as Error).message; } finally {
    if (id != null) await Promise.race([admin.rpc('endurance_release', { p_race: id, p_worker: worker, p_err: chain ? null : err }).then(() => {}, () => {}), wait(4000)]);
    if (tx || err) console.log(JSON.stringify({ resistencia: id, h, late, err, tx: tx?.st }));
    tx?.close(); busy = false;
    if (chain) await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/endurance-tick`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cron-secret': secret }, body: '{}', signal: AbortSignal.timeout(4000) }).catch(() => {});
  }
}

Deno.serve(async (req) => {
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const secret = req.headers.get('x-cron-secret') ?? '';
  const { data: ok } = secret ? await admin.rpc('check_cron_secret', { p: secret }) : { data: false };
  if (!ok) return json({ error: 'No autorizado.' }, 403);
  (globalThis as any).EdgeRuntime?.waitUntil?.(run(admin, secret));
  return json({ ok: true }, 202);
});
