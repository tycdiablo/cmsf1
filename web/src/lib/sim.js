// Lectura de una transmisión: datos fijos de la simulación + lo que el servidor ya reveló.
import { createBroadcast, DELAY_BASE } from './broadcast';
import { poll, pollWait } from './poll';
import { onLive, fresh } from './liveChannel';
import { mergeFeed, takePush } from './feedMerge';
import { useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { must } from './useQuery';

export const TYRE = {
  S: { name: 'Blando', short: 'B', color: '#E10600' },
  M: { name: 'Medio', short: 'M', color: '#F5C400' },
  H: { name: 'Duro', short: 'D', color: '#EDEDED' },
  I: { name: 'Intermedio', short: 'I', color: '#2EB82E' },
  W: { name: 'Lluvia', short: 'Ll', color: '#1E7BE6' },
};

/** Trazado genérico mientras el circuito no tenga SVG cargado. */
export const GENERIC_TRACK = {
  d: 'M160 470 L640 470 C760 470 800 430 830 380 L900 250 C930 190 900 120 830 110 L700 95 C640 88 610 130 580 170 L520 250 C490 290 440 290 410 260 L330 180 C290 140 230 120 180 150 C120 185 100 260 110 330 L120 420 C125 455 140 470 160 470 Z',
  viewBox: '60 60 900 450',
};

/** Busca qué simulación mostrar: la pedida, la que está en vivo / por largar, o la última terminada. */
export async function findSim(simParam) {
  return dedupeDrivers(await findSim0(simParam));
}
/**
 * Un piloto una sola vez: si una sesión salió con el mismo piloto en dos autos (inscripción vieja en otro equipo), las
 * tablas con claves repetidas se mezclaban y mostraban a ese piloto en varias filas. Queda el primero.
 */
export function dedupeDrivers(sim) {
  const ds = sim?.input?.drivers;
  if (!Array.isArray(ds)) return sim;
  const seen = new Set();
  const uniq = ds.filter((d) => (seen.has(d.id) ? false : (seen.add(d.id), true)));
  return uniq.length === ds.length ? sim : { ...sim, input: { ...sim.input, drivers: uniq } };
}
async function findSim0(simParam) {
  const cols = '*, races!inner(id, name, round, season_id, circuit_id, sprint, show_live, seasons!inner(hidden))';
  if (simParam) return supabase.from('race_sims').select(cols).eq('id', simParam).maybeSingle().then(must);
  // Visibles: las de temporadas públicas y las de prueba marcadas para mostrarse
  const visible = (x) => !x.races.seasons.hidden || x.races.show_live;
  // Primero una lista corta y después la elegida entera: cada sesión trae todo su armado y pedir diez completas era pesado
  const slim = 'id, races!inner(show_live, seasons!inner(hidden))';
  const whole = (x) => supabase.from('race_sims').select(cols).eq('id', x.id).maybeSingle().then(must);
  const open = (await supabase.from('race_sims').select(slim).in('status', ['programada', 'en_vivo'])
    .order('starts_at').limit(10).then(must)).filter(visible);
  if (open.length) return whole(open[0]);
  const last = (await supabase.from('race_sims').select(slim).eq('status', 'terminada')
    .order('ends_at', { ascending: false }).limit(10).then(must)).filter(visible);
  return last[0] ? whole(last[0]) : null;
}

/**
 * Atraso de la transmisión respecto del reloj del servidor (ver broadcast.js): 7 s con la base sana y más si los datos
 * llegan tarde. Es una variable viva: quien la importa ve siempre el valor actual.
 */
export let BROADCAST_DELAY_MS = DELAY_BASE;
const cast = createBroadcast();
let clockOffset = 0; // desfase entre este aparato y el servidor (lo mide useFeed)

/**
 * Orden en vivo de una sesión (prácticas/qualy): mejor vuelta del segmento actual, como la tabla de la transmisión.
 * Sin tiempo en el segmento: quedan detrás, con más vueltas hechas adelante. El Dashboard usa este mismo criterio
 * (antes no filtraba por segmento y su orden se desincronizaba de la transmisión en Q2/Q3).
 */
export function sessionBestOrder(laps, ids, t, segment) {
  const best = new Map(), count = new Map();
  for (const r of laps) {
    if (r.total_ms > t) continue;
    if (segment && segment !== 'FP' && r.segment !== segment) continue;
    count.set(r.driver_id, (count.get(r.driver_id) ?? 0) + 1);
    if (r.lap_ms && !r.deleted && (best.get(r.driver_id) == null || r.lap_ms < best.get(r.driver_id))) best.set(r.driver_id, r.lap_ms);
  }
  return [...ids].sort((a, b) => (best.get(a) ?? Infinity) - (best.get(b) ?? Infinity) || (count.get(b) ?? 0) - (count.get(a) ?? 0) || a - b);
}

/**
 * Posiciones de una práctica o clasificación en el instante t. En la clasificación manda la tanda: primero los que siguen (por su
 * mejor vuelta de la tanda en curso; sin tiempo, en el orden en que pasaron) y después los eliminados, cada uno con el tiempo de la
 * tanda en la que quedó afuera. `segs` son las tandas ya corridas por las banderas rojas. Map(id → { pos, best, gapMs, intMs, seg, out }).
 */
export function sessionTower(laps, ids, t, segs, events = []) {
  const all = [...laps].filter((r) => r.total_ms <= t), quali = segs.length > 0 && segs[0].name !== 'FP';
  const bests = (seg) => { const m = new Map(); for (const r of all) if ((!seg || r.segment === seg) && r.lap_ms && !r.deleted && r.lap_ms < (m.get(r.driver_id) ?? Infinity)) m.set(r.driver_id, r.lap_ms); return m; };
  const rows = [];
  let active = quali ? [...ids] : sessionBestOrder(all, ids, t), cur = quali ? null : bests();
  if (quali) {
// Un corte por tanda, en orden: el primer aviso de «Eliminados» es el de la Q1 y el segundo el de la Q2
    const cuts = events.filter((e) => e.kind === 'session' && e.t <= t && /Eliminados/.test(e.text ?? '')).sort((a, b) => a.t - b.t).map((e) => new Set(e.drivers ?? []));
    for (const [i, g] of segs.entries()) {
      if (i && t < g.start && !all.some((r) => r.segment === g.name)) break; // en la pausa sigue a la vista el resultado de la tanda anterior
      const m = bests(g.name), was = new Map(active.map((id, k) => [id, k]));
      active = i ? [...active].sort((a, b) => (m.get(a) ?? Infinity) - (m.get(b) ?? Infinity) || was.get(a) - was.get(b)) : sessionBestOrder(all, active, t, g.name);
      cur = m;
      if (g.keep && t >= g.flag) {
        const cut = active.filter((id) => cuts[i]?.has(id)), out = cut.length ? cut : active.slice(g.keep);
        rows.unshift(...out.map((id) => ({ id, best: m.get(id) ?? null, seg: g.name, out: true })));
        active = active.filter((id) => !out.includes(id));
      }
    }
  }
  rows.unshift(...active.map((id) => ({ id, best: cur?.get(id) ?? null })));
  return new Map(rows.map((x, i) => {
    const lead = rows[0].best, prev = rows[i - 1], same = prev && prev.seg === x.seg;
    return [x.id, { ...x, pos: i + 1, gapMs: x.best != null && lead != null && !x.out ? x.best - lead : undefined, intMs: i === 0 && x.best != null ? 0 : same && x.best != null && prev.best != null ? x.best - prev.best : undefined }];
  }));
}

/** Va pidiendo al servidor lo que ya se puede ver. Devuelve vueltas, eventos, clima y el desfase de reloj. */
export function useFeed(sim) {
  const [feed, setFeed] = useState({ laps: new Map(), events: [], weather: [], offset: 0, loaded: false });
  const ref = useRef({ maxLap: 0, seq: -1, laps: new Map(), events: [], weather: new Map(), offset: 0, lastLap: new Map(), out: new Set() });
  useEffect(() => {
    if (!sim) return undefined;
    // Prácticas y clasificaciones: las vueltas se numeran por piloto, así que el cursor por número de vuelta
    // de la carrera se saltearía algunas. Esas sesiones se siguen por hora de revelado (live_feed_session).
    const bySession = sim.session !== 'carrera' && sim.session !== 'sprint';
    ref.current = { maxLap: 0, seq: -1, laps: new Map(), events: [], weather: new Map(), offset: 0, since: null, sess: bySession, lastLap: new Map(), out: new Set() };
    let alive = true, timer, busy = false, again = false;
    const show = (st) => setFeed({ laps: new Map(st.laps), events: [...st.events], weather: [...st.weather.values()].sort((a, b) => a.lap - b.lap), offset: st.offset, loaded: true });
    const tick = async () => {
      if (busy) { again = true; return; }
      busy = true; again = false; clearTimeout(timer);
      try { await ask(); } catch { if (alive) timer = setTimeout(tick, 4000); }
      busy = false;
      if (alive && again) { clearTimeout(timer); timer = setTimeout(tick, 300); }
    };
    const ask = async () => {
      const st = ref.current;
      const t0 = Date.now();
      let res = null;
      if (st.sess) {
        res = await supabase.rpc('live_feed_session', { p_sim: sim.id, p_since: st.since, p_after_seq: st.seq });
        // Si la migración todavía no se aplicó, se sigue con la función de siempre (pidiendo todas las vueltas)
        if (res.error && (res.error.code === 'PGRST202' || res.error.code === '42883')) st.sess = false;
      }
          // Carrera: se piden las vueltas desde la última que completó el auto MÁS atrasado que sigue en carrera
      // (no desde la del líder: si no, las vueltas de los doblados se perdían y aparecían a 10 vueltas o más).
      if (!st.sess) {
        const alive = [...st.lastLap.entries()].filter(([id]) => !st.out.has(id)).map(([, l]) => l);
        const after = bySession || !alive.length ? 0 : Math.max(0, Math.min(...alive) - 1);
        res = await supabase.rpc('live_feed', { p_sim: sim.id, p_after_lap: after, p_after_seq: st.seq });
      }
      const { data, error } = res;
      if (!alive) return;
      if (!error && data) {
        const rtt = Date.now() - t0;
        st.offset = new Date(data.now).getTime() - (t0 + rtt / 2); clockOffset = st.offset;
        // Con margen: el motor en vivo guarda cada vuelta unos segundos después de la hora en que ocurrió,
        // así que pedir sólo "desde la última consulta" se salteaba vueltas (los autos desaparecían del mapa).
        if (st.sess && data.until) st.since = new Date(new Date(data.until).getTime() - 30000).toISOString();
        mergeFeed(st, data);
        st.loaded = true;
        show(st);
      }
      const took = Date.now() - t0;
      const now = Date.now() + st.offset;
      const start = new Date(sim.starts_at).getTime(), end = new Date(sim.ends_at).getTime();
      // Antes de largar se consulta poco; en vivo, apenas guarda el motor (cada 3 s); terminada, nunca más.
      // Si la transmisión llega por WebSocket, sólo se repasa cada 30 s por las dudas.
      const wait = now > end + 60000 ? null : now < start - 60000 ? 30000 : sim.live && fresh(sim.id) ? 28000 + Math.random() * 6000 : pollWait(sim.live && now > start ? cast.waitFeed(now - start, 4000) : 4000, took);
      if (wait) timer = setTimeout(tick, wait);
    };
    tick();
    // Lo que manda el motor por WebSocket. Si faltó un mensaje (o es el primero), se le pide a la base lo que falte.
    let gapT = null, watch = null;
    // (si el celular congeló la página, el reloj salta de golpe al volver: primero se le da tiempo al WebSocket, que se pone al día solo)
    const watchAt = (ms) => { const due = Date.now() + ms; watch = setTimeout(() => (Date.now() - due > 1500 ? watchAt(4500) : tick()), ms); };
    const off = sim.live && sim.output_hash === 'pendiente' ? onLive(sim.id, (m) => {
      const st = ref.current, r = takePush(st, m);
      if (r === 'ok') show(st);
      else if (r === 'gap') { clearTimeout(gapT); gapT = setTimeout(tick, Math.random() * 600); }
      // Si se corta el WebSocket, vuelve a preguntar sin esperar los 30 s
      clearTimeout(watch); watchAt(8000 + Math.random() * 1000);
      if (m.done) { clearTimeout(gapT); gapT = setTimeout(tick, 300 + Math.random() * 1500); }
    }) : null;
    return () => { alive = false; clearTimeout(timer); clearTimeout(gapT); clearTimeout(watch); off?.(); };
  }, [sim?.id]);
  return feed;
}

/**
 * Vuelta de la carrera (la del líder) en cada momento: sirve para numerar el minuto a minuto. Cada evento trae la
 * vuelta del auto que lo protagoniza, y un doblado que para en boxes aparecía en "V22" después de eventos de la "V23".
 */
export function raceLapAt(laps) {
  const first = [];
  for (const r of laps.values()) if (r.lap && r.total_ms != null && (first[r.lap] == null || r.total_ms < first[r.lap])) first[r.lap] = r.total_ms;
  const times = first.map((x, lap) => [lap, x]).filter(([, x]) => x != null).sort((a, b) => a[0] - b[0]);
  return (t) => { let lap = 1; for (const [l, x] of times) { if (x < t) lap = l + 1; else break; } return lap; };
}

/** Vueltas agrupadas por piloto, ordenadas. */
export function lapsByDriver(laps) {
  const m = new Map();
  for (const r of laps.values()) {
    if (!m.has(r.driver_id)) m.set(r.driver_id, []);
    m.get(r.driver_id).push(r);
  }
  for (const arr of m.values()) arr.sort((a, b) => a.lap - b.lap);
  return m;
}

/**
 * Estado de cada auto en el instante simT (ms de carrera simulada).
 * progress = vueltas completas + fracción de la vuelta actual.
 */
export function typicalLap(byDriver) {
  const lapMs = [];
  for (const rows of byDriver.values()) for (const r of rows) if (r.lap_ms && r.lap > 1) lapMs.push(r.lap_ms);
  lapMs.sort((a, b) => a - b);
  return lapMs[Math.floor(lapMs.length / 2)] ?? 90000;
}

export function carStates(byDriver, simT, gridIds) {
  const out = [];
  // Duración típica de una vuelta (para mover a un auto cuya vuelta todavía no se reveló)
  const typical = typicalLap(byDriver);
  for (const id of gridIds) {
    const rows = byDriver.get(id) ?? [];
    let prevTotal = 0, state = { id, progress: 0, lap: 1, row: null, last: null, status: 'run', open: true };
    for (const r of rows) {
      if (r.status === 'dnf') {
        if (simT >= r.total_ms) { state = { ...state, status: 'dnf', progress: (r.lap - 1) + 0.5, row: r }; break; }
        state = { ...state, progress: (r.lap - 1) + Math.min(0.5, (simT - prevTotal) / Math.max(1, r.total_ms - prevTotal) * 0.5), lap: r.lap, row: r, open: false };
        break;
      }
      if (simT >= r.total_ms) {
        state = { ...state, progress: r.lap, lap: r.lap + 1, last: r, row: r };
        if (r.status === 'fin') { state.status = 'fin'; break; }
        prevTotal = r.total_ms;
        continue;
      }
      const frac = (simT - prevTotal) / Math.max(1, r.total_ms - prevTotal);
      state = { ...state, progress: (r.lap - 1) + Math.max(0, Math.min(0.999, frac)), lap: r.lap, row: r, open: false };
      break;
    }
    // Sin la vuelta actual revelada: sigue con su ritmo, sin pasar la línea (no adelanta nada de lo que viene)
    if (state.open && state.status === 'run' && simT > prevTotal) {
      const est = (state.last?.lap_ms ?? typical);
      state.progress = (state.last?.lap ?? 0) + Math.min(0.97, (simT - prevTotal) / est);
    }
    out.push(state);
  }
  return out;
}

/**
 * Bandera roja en curso (carrera): la última roja ya transmitida sin reanudación (SC, VSC o verde) después.
 * Mientras dura, los autos esperan en la calle de boxes: el motor los congela y en el mapa no deben quedar en la pista.
 */
export function redFlagNow(events, t) {
  let red = null;
  for (const e of [...events].sort((a, b) => a.t - b.t)) {
    if (e.t > t) break;
    if (e.kind === 'red') red = e;
    else if (red && ['sc', 'vsc', 'green'].includes(e.kind)) red = null;
  }
  return red;
}
/** Lugar en la calle de boxes (fracción de la vuelta, justo antes de la línea) para el auto en la posición pos. */
export const pitParkFrac = (pos) => ((((0.985 - ((pos ?? 20) - 1) * 0.0035) % 1) + 1) % 1);

export function fmtMs(ms) {
  if (ms == null) return '—';
  const m = Math.floor(ms / 60000);
  const s = ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
  return `${m}:${s}`;
}
export function fmtGapS(ms) {
  if (ms == null) return '';
  return `+${(ms / 1000).toFixed(1)}`;
}

/**
 * Sesiones del motor en vivo: la hora de fin y el estado se conocen recién cuando terminan.
 * Mientras están en vivo, se vuelve a leer la sesión cada 15 s (así deja de decir "En vivo" al terminar).
 */
export function useLiveRefresh(q) {
  const live = !!q.data?.live && q.data?.output_hash === 'pendiente';
  useEffect(() => {
    if (!live) return undefined;
    let first = true; // recién se leyó: la primera vuelta no pide
    const id = q.data.id; let at = Date.now();
    const stop = poll(() => { if (first) { first = false; return null; } if (fresh(id) && Date.now() - at < 180000) return null; at = Date.now(); return q.refresh?.(); }, 15000);
    // Con el WebSocket andando no hace falta: el motor avisa cuando termina
    let late = null;
    const off = onLive(id, (m) => { if (m.done) { clearTimeout(late); late = setTimeout(() => q.refresh?.(), 1500 + Math.random() * 3000); } });
    return () => { stop(); off(); clearTimeout(late); };
  }, [live, q.data?.id]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Posición actual de cada auto en una sesión del motor en vivo (en boxes / en pista, vuelta y sector). */
export function useLivePositions(sim, active) {
  const [pos, setPos] = useState(null);
  useEffect(() => {
    if (!sim?.live || !active) { setPos(null); return undefined; }
    let alive = true, timer, over = false;
    const start = new Date(sim.starts_at).getTime(), simNow = () => Date.now() + clockOffset - start;
    cast.reset(); BROADCAST_DELAY_MS = cast.delay;
    const tick = async () => {
      clearTimeout(timer);
      if (fresh(sim.id)) { timer = setTimeout(tick, 4000); return; } // llega por WebSocket: no hace falta preguntar
      const t0 = Date.now();
      const { data, error } = await supabase.rpc('live_positions', { p_sim: sim.id });
      if (!alive) return;
      over = !data && !error; // terminó (o no arrancó): no hay datos que esperar
      if (data && cast.data(Number(data.h), simNow())) setPos((p) => keepTrails(p, data));
      timer = setTimeout(tick, pollWait(data ? cast.wait(simNow(), 3000) : 3000, Date.now() - t0));
    };
    const clock = setInterval(() => { if (!over && !document.hidden) BROADCAST_DELAY_MS = cast.step(simNow()); }, 40);
    const onShow = () => { if (!document.hidden) { cast.mute(simNow()); if (cast.horizon == null) tick(); else { clearTimeout(timer); timer = setTimeout(tick, 3500); } } }; // antes de preguntar, le da tiempo al WebSocket
    document.addEventListener('visibilitychange', onShow);
    tick();
    const off = onLive(sim.id, (m) => {
      if (m.done) { timer && clearTimeout(timer); timer = setTimeout(tick, 8000); return; }
      if (m.pos && cast.data(Number(m.h), simNow())) { over = false; setPos((p) => keepTrails(p, { ...m.pos, h: m.h })); }
    });
    return () => { off(); alive = false; clearTimeout(timer); clearInterval(clock); document.removeEventListener('visibilitychange', onShow); };
  }, [sim?.id, sim?.live, active]);
  return pos;
}

const SPLIT = [0.33, 0.35, 0.32];
const LAP_MUL = { out: 1.25, in: 1.2, cool: 1.14 };
export { freezeT, timingTower, liveTower, replayPositions } from './timing';
import { freezeT, trailAt, keepTrails } from './timing';

/**
 * Vuelta en curso de un auto en la transmisión (motor en vivo): sectores ya cerrados de ESTA vuelta con su tiempo
 * real, y el sector que está corriendo con lo que lleva (para el delta en vivo). null si no hay datos.
 * { done: [ms|null ×3], cur: 0–2, elapsed, frac (0–1 del sector), proj (tiempo del sector al cerrarlo), kind }
 */
export function liveLap(car, t) {
  if (!car || car.w !== 'track' || car.t0 == null || car.te == null || car.ls == null || !Array.isArray(car.sm)) return null;
  const s = car.s ?? 0, t0 = Number(car.t0), te = Number(car.te), ls = Number(car.ls);
  if (t < ls) return null; // en la transmisión todavía está terminando la vuelta anterior
  // Inicio de cada sector de esta vuelta: los cerrados con sus parciales reales, el actual en t0, y su final en te
  const starts = [ls];
  for (let k = 1; k <= s; k++) starts.push(k === s ? t0 : starts[k - 1] + Number(car.sm[k - 1]));
  starts.push(te);
  let cur = 0;
  while (cur < s + 1 && t >= starts[cur + 1]) cur += 1;
  const done = [0, 1, 2].map((k) => (k < cur ? starts[k + 1] - starts[k] : null));
  if (cur > s) return { done, cur: 3, elapsed: 0, frac: 0, proj: null, kind: car.k }; // pasó lo último que sabe el motor
  const st = starts[cur], en = starts[cur + 1];
  return { done, cur, elapsed: t - st, frac: Math.max(0, Math.min(1, (t - st) / Math.max(1, en - st))), proj: en - st, kind: car.k };
}

/**
 * Del estado en vivo a una posición en el mapa (fracción de vuelta).
 * Con el plan del sector en curso ('ls' inicio de vuelta, 'sm' parciales, 't0'/'te' inicio y fin del sector) el auto
 * avanza a su ritmo real. Si la transmisión ya pasó el último dato del motor, sigue andando con los parciales de la
 * vuelta anterior en vez de quedarse quieto; cuando llega el dato nuevo, se corrige sin saltos grandes.
 */
export function livePlace(car, t, lastSecs, baseMs, pitOutAt = null) {
  const kind = car.k === 'out' ? 'out' : car.k === 'in' ? 'in' : 'fly';
  if (car.tr?.length && (car.w === 'track' || car.w === 'fin')) { // motor paso a paso: el camino exacto, sin estimar
    const x = trailAt(car.tr, t);
    if (!x) return car.k ? null : { progress: ((car.tr[0][0] % 1) + 1) % 1, laps: car.tr[0][0], kind };
    return { progress: ((x.p % 1) + 1) % 1, laps: x.p, kind, ...(x.mark === 1 ? { pit: true } : {}), ...(x.mark === 2 ? { drs: true } : {}) };
  }
  if (car.w !== 'track' || car.t0 == null) return null;
  const mul = LAP_MUL[car.k] ?? 1;
  const est = (k) => Number(car.sm?.[k]) || (lastSecs?.[k] ?? baseMs * SPLIT[k]) * mul;
  const s = car.s ?? 0, t0 = Number(car.t0);
  if (car.te != null && car.ls != null && Array.isArray(car.sm)) {
    const te = Number(car.te);
    // Límites de sector de esta vuelta: los ya hechos con sus parciales reales, el actual con t0/te
    const b = [Number(car.ls)];
    for (let k = 0; k < s; k++) b.push(k === s - 1 ? t0 : b[k] + est(k));
    b.push(te);
    // Los sectores que faltan: parciales de la vuelta anterior, al ritmo que lleva en este sector (salida, entrada, ataque…)
    const pace = Number(car.sm[s]) > 0 ? Math.max(0.7, Math.min(1.6, (te - t0) / Number(car.sm[s]))) : 1;
    for (let k = s + 1; k < 3; k++) b.push(b[k] + est(k) * pace);
    if (t < b[0]) { // todavía en el final de la vuelta anterior (en la transmisión)
      const f = 1 - (b[0] - t) / est(2);
      return { progress: Math.max(2 / 3, (2 + Math.max(0, f)) / 3) % 1, kind };
    }
    // Paradas en boxes (carrera): la vuelta de entrada va normal hasta la entrada de boxes y el resto del tiempo
    // lo pasa en la calle de boxes; la de salida, al revés. Así el auto no "se arrastra" por la pista.
    const normal = (k) => (k >= s ? Number(car.sm?.[k]) : Number(lastSecs?.[k])) || baseMs * SPLIT[k];
    const seg = (k) => {
      const D = normal(k), R = Math.max(1, b[k + 1] - b[k]), dt = t - b[k];
      const pitIn = k === 2 && k === s && car.pin && R > D + 2000;
      const pitOut = k === 0 && pitOutAt != null && Math.abs(pitOutAt - b[0]) < 4000 && R > D + 2000;
      if (pitIn) return dt < 0.85 * D ? { f: dt / D } : { f: 0.85 + 0.15 * (dt - 0.85 * D) / Math.max(1, R - 0.85 * D), pit: true };
      if (pitOut) { const P = R - 0.85 * D; return dt < P ? { f: 0.15 * dt / P, pit: true } : { f: 0.15 + 0.85 * (dt - P) / (0.85 * D) }; }
      return { f: dt / R };
    };
    for (let k = 0; k < 3; k++) {
      if (t < b[k + 1]) { const g = seg(k); return { progress: (k + Math.max(0, Math.min(1, g.f))) / 3, kind, ...(g.pit ? { pit: true } : {}) }; }
    }
    // Pasó el final de la vuelta según el plan: sigue con la vuelta siguiente estimada (como mucho medio sector)
    const over = Math.min(0.5, (t - b[3]) / est(0));
    return { progress: over / 3, kind };
  }
  // Sin plan (estado viejo): estimación por los parciales publicados
  let ss = s, tt = t0;
  if (tt > t) {
    if (ss === 0) return { progress: 0.995, kind };
    ss -= 1; tt = t - est(ss) * 0.99;
  }
  const frac = Math.max(0, Math.min(0.99, (t - tt) / est(ss)));
  return { progress: (ss + frac) / 3, kind };
}

/**
 * Parciales de la vuelta en curso de un auto en una sesión (para la tarjeta de sectores de la clasificación): cuánto
 * lleva de vuelta en el instante t de la transmisión, los sectores ya cerrados (con su tiempo real), el sector en curso
 * y cuándo cerró el último. Sólo vueltas lanzadas; null si no hay plan de la vuelta o todavía no la empezó.
 */
export function liveSplits(car, t, lastSecs, baseMs) {
  if (!car || car.w !== 'track' || car.t0 == null || car.te == null || car.ls == null || !Array.isArray(car.sm)) return null;
  if (car.k === 'out' || car.k === 'in' || car.k === 'cool') return null;
  const s = car.s ?? 0, est = (k) => Number(car.sm?.[k]) || (lastSecs?.[k] ?? baseMs * SPLIT[k]);
  const b = [Number(car.ls)];
  for (let k = 0; k < s; k++) b.push(k === s - 1 ? Number(car.t0) : b[k] + est(k));
  b.push(Number(car.te));
  for (let k = s + 1; k < 3; k++) b.push(b[k] + est(k));
  if (t < b[0]) return null;
  const done = [];
  for (let k = 0; k < 3 && b[k + 1] <= t; k++) done.push(Math.round(b[k + 1] - b[k]));
  if (done.length === 3) return null; // ya cerró la vuelta: la muestra la tabla
  const a = done.length;
  return { lapMs: t - b[0], done, active: a, prog: Math.max(0, Math.min(1, (t - b[a]) / Math.max(1, b[a + 1] - b[a]))), closedAt: a ? b[a] : null };
}
