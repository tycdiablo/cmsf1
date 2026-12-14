// Edge Function: live-tick
// Avanza cada carrera en tiempo real hasta "ahora menos 3 segundos" y guarda sólo lo que ya pasó.
// La llama el reloj de la base cada 5 segundos (secreto compartido) o un admin a mano.
// Si un paso falla o llega tarde, el siguiente sigue desde el último estado guardado: el motor
// avanza todo lo atrasado y la base ignora lo que ya estaba (no hay eventos duplicados).
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';
import { initState, advance, replay, outputHash, ENGINE_VERSION, weatherPlan } from './live.js';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const SAFETY_MS = 800; // margen para que una orden recién enviada ya esté guardada antes de usarla (latencia mínima)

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
      if (!L?.input || !L.seed || L.input?.engine !== ENGINE_VERSION) continue;
      await admin.rpc('live_save_forecast', { p_sim: sim_id, p_plan: weatherPlan(L.input, L.seed), p_base: Math.round(Number(L.input.circuit?.base_lap_ms) || 90000) });
    }
  } catch { /* el radar no frena la transmisión */ }

  const { data: list, error } = await admin.rpc('live_running');
  if (error) return json({ error: error.message }, 500);
  const report: any[] = [];
  for (const { sim_id } of list ?? []) {
    try {
      const { data: L, error: e1 } = await admin.rpc('live_load', { p_sim: sim_id });
      if (e1 || !L) throw new Error(e1?.message ?? 'No pude leer la sesión.');
      if (L.input?.engine !== ENGINE_VERSION) throw new Error(`Motor ${L.input?.engine} no es ${ENGINE_VERSION}.`);
      const horizon = Math.floor(Number(L.now_ms) - SAFETY_MS);
      if (horizon <= Number(L.horizon_ms)) { report.push({ sim_id, skip: true }); continue; }
      const state = L.state ?? initState(L.input, L.seed);
      const got = advance(state, L.input, L.seed, L.decisions, horizon);
      const payload: any = {
        sim_id, prev_horizon: Number(L.horizon_ms), horizon, state,
        laps: got.laps, events: got.events, weather: got.weather, done: !!state.done,
      };
      if (state.done) {
        // Resultado oficial y huella: se recalcula todo desde la semilla y el registro (lo mismo que hará /verificar)
        const full = replay(L.input, L.seed, L.decisions);
        payload.results = full.results;
        payload.fastest = full.fastest;
        payload.quali = full.quali; // prácticas y clasificación: tabla oficial
        payload.tyres_left = full.tyres ?? null;
        payload.output_hash = await outputHash(full);
        payload.laps_total = full.laps_total;
        payload.end_ms = state.finishT ?? horizon;
        if (JSON.stringify(full.results) !== JSON.stringify(state.results)) throw new Error('El resultado recalculado no coincide con el de la transmisión.');
      }
      const { data: r, error: e2 } = await admin.rpc('live_commit', { p: payload });
      if (e2) throw new Error(e2.message);
      // Juegos de neumáticos que le quedan a cada piloto para el resto del fin de semana
      if (state.done && r === 'ok' && payload.tyres_left?.length) await admin.rpc('live_save_tyres', { p_sim: sim_id, p_tyres: payload.tyres_left });
      report.push({ sim_id, horizon, laps: got.laps.length, events: got.events.length, done: !!state.done, commit: r });
    } catch (e) {
      const msg = (e as Error).message ?? String(e);
      await admin.rpc('live_error', { p_sim: sim_id, p_msg: msg });
      report.push({ sim_id, error: msg });
    }
  }
  return json({ ok: true, report });
});
