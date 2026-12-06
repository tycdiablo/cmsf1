// COPIA GENERADA de web/src/sim/live.js — no editar acá (npm run sync:engine).
/**
 * CM'S F1 — motor EN TIEMPO REAL (cmsf1-sim/9).
 *
 * A diferencia de las versiones 1–8, la carrera NO se simula entera antes de largar.
 * El servidor la avanza cada pocos segundos hasta "ahora" y guarda sólo lo que ya pasó.
 *
 * Cómo se mantiene verificable sin sellarla antes (commit–reveal):
 *  - Antes de largar se publica el hash de la semilla + las entradas.
 *  - Cada decisión de un jefe se guarda en un registro con el instante (ms de carrera) en que llegó.
 *    Vale desde el primer sector que empieza DESPUÉS de ese instante: nunca hacia atrás.
 *  - Al terminar se publican la semilla y el registro: /verificar corre `replay` y tiene que dar
 *    exactamente las mismas vueltas.
 *
 * Determinismo:
 *  - El azar de cada cosa sale de un generador propio por (piloto, vuelta, sector, motivo): el
 *    resultado no depende de cuántas veces ni cuándo se llamó a `advance`.
 *  - Los sectores se procesan en orden de tiempo (desempate por id); el estado es JSON puro.
 *  - Sólo + − × ÷, sqrt, round/floor/min/max: exactos en todos los motores de JavaScript.
 *
 * Modelo: cada vuelta tiene 3 sectores. Un sector se calcula cuando el auto lo empieza
 * (con las órdenes vigentes en ese instante) y se publica recién cuando lo termina.
 */
export const ENGINE_VERSION = 'cmsf1-sim/9';

const DRY = ['S', 'M', 'H'];
const SECTOR_SPLIT = [0.33, 0.35, 0.32];
const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

// ───── Copia congelada de las utilidades del motor v8 (no depende de engine.js, que puede cambiar) ─────
export function makeRng(seedHex) {
  const hex = (seedHex + '0'.repeat(32)).slice(0, 32);
  let a = parseInt(hex.slice(0, 8), 16) >>> 0;
  let b = parseInt(hex.slice(8, 16), 16) >>> 0;
  let c = parseInt(hex.slice(16, 24), 16) >>> 0;
  let d = parseInt(hex.slice(24, 32), 16) >>> 0;
  if ((a | b | c | d) === 0) a = 0x9e3779b9;
  const rotl = (x, k) => (x << k) | (x >>> (32 - k));
  const next = () => {
    const r = Math.imul(rotl(Math.imul(b, 5), 7), 9) >>> 0;
    const t = b << 9;
    c ^= a; d ^= b; b ^= c; a ^= d; c ^= t; d = rotl(d, 11);
    return r;
  };
  for (let i = 0; i < 16; i++) next();
  const rng = {
    /** uniforme en [0, 1) */
    u: () => next() / 4294967296,
    /** entero en [lo, hi] */
    int: (lo, hi) => lo + Math.floor(rng.u() * (hi - lo + 1)),
    /** aproximadamente normal(0, 1) — suma de 6 uniformes (Irwin–Hall) */
    n: () => {
      let s = 0;
      for (let i = 0; i < 6; i++) s += rng.u();
      return (s - 3) * 1.4142135623730951;
    },
    chance: (p) => rng.u() < p,
    pick: (arr) => arr[Math.floor(rng.u() * arr.length)],
  };
  return rng;
}

const byId = (a, b) => a.id - b.id;

/** JSON canónico: claves ordenadas, sin espacios. Es lo que se hashea. */
export function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().filter((k) => value[k] !== undefined)
      .map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export function fmtGap(ms) {
  const s = ms / 1000;
  return '+' + s.toFixed(3);
}
export function fmtLap(ms) {
  const m = Math.floor(ms / 60000);
  const s = ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
  return `${m}:${s}`;
}

/**
 * Valoración general del piloto (1–100) → sub-valores (documentado en /verificar):
 *   ritmo = valoración
 *   consistencia = 40 + 0,6 × valoración   (más alta = menos dispersión por vuelta)
 *   error por vuelta = 0,15 % + (100 − valoración) × 0,008 %
 *   ataque y defensa = valoración
 */
export function driverProfile(rating) {
  const r = clamp(rating, 1, 100);
  return { pace: r, consistency: 40 + 0.6 * r, errorRate: 0.0015 + (100 - r) * 0.00008, attack: r, defend: r };
}

/** Peso de cada atributo del auto según el tipo de circuito. */
const KIND_WEIGHTS = {
  velocidad: { power: 0.34, drag: 0.3, downforce: 0.1, grip: 0.1, efficiency: 0.16 },
  mixto: { power: 0.24, drag: 0.14, downforce: 0.26, grip: 0.22, efficiency: 0.14 },
  lento: { power: 0.1, drag: 0.04, downforce: 0.42, grip: 0.36, efficiency: 0.08 },
};

export function carScore(car, kind) {
  const w = KIND_WEIGHTS[kind] ?? KIND_WEIGHTS.mixto;
  return car.power * w.power + (100 - car.drag) * w.drag + car.downforce * w.downforce + car.grip * w.grip + car.efficiency * w.efficiency;
}

/** Neumáticos. offset = ms respecto del medio; life = fracción de la carrera completa antes del "cliff". */
export const TYRES = {
  S: { name: 'blando', offset: -750, deg: 70, life: 0.3 },
  M: { name: 'medio', offset: 0, deg: 42, life: 0.5 },
  H: { name: 'duro', offset: 520, deg: 26, life: 0.72 },
  I: { name: 'intermedio', offset: 0, deg: 30, life: 0.6 },
  W: { name: 'lluvia', offset: 0, deg: 20, life: 0.8 },
};
/** Planes que pueden elegir los jefes de equipo (mismos que evalúa el optimizador). */
export const PLANS = {
  MH: [['M', 0.48], ['H', 1]],
  SH: [['S', 0.34], ['H', 1]],
  HM: [['H', 0.58], ['M', 1]],
  SMS: [['S', 0.3], ['M', 0.66], ['S', 1]],
  MHS: [['M', 0.36], ['H', 0.72], ['S', 1]],
};

async function sha256Hex(text) {
  const data = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Lo que se publica antes de la largada: SHA-256(semilla | entradas canónicas). */
export function commitHash(seedHex, input) {
  return sha256Hex(seedHex + '|' + canonical(input));
}

/** Huella del resultado completo (vueltas + resultados). Sirve para comparar en /verificar. */
export function outputHash(out) {
  const slim = {
    laps: out.laps.map((r) => [r.lap, r.driver_id, r.total_ms, r.status]),
    results: out.results.map((r) => [r.driver_id, r.position, r.status, r.time_ms]),
  };
  return sha256Hex(canonical(slim));
}


// ───────────────────────── Azar por clave ─────────────────────────
// Mezcla la semilla con claves enteras (piloto, vuelta, sector, motivo) con operaciones de 32 bits exactas.
const KEY = { prep: 1, wx: 2, lap: 3, ot: 4, pit: 5, inc: 6, flag: 7, txt: 8, quali: 9, plan: 10 };
function mix32(h, k) {
  h = Math.imul(h ^ (k >>> 0), 0x9e3779b1) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
function rngFor(seedHex, ...keys) {
  const s = (seedHex + '0'.repeat(32)).slice(0, 32);
  const words = [0, 1, 2, 3].map((i) => parseInt(s.slice(i * 8, i * 8 + 8), 16) >>> 0);
  const out = words.map((w, i) => {
    let h = mix32(w, 0x51ed27 + i);
    for (const k of keys) h = mix32(h, k + 0x632be5);
    return h.toString(16).padStart(8, '0');
  });
  return makeRng(out.join(''));
}

function wetPenalty(tyre, w) {
  if (DRY.includes(tyre)) return w <= 0.08 ? 0 : (w - 0.08) * 26000;
  if (tyre === 'I') return w < 0.25 ? 1600 + (0.25 - w) * 9000 : w <= 0.65 ? 0 : (w - 0.65) * 14000;
  return w < 0.6 ? 2600 + (0.6 - w) * 6000 : 0;
}
function bestTyreFor(w) { return w > 0.65 ? 'W' : w > 0.2 ? 'I' : null; }

/** Clima vuelta a vuelta. Sale de la semilla y NUNCA se guarda ni se publica por adelantado. */
function weatherTimeline(seed, base, laps) {
  const rng = rngFor(seed, KEY.wx);
  const out = [];
  const rains = rng.chance((base.rain_prob ?? 0) / 100);
  const rainStart = rains ? rng.int(1, Math.max(1, laps - 3)) : -1;
  const rainLen = rains ? rng.int(3, Math.max(4, Math.round(laps * 0.6))) : 0;
  const rainPeak = rains ? 0.35 + rng.u() * 0.6 : 0;
  let air = base.air_c, track = base.track_c, wind = base.wind_kmh, dir = base.wind_dir, hum = base.humidity, wet = 0;
  for (let lap = 1; lap <= laps + 2; lap++) {
    const raining = rains && lap >= rainStart && lap < rainStart + rainLen;
    const intensity = raining ? rainPeak * (0.6 + 0.4 * rng.u()) : 0;
    wet = raining ? clamp(wet + intensity * 0.32, 0, 1) : clamp(wet - 0.06 - (track - 15) * 0.002, 0, 1);
    air = air + rng.n() * 0.15 - (raining ? 0.25 : 0);
    track = track + (air + 9 - track) * 0.15 + rng.n() * 0.2 - (raining ? 1.2 : 0);
    wind = clamp(wind + rng.n() * 1.2, 0, 60);
    dir = (dir + Math.round(rng.n() * 6) + 360) % 360;
    hum = clamp(hum + (raining ? 2.5 : -0.4) + rng.n() * 0.6, 15, 100);
    out.push({ lap, air_c: Math.round(air * 10) / 10, track_c: Math.round(track * 10) / 10, wind_kmh: Math.round(wind), wind_dir: dir,
      humidity: Math.round(hum), rain: Math.round(intensity * 100), wet: Math.round(wet * 100) / 100 });
  }
  return out;
}

const pick = (rng, arr) => arr[Math.floor(rng.u() * arr.length)];
const corner = (rng, circuit) => (circuit.corners?.length ? pick(rng, circuit.corners) : `la curva ${rng.int(1, Math.max(4, circuit.turns ?? 14))}`);

// ───────────────────────── Preparación (constante en toda la carrera) ─────────────────────────

function context(input, seed) {
  const circuit = input.circuit;
  const L = Math.max(3, circuit.laps);
  const base = circuit.base_lap_ms;
  const k = { car: base * 0.00032, driver: base * 0.00026, sigma: base * 0.0048 };
  const rng = rngFor(seed, KEY.prep);
  const teamName = Object.fromEntries((input.teams ?? []).map((t) => [t.id, t.name]));
  const carOf = Object.fromEntries((input.cars ?? []).map((c) => [c.team_id, c]));
  const setup = {};
  for (const t of [...new Set(input.drivers.map((d) => d.team_id))].sort((a, b) => a - b)) setup[t] = rng.n() * base * 0.0016;
  const cars = {};
  for (const d of [...input.drivers].sort((a, b) => a.id - b.id)) {
    const car = carOf[d.team_id] ?? { power: 50, drag: 50, downforce: 50, grip: 50, efficiency: 50, tyre_wear: 50, reliability: 50, pit_crew: 50 };
    const form = rng.n() * base * 0.0026;
    cars[d.id] = {
      id: d.id, name: d.name, team_id: d.team_id, team: teamName[d.team_id] ?? '', profile: driverProfile(d.rating), car,
      carDelta: (carScore(car, circuit.kind) - 50) * k.car + setup[d.team_id] + form, wearF: 1.3 - (car.tyre_wear / 100) * 0.6,
    };
  }
  return { circuit, L, base, k, cars, sprint: !!input.race?.sprint, degScale: (circuit.real_laps || L) / L,
    weather: weatherTimeline(seed, input.weather ?? { air_c: 22, track_c: 32, wind_kmh: 5, wind_dir: 0, humidity: 50, rain_prob: 0 }, L), teamName };
}

function autoPlan(seed, c, ctx, input) {
  const L = ctx.L;
  if (ctx.sprint) return [{ tyre: 'M', until: L }];
  const custom = (input.custom_strategies ?? []).find((x) => x.driver_id === c.id);
  if (custom?.stops?.length) {
    const stints = []; let tyre = custom.start, prev = 0;
    for (const s of custom.stops) { const until = Math.min(L - 1, Math.max(prev + 1, Math.round(L * s.pct))); stints.push({ tyre, until }); tyre = s.tyre; prev = until; }
    stints.push({ tyre, until: L });
    return stints;
  }
  const chosen = (input.strategies ?? []).find((x) => x.driver_id === c.id)?.plan;
  if (chosen && PLANS[chosen]) return PLANS[chosen].map(([tyre, until]) => ({ tyre, until: Math.round(L * until) }));
  const rng = rngFor(seed, KEY.plan, c.id);
  const cost = (plan) => {
    let total = 0, from = 0;
    plan.forEach(([t, until], i) => {
      const to = Math.round(L * until), life = TYRES[t].life * L;
      for (let a = 0; a < to - from; a++) total += TYRES[t].offset + TYRES[t].deg * ctx.degScale * c.wearF * a + (a > life ? (a - life) * 300 : 0);
      if (i > 0) total += ctx.circuit.pit_loss_ms;
      from = to;
    });
    return total;
  };
  const best = Object.values(PLANS).map((p) => ({ p, c: cost(p) + rng.n() * 1500 })).sort((a, b) => a.c - b.c)[0].p;
  return best.map(([tyre, until]) => ({ tyre, until: Math.round(L * until) }));
}

// ───────────────────────── Estado inicial ─────────────────────────

export function initState(input, seed) {
  const ctx = context(input, seed);
  const ids = Object.keys(ctx.cars).map(Number).sort((a, b) => a - b);
  // Grilla: la de la clasificación si la hubo; si no, una vuelta lanzada por piloto (se conoce antes de largar)
  let grid = (input.grid ?? []).filter((id) => ctx.cars[id]);
  if (grid.length < ids.length) {
    const rest = ids.filter((id) => !grid.includes(id)).map((id) => {
      const c = ctx.cars[id], r = rngFor(seed, KEY.quali, id);
      return { id, t: ctx.base - c.carDelta - (c.profile.pace - 70) * ctx.k.driver + r.n() * ctx.k.sigma * (1.5 - c.profile.consistency / 100) };
    }).sort((a, b) => a.t - b.t || a.id - b.id).map((x) => x.id);
    grid = [...grid, ...rest];
  }
  for (const pen of input.grid_penalties ?? []) {
    for (const id of ids.filter((x) => ctx.cars[x].team_id === pen.team_id)) {
      const i = grid.indexOf(id); if (i < 0) continue;
      grid = [...grid.slice(0, i), ...grid.slice(i + 1)]; grid.splice(Math.min(grid.length, i + pen.places), 0, id);
    }
  }
  const cars = {};
  grid.forEach((id, i) => {
    const c = ctx.cars[id];
    const plan = autoPlan(seed, c, ctx, input);
    const tyre = bestTyreFor(ctx.weather[0].wet) ?? plan[0].tyre;
    cars[id] = { id, grid: i + 1, laps: 0, sec: 0, tStart: i * 260, tEnd: null, lapStart: i * 260, secMs: [0, 0, 0],
      tyre, age: 0, used: [tyre], pits: 0, plan, stint: 0, pitThisLap: null, out: false, outLap: null, reason: null,
      penMs: 0, warnings: 0, damage: 0, best: null, stuck: 0, rainCall: 0, done: false, finalT: null, pace: 'normal' };
  });
  return { v: 9, L: ctx.L, t: 0, seq: 0, grid, cars, flag: { kind: 'verde', untilLap: 0, since: 0 }, red: false,
    fastest: { ms: null, id: null, lap: 0 }, secLast: [null, null, null], cross: {}, leaderLap: 0, finishT: null,
    wxLap: 0, done: false, results: null };
}

// ───────────────────────── Decisiones de los jefes ─────────────────────────
// Registro: [{ id, t, driver_id, kind, value }] ordenado por (t, id). Vale desde el sector que empieza en t o después.
function activeDecisions(decisions, id, t) {
  const mine = (decisions ?? []).filter((d) => d.driver_id === id && d.t <= t);
  let box = null, pace = null, plan = null, boxT = -1;
  for (const d of mine) {
    if (d.kind === 'auto') { box = null; pace = null; plan = null; continue; }
    if (d.kind === 'box') { box = d.value ?? {}; boxT = d.t; }
    if (d.kind === 'cancel_box') { box = null; }
    if (d.kind === 'pace') pace = d.value;
    if (d.kind === 'plan') plan = d.value;
  }
  return { box, boxT, pace, plan };
}

// ───────────────────────── Avance ─────────────────────────

/**
 * Avanza la carrera hasta `horizon` (ms desde la largada). Devuelve lo nuevo (vueltas, eventos, clima)
 * y deja `state` listo para seguir. Todo lo devuelto ocurrió en t <= horizon.
 */
export function advance(state, input, seed, decisions, horizon) {
  const ctx = context(input, seed);
  const out = { laps: [], events: [], weather: [] };
  if (state.done) return out;
  const S = state;
  const ev = (t, lap, kind, text, extra = {}) => { out.events.push({ seq: S.seq++, t: Math.max(0, Math.round(t)), lap, kind, text, ...extra }); };
  if (S.seq === 0 && horizon >= 0) {
    ev(0, 1, 'start', `¡Luces apagadas y arranca el ${input.race.name}! ${ctx.cars[S.grid[0]].name} larga desde la pole.`);
    for (const pen of input.grid_penalties ?? []) ev(0, 1, 'penalty', `🟨 ${ctx.teamName[pen.team_id] ?? 'Un equipo'} larga con ${pen.places} lugares de penalización.`);
  }
  const running = () => Object.values(S.cars).filter((c) => !c.out && !c.done);
  const L = ctx.L;

  for (let guard = 0; guard < 200000; guard++) {
    // Próximo suceso: el fin de un sector ya calculado o el comienzo de uno por calcular
    let next = null;
    for (const c of running()) {
      const isEnd = c.tEnd !== null;
      const t = isEnd ? c.tEnd : c.tStart;
      if (!next || t < next.t || (t === next.t && (isEnd && !next.isEnd || (isEnd === next.isEnd && c.id < next.c.id)))) next = { c, t, isEnd };
    }
    if (!next || next.t > horizon) break;
    const st = next.c, cc = ctx.cars[st.id];
    if (!next.isEnd) startSector(st, cc); else endSector(st, cc);
    if (!running().length) { finish(); break; }
  }
  S.t = Math.max(S.t, Math.min(horizon, S.done ? S.finishT ?? horizon : horizon));
  return out;

  // ── Al empezar un sector: se calcula su tiempo con las órdenes vigentes
  function startSector(st, cc) {
    const lap = st.laps + 1, s = st.sec, t0 = st.tStart;
    const w = ctx.weather[Math.min(lap, ctx.weather.length) - 1];
    const dec = activeDecisions(decisions, st.id, t0);
    const flag = S.flag.kind;
    // Clima de la vuelta: se publica cuando el líder la empieza
    if (s === 0 && lap > S.wxLap && S.grid.length) {
      S.wxLap = lap;
      // Pronóstico estimado EN ESTE MOMENTO con lo que se ve ahora (no sale del clima futuro de la semilla)
      const est = w.rain > 0 ? 100 : clamp(Math.round((input.weather?.rain_prob ?? 0) * 0.7 + Math.max(0, w.humidity - 60) * 0.8 + w.wet * 40), 0, 100);
      out.weather.push({ ...w, rain_prob: est, flag, t: Math.round(t0) });
      const prev = ctx.weather[lap - 2];
      if (w.rain > 0 && (!prev || prev.rain === 0)) ev(t0, lap, 'weather', `🌧️ Empieza a llover. Pista ${w.wet > 0.5 ? 'muy mojada' : 'húmeda'}.`);
      else if (prev && prev.wet > 0.2 && w.wet <= 0.2) ev(t0, lap, 'weather', '☀️ La pista se está secando: llega el momento de los neumáticos de seco.');
    }
    if (dec.plan && Array.isArray(dec.plan.stints) && dec.plan.stints.length) st.plan = dec.plan.stints.map((x) => ({ tyre: x.tyre, until: Math.min(L, Math.max(1, Math.round(x.until))) }));
    st.pace = dec.pace ?? 'normal';
    const rng = rngFor(seed, KEY.lap, st.id, lap, s);
    const p = cc.profile;
    const fuel = (1 - (lap - 1) / L) * (2600 - cc.car.efficiency * 6);
    const life = TYRES[st.tyre].life * L;
    const paceDeg = st.pace === 'push' ? 1.4 : st.pace === 'conserve' ? 0.65 : 1;
    const degMs = TYRES[st.tyre].deg * ctx.degScale * cc.wearF * paceDeg * st.age * (1 + (w.track_c - 30) * 0.012);
    const cliff = st.age > life ? (st.age - life) * 380 * cc.wearF : 0;
    let lapMs = ctx.base - cc.carDelta - (p.pace - 70) * ctx.k.driver + fuel + TYRES[st.tyre].offset + degMs + cliff
      + wetPenalty(st.tyre, w.wet) + w.wet * 6500 + st.damage + (st.pace === 'push' ? -260 : st.pace === 'conserve' ? 320 : 0);
    let t = lapMs * SECTOR_SPLIT[s] + rng.n() * ctx.k.sigma * (1.5 - p.consistency / 100) * (lap === 1 ? 2.6 : 1) * 0.58;
    if (lap === 1 && s === 0) t += 2200 + (st.grid - 1) * 55;
    st.note = null; st.pend = [];
    if (flag === 'verde') {
      const errMul = st.pace === 'push' ? 1.4 : 1;
      if (rng.chance(p.errorRate * errMul * (1 + 3 * w.wet) * (lap === 1 ? 2.5 : 1) / 3)) {
        const r = rng.u();
        if (r < 0.62) { t += 900 + rng.u() * 2600; st.note = 'error'; }
        else if (r < 0.9) { t += 5500 + rng.u() * 7000; st.note = 'spin'; }
        else st.note = 'crash';
      } else if (rng.chance((0.006 + w.wet * 0.01) / 3)) st.note = 'limits';
    }
    if (!st.note && rng.chance((0.018 + (100 - cc.car.reliability) * 0.0006) / L / 3)) st.note = 'failure';
    if (flag === 'SC' || flag === 'VSC') t = Math.max(t, ctx.base * (flag === 'SC' ? 1.38 : 1.3) * SECTOR_SPLIT[s]);

    // Boxes: se decide al empezar el último sector (vuelta de entrada)
    if (s === 2 && !st.note?.match(/crash|failure/) && lap < L) {
      let want = null;
      const need = bestTyreFor(w.wet);
      if (dec.box && dec.boxT !== st.usedBoxT) want = dec.box.tyre ?? need ?? nextDry(st);
      else if (need && st.tyre !== need && (DRY.includes(st.tyre) || (need === 'W' && st.tyre === 'I'))) {
        st.rainCall += 1;
        if (st.rainCall >= 2 || rngFor(seed, KEY.pit, st.id, lap).chance(0.35 + cc.car.pit_crew / 200)) want = need;
      } else if (!need && !DRY.includes(st.tyre)) want = w.wet < 0.08 ? (lap > L * 0.6 ? 'S' : 'M') : null;
      else if (!need && !ctx.sprint) {
        const nextStint = st.plan[st.stint + 1];
        if (nextStint) {
          const target = st.plan[st.stint].until;
          const cheap = S.flag.kind !== 'verde' && lap >= target - 4;
          const undercut = st.stuck >= 3 && lap >= target - 2 && lap >= 3 && rngFor(seed, KEY.pit, st.id, lap, 1).chance(0.4);
          if (lap >= target || cheap || undercut || st.age > life + 2) want = nextStint.tyre;
        }
        if (!want && lap === L - 2 && st.used.length === 1 && DRY.includes(st.tyre) && w.wet < 0.08) want = DRY.find((x) => x !== st.tyre && x !== 'H') ?? 'M';
      }
      if (want && TYRES[want]) {
        const crew = cc.car.pit_crew, prng = rngFor(seed, KEY.pit, st.id, lap, 2);
        let stop = 2200 + (100 - crew) * 14 + Math.abs(prng.n()) * 300, slow = false;
        if (prng.chance(0.035 * (1.5 - crew / 100))) { stop += 2500 + prng.u() * 6000; slow = true; }
        const loss = (S.flag.kind === 'SC' ? 0.45 : S.flag.kind === 'VSC' ? 0.65 : 1) * ctx.circuit.pit_loss_ms;
        t += loss * 0.5 + stop;
        const manual = !!dec.box && dec.boxT !== st.usedBoxT;
        st.pitThisLap = { to: want, stop: Math.round(stop), slow, manual, rest: Math.round(loss * 0.5), boxT: manual ? dec.boxT : null };
      }
    }
    if (s === 0 && st.outLapRest) { t += st.outLapRest; st.outLapRest = 0; }

    // Tráfico: el auto que empezó este mismo sector justo antes es el de adelante
    const ahead = S.secLast[s];
    let end = t0 + t;
    const crash = st.note === 'crash', fail = st.note === 'failure';
    if (crash) end = t0 + t * 0.55;
    else if (fail) end = t0 + t * 0.4;
    else if (ahead && ahead.id !== st.id && ahead.tEnd !== null && !S.cars[ahead.id].out
      // Con SC o VSC sólo cuenta el auto de adelante en la misma vuelta (o que nos saca vuelta): el líder sigue al Safety Car
      && (S.flag.kind === 'verde' || S.cars[ahead.id].laps >= st.laps)) {
      const aEnd = ahead.tEnd, aSt = S.cars[ahead.id];
      if (S.flag.kind === 'SC') end = Math.max(aEnd + 100, t0 + ctx.base * 1.38 * SECTOR_SPLIT[s] * 0.75); // fila detrás del SC: se juntan hasta quedar a 0,1 s
      else if (S.flag.kind === 'VSC') end = Math.max(end, aEnd + 150);
      else if (end < aEnd + 220) {
        const lapped = aSt.laps < st.laps;
        const orng = rngFor(seed, KEY.ot, st.id, lap, s);
        let pOt = lapped ? 0.95 : 0.16 + clamp((aEnd - end) / 1000, 0, 3) * 0.22 + (ctx.circuit.overtaking - 50) / 200
          + (p.attack - ctx.cars[ahead.id].profile.defend) / 250 + (s === 0 && lap > 2 && w.wet < 0.2 ? 0.12 : 0);
        if (aSt.pitThisLap && s === 2) pOt = 0.97;
        if (st.pitThisLap && s === 2) pOt = 0.03;
        if (!lapped && orng.chance(0.004 * (1 + w.wet * 2) + (lap === 1 ? 0.007 : 0))) {
          st.pend.push(['collision', `⚠️ Toque entre ${cc.name} y ${ctx.cars[ahead.id].name} en ${corner(orng, ctx.circuit)}.`, [st.id, ahead.id]]);
          st.damage += 150 + Math.round(orng.u() * 300);
          end = aEnd + 1500 + orng.u() * 2000;
          if (orng.chance(0.6)) { const pen = orng.chance(0.75) ? 5000 : 10000; st.penPend = pen; st.pend.push(['penalty', `🟨 Penalización de ${pen / 1000} segundos para ${cc.name} por provocar una colisión.`, [st.id]]); }
        } else if (orng.chance(clamp(pOt, 0.03, 0.97))) {
          if (!lapped && !aSt.pitThisLap) st.pend.push(['overtake', `${cc.name} adelanta a ${ctx.cars[ahead.id].name} en ${corner(orng, ctx.circuit)}.`, [st.id, ahead.id]]);
          end = Math.min(end, aEnd - (lapped ? 50 : 150)); st.stuck = 0;
        } else { end = aEnd + 300 + orng.u() * 700; st.stuck += 1; }
      }
    }
    st.tEnd = Math.round(Math.max(end, t0 + 1000));
    S.secLast[s] = { id: st.id, tEnd: st.tEnd };
  }

  function nextDry(st) {
    const n = st.plan[st.stint + 1]?.tyre;
    return n && DRY.includes(n) ? n : DRY.find((x) => x !== st.tyre) ?? 'M';
  }

  // ── Al terminar un sector: se publica lo que pasó
  function endSector(st, cc) {
    const lap = st.laps + 1, s = st.sec, t1 = st.tEnd;
    const ir = rngFor(seed, KEY.inc, st.id, lap, s);
    st.secMs[s] = t1 - st.tStart;
    for (const [kind, text, drivers] of st.pend ?? []) ev(t1, lap, kind, text, { drivers });
    st.pend = [];
    if (st.penPend) { st.penMs += st.penPend; st.penPend = 0; }
    if (st.note === 'crash' || st.note === 'failure') {
      st.out = true; st.outLap = lap;
      if (st.note === 'crash') { st.reason = 'accidente'; ev(t1, lap, 'crash', `💥 ¡Accidente de ${cc.name} en ${corner(ir, ctx.circuit)}! Abandona.`, { drivers: [st.id] }); }
      else { st.reason = pick(ir, ['motor', 'caja de cambios', 'hidráulica', 'frenos', 'suspensión', 'MGU-K']); ev(t1, lap, 'dnf', `🔧 ${cc.name} abandona por falla de ${st.reason}.`, { drivers: [st.id] }); }
      out.laps.push({ lap, driver_id: st.id, lap_ms: null, total_ms: Math.round(t1), tyre: st.tyre, tyre_age: st.age, pits: st.pits, status: 'dnf', pen_ms: st.penMs, pos: null, gap_ms: null, int_ms: null });
      neutralize(st, cc, t1, lap, st.note === 'crash' ? 'crash' : 'stopped');
      st.tEnd = null;
      return;
    }
    if (st.note === 'spin') ev(t1 - st.secMs[s] / 2, lap, 'spin', `🌀 Trompo de ${cc.name} en ${corner(ir, ctx.circuit)}. Sigue en carrera.`, { drivers: [st.id] });
    else if (st.note === 'error') ev(t1 - st.secMs[s] / 2, lap, 'error', `${cc.name} se pasa de largo en ${corner(ir, ctx.circuit)} y pierde tiempo.`, { drivers: [st.id] });
    else if (st.note === 'limits') {
      st.warnings += 1;
      if (st.warnings === 3) ev(t1, lap, 'limits', `🏳️ Bandera blanca y negra para ${cc.name} por límites de pista.`, { drivers: [st.id] });
      if (st.warnings === 5) { st.penMs += 5000; ev(t1, lap, 'penalty', `🟨 +5 segundos para ${cc.name} por exceder los límites de pista.`, { drivers: [st.id] }); }
    }
    if (s < 2) { st.sec = s + 1; st.tStart = t1; st.tEnd = null; return; }

    // Fin de vuelta
    const lapMs = t1 - st.lapStart;
    st.laps = lap; st.sec = 0; st.tStart = t1; st.tEnd = null; st.lapStart = t1; st.age += 1;
    const pit = st.pitThisLap;
    if (pit) {
      const from = st.tyre;
      st.tyre = pit.to; st.age = 0; if (!st.used.includes(pit.to)) st.used.push(pit.to); st.pits += 1; st.rainCall = 0; st.stuck = 0;
      if (st.plan[st.stint + 1]?.tyre === pit.to || DRY.includes(pit.to)) st.stint = Math.min(st.stint + 1, st.plan.length - 1);
      st.outLapRest = pit.rest;
      ev(t1, lap, 'pit', `🛞 ${cc.name} entra a boxes: ${TYRES[from].name} → ${TYRES[pit.to].name} (${(pit.stop / 1000).toFixed(1)} s)${pit.slow ? '. Parada lenta, pierde tiempo' : ''}${pit.manual ? '. Decisión del jefe de equipo' : ''}.`, { drivers: [st.id] });
      st.pitThisLap = null;
      if (pit.manual) st.usedBoxT = pit.boxT;
    }
    const valid = S.flag.kind === 'verde' && !pit && lap > 1;
    if (valid && (st.best === null || lapMs < st.best)) st.best = lapMs;
    if (valid && (S.fastest.ms === null || lapMs < S.fastest.ms)) {
      const had = S.fastest.id !== null;
      S.fastest = { ms: lapMs, id: st.id, lap };
      if (had && lap > Math.min(5, L / 3)) ev(t1, lap, 'fastest', `⏱️ Vuelta rápida para ${cc.name}: ${fmtLap(lapMs)}.`, { drivers: [st.id] });
    }
    // Posición al cruzar la meta
    const cr = (S.cross[lap] ??= { first: t1, last: null, n: 0 });
    const pos = cr.n + 1;
    const row = { lap, driver_id: st.id, lap_ms: lapMs, total_ms: t1, tyre: st.tyre, tyre_age: st.age, pits: st.pits,
      status: 'run', pen_ms: st.penMs, pos, gap_ms: t1 - cr.first, int_ms: cr.last === null ? 0 : t1 - cr.last };
    cr.n += 1; cr.last = t1;
    if (lap === 1 && st.grid - pos >= 3) ev(t1, 1, 'start', `🚀 Gran largada de ${cc.name}: de P${st.grid} a P${pos}.`, { drivers: [st.id] });
    if (pos === 1) S.leaderLap = lap;
    // Bandera a cuadros: el líder completa la distancia; los demás terminan la vuelta en curso
    if (S.finishT === null && lap >= L) S.finishT = t1;
    if (S.finishT !== null) { st.done = true; st.finalT = t1; row.status = 'fin'; }
    out.laps.push(row);
    // Fin de neutralización
    if (S.flag.kind !== 'verde' && pos === 1 && lap >= S.flag.untilLap) {
      ev(t1, lap, 'green', S.flag.kind === 'SC' ? '🟢 El Safety Car entra esta vuelta. ¡Relargada!' : '🟢 Termina el VSC. Bandera verde.');
      S.flag = { kind: 'verde', untilLap: 0, since: t1 };
    }
  }

  // ── Todo abandono neutraliza: auto detenido → VSC o SC; accidente → SC, VSC o bandera roja
  function neutralize(st, cc, t, lap, kind) {
    const r = rngFor(seed, KEY.flag, st.id, lap).u();
    const lead = Math.max(S.leaderLap, lap);
    if (lap >= L) { ev(t, lap, 'vsc', `🟡 Bandera amarilla en el sector del abandono de ${cc.name}.`); return; }
    if (kind === 'crash' && r < 0.08 && !S.red) {
      S.red = true;
      ev(t, lap, 'red', '🟥 ¡Bandera roja! La carrera se detiene para reparar las barreras. Se relarga detrás del Safety Car.');
      S.flag = { kind: 'SC', untilLap: lead + 2, since: t };
    } else if ((kind === 'crash' && r < 0.82) || (kind === 'stopped' && r < 0.3)) {
      if (S.flag.kind !== 'SC') ev(t, lap, 'sc', `🟡 Safety Car en pista por ${kind === 'crash' ? 'el accidente' : 'el auto detenido'} de ${cc.name}.`);
      S.flag = { kind: 'SC', untilLap: Math.max(S.flag.kind === 'SC' ? S.flag.untilLap : 0, lead + 2 + (r < 0.4 ? 1 : 0)), since: t };
    } else if (S.flag.kind !== 'SC') {
      ev(t, lap, 'vsc', `🟡 Virtual Safety Car: hay un auto detenido (${cc.name}).`);
      S.flag = { kind: 'VSC', untilLap: Math.max(S.flag.untilLap, lead + 1), since: t };
    }
  }

  // ── Resultado oficial
  function finish() {
    S.done = true;
    const all = Object.values(S.cars);
    const classified = all.filter((c) => !c.out).map((c) => ({ c, laps: c.laps, time: (c.finalT ?? c.lapStart) + c.penMs }))
      .sort((a, b) => b.laps - a.laps || a.time - b.time || a.c.id - b.c.id);
    const retired = all.filter((c) => c.out).sort((a, b) => b.outLap - a.outLap || a.id - b.id);
    const lead = classified[0];
    S.results = [
      ...classified.map(({ c, laps, time }, i) => {
        const down = lead.laps - laps;
        return { driver_id: c.id, team_id: ctx.cars[c.id].team_id, position: i + 1, status: 'fin', grid: c.grid, laps, time_ms: time, pen_ms: c.penMs, pits: c.pits, best_ms: c.best,
          time_text: i === 0 ? fmtLap(time).replace(/^(\d+):/, (m, x) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}:`) : down > 0 ? `+${down} ${down === 1 ? 'vuelta' : 'vueltas'}` : fmtGap(time - lead.time),
          fastest_lap: c.id === S.fastest.id };
      }),
      ...retired.map((c) => ({ driver_id: c.id, team_id: ctx.cars[c.id].team_id, position: null, status: 'dnf', grid: c.grid, laps: c.outLap - 1,
        time_ms: null, pen_ms: c.penMs, pits: c.pits, best_ms: c.best, time_text: `Abandono (${c.reason})`, fastest_lap: false })),
    ];
    const tEnd = Math.max(...all.map((c) => c.finalT ?? c.tStart ?? 0));
    S.finishT = S.finishT ?? tEnd;
    if (lead) {
      const w = lead.c, second = classified[1]?.c, third = classified[2]?.c;
      ev(tEnd, lead.laps, 'finish', `🏁 ¡${ctx.cars[w.id].name} gana el ${input.race.name}!${second ? ` Completan el podio ${ctx.cars[second.id].name}${third ? ` y ${ctx.cars[third.id].name}` : ''}.` : ''}`, { drivers: [w.id] });
      if (S.fastest.id) ev(tEnd, lead.laps, 'fastest', `⏱️ La vuelta rápida de la carrera fue de ${ctx.cars[S.fastest.id].name}: ${fmtLap(S.fastest.ms)}.`, { drivers: [S.fastest.id] });
    }
    S.t = tEnd;
  }
}

/** Carrera completa desde la semilla y el registro de decisiones: es lo que corre /verificar. */
export function replay(input, seed, decisions) {
  const state = initState(input, seed);
  const res = advance(state, input, seed, decisions, Number.MAX_SAFE_INTEGER);
  return toOutput(state, res);
}

/** Forma común del resultado (la misma que usan /verificar y el hash de salida). */
export function toOutput(state, all) {
  const laps = [...all.laps].sort((a, b) => a.lap - b.lap || a.total_ms - b.total_ms || a.driver_id - b.driver_id);
  return { engine: ENGINE_VERSION, laps, events: all.events, weather: all.weather, results: state.results ?? [],
    fastest: state.fastest?.id ? { driver_id: state.fastest.id, lap: state.fastest.lap, ms: state.fastest.ms } : null, laps_total: state.L };
}
