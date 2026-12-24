// COPIA GENERADA de web/src/sim/engine.js — no editar acá (npm run sync:engine).
/**
 * CM'S F1 — motor de simulación de carreras.
 *
 * Determinista: con la misma semilla y las mismas entradas da exactamente la
 * misma carrera, en el servidor (Deno) y en cualquier navegador. Para eso:
 *  - El azar sale de un PRNG con semilla (xoshiro128**), nunca de Math.random.
 *  - Sólo se usan + − × ÷, Math.sqrt, Math.round/floor/min/max/abs: operaciones
 *    que IEEE-754 define exactas en todos los motores de JavaScript. Nada de
 *    Math.exp, Math.sin o Math.pow, que pueden variar en el último bit.
 *  - Los tiempos se guardan en milisegundos enteros.
 *  - Todos los ordenamientos desempatan por id, así no dependen del motor.
 *
 * Este archivo se copia tal cual a la Edge Function (supabase/functions/simulate-race).
 */

export const ENGINE_VERSION = 'cmsf1-sim/8';

// ───────────────────────── Azar con semilla ─────────────────────────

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

// ───────────────────────── Utilidades ─────────────────────────

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);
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

// ───────────────────────── Modelo ─────────────────────────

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
/** Vida útil por compuesto de ESTE circuito (fracción de la carrera): la cargan los admins en
 * Panel → Circuitos (circuits.tyre_life); si falta un compuesto, manda el valor por defecto de arriba. */
const tyreLifeOf = (circuit, t) => { const v = Number(circuit?.tyre_life?.[t]); return Number.isFinite(v) && v > 0 ? v : TYRES[t].life; };
const DRY = ['S', 'M', 'H'];

/** Penalización (ms) de un compuesto según la humedad de la pista (0 = seca, 1 = muy mojada). */
function wetPenalty(tyre, w) {
  if (DRY.includes(tyre)) return w <= 0.08 ? 0 : (w - 0.08) * 26000;
  if (tyre === 'I') return w < 0.25 ? 1600 + (0.25 - w) * 9000 : w <= 0.65 ? 0 : (w - 0.65) * 14000;
  return w < 0.6 ? 2600 + (0.6 - w) * 6000 : 0; // lluvia
}
function bestTyreFor(w) {
  if (w > 0.65) return 'W';
  if (w > 0.2) return 'I';
  return null;
}

// ───────────────────────── Clima ─────────────────────────

function weatherTimeline(rng, base, laps) {
  const out = [];
  // ¿Llueve? La probabilidad base se reparte en a lo sumo un episodio.
  const rains = rng.chance(base.rain_prob / 100);
  const rainStart = rains ? rng.int(1, Math.max(1, laps - 3)) : -1;
  const rainLen = rains ? rng.int(3, Math.max(4, Math.round(laps * 0.6))) : 0;
  const rainPeak = rains ? 0.35 + rng.u() * 0.6 : 0;
  let air = base.air_c, track = base.track_c, wind = base.wind_kmh, dir = base.wind_dir, hum = base.humidity;
  let wet = base.start_wet ?? 0;
  for (let lap = 1; lap <= laps; lap++) {
    const raining = rains && lap >= rainStart && lap < rainStart + rainLen;
    const intensity = raining ? rainPeak * (0.6 + 0.4 * rng.u()) : 0;
    if (raining) wet = clamp(wet + intensity * 0.32, 0, 1);
    else wet = clamp(wet - 0.06 - (track - 15) * 0.002, 0, 1);
    air = air + rng.n() * 0.15 - (raining ? 0.25 : 0);
    track = track + (air + 9 - track) * 0.15 + rng.n() * 0.2 - (raining ? 1.2 : 0);
    wind = clamp(wind + rng.n() * 1.2, 0, 60);
    dir = (dir + Math.round(rng.n() * 6) + 360) % 360;
    hum = clamp(hum + (raining ? 2.5 : -0.4) + rng.n() * 0.6, 15, 100);
    const rainProb = raining ? 100 : clamp(Math.round(base.rain_prob + (rains && lap < rainStart ? (lap / rainStart) * 50 : 0)), 0, 100);
    out.push({
      lap, air_c: Math.round(air * 10) / 10, track_c: Math.round(track * 10) / 10,
      wind_kmh: Math.round(wind), wind_dir: dir, humidity: Math.round(hum),
      rain: Math.round(intensity * 100), rain_prob: rainProb, wet: Math.round(wet * 100) / 100,
    });
  }
  return out;
}

// ───────────────────────── Textos ─────────────────────────

const RADIO_PIT = [
  (t) => `Box, box. Vamos a ${t}.`,
  (t) => `Box esta vuelta, box esta vuelta. Ponemos ${t}.`,
  (t) => `Entrá. ${t[0].toUpperCase() + t.slice(1)}, confirmado.`,
];
const RADIO_FAST = ['¡Vuelta rápida! Seguí así.', 'Morado en los tres sectores, buenísimo.', 'Esa vuelta fue muy buena, mantené el ritmo.'];
const RADIO_FAIL = ['Perdemos potencia, perdemos potencia. Pará el auto.', 'Tenemos un problema, frená en un lugar seguro.', 'Se rompió algo atrás, ¡no tengo tracción!'];
const RADIO_RAIN = ['Está empezando a llover en el sector 2.', 'Llueve fuerte en la curva 1, cuidado.', 'Hay gotas en el visor, ¿qué hacemos?'];
const RADIO_WIN = ['¡GANAMOS! ¡Qué carrera, equipo!', '¡Vamos, vamos! ¡Primera victoria del finde!', '¡Lo hicimos! Gracias a todos en el box.'];

function corner(rng, circuit) {
  const named = circuit.corners ?? [];
  if (named.length) return rng.pick(named);
  return `la curva ${rng.int(1, Math.max(4, circuit.turns ?? 14))}`;
}

// ───────────────────────── Clasificación ─────────────────────────

function qualify(rng, ctx, cars) {
  const { circuit, weather0 } = ctx;
  const w = weather0.wet;
  const tyre = bestTyreFor(w) ?? 'S';
  const lapFor = (c, segment) => {
    const p = c.profile;
    const base = circuit.base_lap_ms - c.carDelta - (p.pace - 70) * ctx.k.driver - 1200 /* poco combustible */;
    const noise = rng.n() * ctx.k.sigma * (1.5 - p.consistency / 100) * 0.7;
    let t = base + TYRES[tyre].offset + wetPenalty(tyre, w) + noise - segment * 120;
    let deleted = false;
    if (rng.chance(p.errorRate * 6 * (1 + 2 * w))) { t += 900 + rng.u() * 2500; if (rng.chance(0.4)) deleted = true; }
    return { t: Math.round(t), deleted };
  };
  const n = cars.length;
  const cut2 = n > 15 ? n - Math.ceil((n - 10) / 2) : n; // pasan a Q2
  const cut3 = Math.min(10, cut2);
  const segs = [];
  let field = [...cars];
  const result = new Map(cars.map((c) => [c.id, { driver_id: c.id, q1: null, q2: null, q3: null }]));
  for (const [seg, keep] of [[1, cut2], [2, cut3], [3, 0]]) {
    if (seg === 2 && cut2 === n) continue;
    const times = field.map((c) => {
      const a = lapFor(c, seg), b = lapFor(c, seg);
      const valid = [a, b].filter((x) => !x.deleted).map((x) => x.t);
      return { c, t: valid.length ? Math.min(...valid) : null };
    }).sort((x, y) => (x.t ?? 9e9) - (y.t ?? 9e9) || x.c.id - y.c.id);
    times.forEach(({ c, t }) => { result.get(c.id)['q' + seg] = t; });
    segs.push(times);
    if (keep) field = times.slice(0, keep).map((x) => x.c);
  }
  // Orden final: Q3, después eliminados de Q2, después de Q1
  const order = [];
  for (let i = segs.length - 1; i >= 0; i--) {
    for (const { c } of segs[i]) if (!order.includes(c.id)) order.push(c.id);
  }
  return { tyre, order, rows: order.map((id, i) => ({ pos: i + 1, ...result.get(id) })) };
}

// ───────────────────────── Estrategia ─────────────────────────

/** Planes que pueden elegir los jefes de equipo (mismos que evalúa el optimizador). */
export const PLANS = {
  MH: [['M', 0.48], ['H', 1]],
  SH: [['S', 0.34], ['H', 1]],
  HM: [['H', 0.58], ['M', 1]],
  SMS: [['S', 0.3], ['M', 0.66], ['S', 1]],
  MHS: [['M', 0.36], ['H', 0.72], ['S', 1]],
};

function planStrategy(rng, c, ctx) {
  const L = ctx.laps;
  if (ctx.sprint && !ctx.custom?.[c.id]?.stops?.length && !PLANS[ctx.chosen?.[c.id]]) return { stints: [{ tyre: 'M', until: L }] };
  // Estrategia elegida por el jefe de equipo (si no eligió, la calcula el equipo de ingenieros)
  const custom = ctx.custom?.[c.id];
  if (custom?.stops?.length) {
    // v8: neumáticos y paradas armados por el jefe de equipo (porcentaje de carrera de cada parada)
    rng.n();
    const stints = [];
    let tyre = custom.start, prev = 0;
    for (const s of custom.stops) {
      const until = Math.min(L - 1, Math.max(prev + 1, Math.round(L * s.pct)));
      stints.push({ tyre, until }); tyre = s.tyre; prev = until;
    }
    stints.push({ tyre, until: L });
    return { stints, chosen: 'custom' };
  }
  const chosenByBoss = ctx.chosen?.[c.id];
  if (chosenByBoss && PLANS[chosenByBoss]) {
    rng.n(); // mantiene la misma secuencia de azar que el plan automático
    return { stints: PLANS[chosenByBoss].map(([tyre, until]) => ({ tyre, until: Math.round(L * until) })), chosen: chosenByBoss };
  }
  const wearF = c.wearF;
  // Costo estimado de cada plan (determinista + un toque de cada equipo)
  const plans = [
    [['M', 0.48], ['H', 1]],
    [['S', 0.34], ['H', 1]],
    [['H', 0.58], ['M', 1]],
    [['S', 0.3], ['M', 0.66], ['S', 1]],
    [['M', 0.36], ['H', 0.72], ['S', 1]],
  ];
  const cost = (plan) => {
    let total = 0, from = 0;
    plan.forEach(([t, until], i) => {
      const to = Math.round(L * until);
      const n = to - from;
      const life = tyreLifeOf(ctx.circuit, t) * L;
      for (let a = 0; a < n; a++) {
        total += TYRES[t].offset + TYRES[t].deg * ctx.degScale * wearF * a + (a > life ? (a - life) * 300 : 0);
      }
      if (i > 0) total += ctx.circuit.pit_loss_ms;
      from = to;
    });
    return total;
  };
  const scored = plans.map((p) => ({ p, c: cost(p) + rng.n() * 1500 })).sort((a, b) => a.c - b.c);
  const chosen = scored[0].p;
  return { stints: chosen.map(([tyre, until]) => ({ tyre, until: Math.round(L * until) })) };
}

// ───────────────────────── Carrera ─────────────────────────

/**
 * input = {
 *   engine, race: { id, name, round, sprint },
 *   circuit: { slug, name, laps, real_laps, base_lap_ms, kind, overtaking, pit_loss_ms, corners, turns },
 *   weather: { air_c, track_c, wind_kmh, wind_dir, humidity, rain_prob },
 *   drivers: [{ id, name, team_id, rating, number }],
 *   cars: [{ team_id, power, drag, downforce, grip, efficiency, tyre_wear, reliability, pit_crew }],
 *   teams: [{ id, name }],
 * }
 */
/** Punto de entrada: según la sesión, simula prácticas, clasificación o carrera. */
export function simulate(input, seedHex) {
  const session = input.race?.session ?? (input.race?.sprint ? 'sprint' : 'carrera');
  if (session === 'clasificacion' || session === 'clasificacion_sprint') return simulateQualifying(input, seedHex);
  if (session.startsWith('practica')) return simulatePractice(input, seedHex);
  return simulateRace(input, seedHex);
}

/** Constantes de ritmo, puesta a punto del finde y forma del día: comunes a todas las sesiones. */
function prepare(input, rng) {
  const circuit = input.circuit;
  const L = Math.max(3, circuit.laps);
  const teamName = Object.fromEntries((input.teams ?? []).map((t) => [t.id, t.name]));
  const carOf = Object.fromEntries(input.cars.filter((c) => c.driver_id == null).map((c) => [c.team_id, c]));
  const carOfDriver = Object.fromEntries(input.cars.filter((c) => c.driver_id != null).map((c) => [c.driver_id, c]));
  const k = {
    car: circuit.base_lap_ms * 0.00032,
    driver: circuit.base_lap_ms * 0.00026,
    sigma: circuit.base_lap_ms * 0.0048,
  };
  const setup = {};
  for (const t of [...new Set(input.drivers.map((d) => d.team_id))].sort((a, b) => a - b)) setup[t] = rng.n() * circuit.base_lap_ms * 0.0016;
  const cars = [...input.drivers].sort(byId).map((d) => {
    const car = carOfDriver[d.id] ?? carOf[d.team_id] ?? { power: 50, drag: 50, downforce: 50, grip: 50, efficiency: 50, tyre_wear: 50, reliability: 50, pit_crew: 50 };
    const form = rng.n() * circuit.base_lap_ms * 0.0026;
    return {
      id: d.id, name: d.name, team_id: d.team_id, team: teamName[d.team_id] ?? '',
      profile: driverProfile(d.rating), car,
      carDelta: (carScore(car, circuit.kind) - 50) * k.car + setup[d.team_id] + form,
      wearF: 1.3 - (car.tyre_wear / 100) * 0.6,
    };
  });
  return { circuit, L, k, cars };
}

/** v8: plan que armó el jefe de equipo para este piloto en esta sesión (salidas a pista, rebufo). */
function planOf(input, id) {
  return (input.plans ?? []).find((p) => p.driver_id === id && p.session === input.race.session) ?? null;
}

/** Una vuelta lanzada (clasificación / prácticas). */
function flyingLap(rng, c, circuit, k, tyre, w, extraMs) {
  const p = c.profile;
  let t = circuit.base_lap_ms - c.carDelta - (p.pace - 70) * k.driver + TYRES[tyre].offset + wetPenalty(tyre, w) + w * 6500
    + rng.n() * k.sigma * (1.5 - p.consistency / 100) * 0.7 + extraMs;
  let note = null;
  if (rng.chance(p.errorRate * 6 * (1 + 2 * w))) { t += 900 + rng.u() * 2500; note = rng.chance(0.45) ? 'deleted' : 'error'; }
  else if (rng.chance(0.03 + w * 0.03)) note = 'deleted'; // límites de pista
  if (rng.chance(p.errorRate * 0.35 * (1 + 2 * w))) note = 'crash';
  return { t: Math.round(t), note };
}

// ───────────────────────── Clasificación (sesión propia) ─────────────────────────

export function simulateQualifying(input, seedHex) {
  const rng = makeRng(seedHex);
  const { circuit, k, cars } = prepare(input, rng);
  const f = input.format ?? {};
  const SEG = [f.q1_ms ?? 360000, f.q2_ms ?? 300000, f.q3_ms ?? 240000];
  const BREAK = f.break_ms ?? 60000;
  const w0 = (input.weather?.rain_prob ?? 0) > 60 && rng.chance(input.weather.rain_prob / 100) ? 0.45 + rng.u() * 0.4 : 0;
  const tyre = bestTyreFor(w0) ?? 'S';
  const n = cars.length;
  const cut2 = n > 15 ? n - Math.ceil((n - 10) / 2) : n;
  const segs = cut2 === n ? [[1, Math.min(10, n)], [3, 0]] : [[1, cut2], [2, Math.min(10, cut2)], [3, 0]];
  const laps = [], events = [];
  const ev = (t, kind, text, drivers = []) => events.push({ t: Math.max(0, Math.round(t)), lap: 0, kind, text, drivers });
  const res = new Map(cars.map((c) => [c.id, { driver_id: c.id, team_id: c.team_id, q1: null, q2: null, q3: null, laps: 0 }]));
  const attempt = new Map(cars.map((c) => [c.id, 0]));
  const out = new Set(); // chocaron: no marcan más tiempos
  let field = [...cars], start = 0, order = [];
  const eliminated = [];
  segs.forEach(([seg, keep], si) => {
    const dur = SEG[seg - 1];
    const name = 'Q' + seg;
    ev(start, 'session', `🟢 Arranca la ${name}.`);
    let best = Infinity;
    const runs = [];
    for (const c of field) {
      if (out.has(c.id)) continue;
      const plan = planOf(input, c.id);
      const mine = plan?.mode === 'manual' ? (plan.runs ?? []).filter((x) => x.seg === seg) : [];
      if (mine.length) {
        mine.slice(0, 2).forEach((x, r) => runs.push({ c, leave: start + x.at * dur * 0.7, r }));
        continue;
      }
      const nRuns = seg === 3 ? 2 : rng.chance(0.75) ? 2 : 1;
      for (let r = 0; r < nRuns; r++) {
        const leave = start + (r === 0 ? rng.u() * dur * 0.35 : dur * 0.55 + rng.u() * dur * 0.25);
        runs.push({ c, leave, r });
      }
    }
    // v8: rebufo. El que da el rebufo sale unos segundos antes; el compañero se beneficia en su vuelta lanzada.
    for (const tw of input.plans ?? []) {
      if (tw.session !== input.race.session || tw.tow_for == null || (tw.tow_seg ?? 3) !== seg) continue;
      const first = (id) => runs.filter((x) => x.c.id === id).sort((a, b) => a.leave - b.leave)[0];
      const helper = first(tw.driver_id), lucky = first(tw.tow_for);
      if (helper && lucky) { helper.leave = Math.max(start, lucky.leave - 5000); helper.helper = true; lucky.tow = true; }
    }
    runs.sort((a, b) => a.leave - b.leave || a.c.id - b.c.id);
    for (const run of runs) {
      const c = run.c;
      if (out.has(c.id)) continue;
      const outLap = circuit.base_lap_ms * 1.25;
      const lap = flyingLap(rng, c, circuit, k, tyre, w0, -seg * 140 - run.r * 90 - 1200 - (run.tow ? 260 : 0) + (run.helper ? 70 : 0));
      if (run.tow) ev(Math.round(run.leave), 'radio', `📻 ${c.name} sale a pista pegado a su compañero para aprovechar el rebufo.`, [c.id]);
      const at = Math.round(run.leave + outLap + lap.t);
      if (at > start + dur + circuit.base_lap_ms) continue; // no llegó a abrir vuelta antes de la bandera
      const a = attempt.get(c.id) + 1; attempt.set(c.id, a);
      const rr = res.get(c.id); rr.laps += 1;
      if (lap.note === 'crash') {
        out.add(c.id);
        laps.push({ lap: a, driver_id: c.id, lap_ms: null, total_ms: at, tyre, tyre_age: 1, pits: 0, status: name, pen_ms: 0, segment: name, deleted: true });
        ev(at, 'red', `🟥 ¡Bandera roja en la ${name}! ${c.name} se va contra las barreras.`, [c.id]);
        continue;
      }
      const deleted = lap.note === 'deleted';
      laps.push({ lap: a, driver_id: c.id, lap_ms: lap.t, total_ms: at, tyre, tyre_age: 1, pits: 0, status: name, pen_ms: 0, segment: name, deleted });
      if (deleted) { ev(at + 3000, 'limits', `🏳️ Le borran la vuelta a ${c.name} (${fmtLap(lap.t)}) por límites de pista.`, [c.id]); continue; }
      const key = 'q' + seg;
      if (rr[key] === null || lap.t < rr[key]) rr[key] = lap.t;
      if (lap.t < best) {
        best = lap.t;
        ev(at, 'fastest', `⏱️ ${c.name} se pone primero en la ${name}: ${fmtLap(lap.t)}.`, [c.id]);
      }
    }
    const key = 'q' + seg;
    const ranked = field.map((c) => ({ c, t: res.get(c.id)[key] })).sort((x, y) => (x.t ?? 9e9) - (y.t ?? 9e9) || x.c.id - y.c.id);
    const end = start + dur + circuit.base_lap_ms;
    if (keep) {
      const gone = ranked.slice(keep).map((x) => x.c);
      eliminated.unshift(...gone.map((c) => c.id));
      ev(end, 'session', `🏁 Termina la ${name}. Eliminados: ${gone.map((c) => c.name).join(', ')}.`, gone.map((c) => c.id));
      field = ranked.slice(0, keep).map((x) => x.c);
    } else {
      order = ranked.map((x) => x.c.id);
      const pole = ranked[0];
      ev(end, 'finish', `🏆 ¡${pole.c.name} se queda con la pole position! ${fmtLap(pole.t ?? 0)}.`, [pole.c.id]);
    }
    start = end + BREAK;
  });
  // Orden final: Q3, luego eliminados de Q2 y de Q1 (cada grupo ya ordenado por tiempo)
  const elimRanked = [];
  for (let i = segs.length - 2; i >= 0; i--) {
    const key = 'q' + segs[i][0];
    const ids = eliminated.filter((id) => !elimRanked.includes(id) && res.get(id)[key] !== undefined);
    const group = ids.filter((id) => !order.includes(id));
    group.sort((a, b) => (res.get(a)[key] ?? 9e9) - (res.get(b)[key] ?? 9e9) || a - b);
    for (const id of group) if (!elimRanked.includes(id)) elimRanked.push(id);
  }
  const full = [...order, ...elimRanked.filter((id) => !order.includes(id))];
  for (const c of cars) if (!full.includes(c.id)) full.push(c.id);
  const results = full.map((id, i) => {
    const r = res.get(id);
    const best = [r.q3, r.q2, r.q1].find((x) => x !== null) ?? null;
    return { ...r, position: i + 1, pos: i + 1, status: 'fin', time_ms: best, best_ms: best };
  });
  laps.sort((a, b) => a.total_ms - b.total_ms || a.driver_id - b.driver_id);
  const sortedEvents = events.map((e, i) => ({ ...e, i })).sort((a, b) => a.t - b.t || a.i - b.i).map(({ i, ...e }) => e);
  return {
    engine: ENGINE_VERSION, session: input.race.session, laps_total: 0, grid: full, quali: results.map((r) => ({ pos: r.pos, driver_id: r.driver_id, q1: r.q1, q2: r.q2, q3: r.q3, best: r.best_ms, laps: r.laps })),
    laps, events: sortedEvents, weather: [], flags: [], results, fastest: null, strategies: [], duration_ms: start - BREAK,
  };
}

// ───────────────────────── Prácticas ─────────────────────────

export function simulatePractice(input, seedHex) {
  const rng = makeRng(seedHex);
  const { circuit, k, cars } = prepare(input, rng);
  const dur = input.format?.duration_ms ?? 1800000;
  const w0 = (input.weather?.rain_prob ?? 0) > 60 && rng.chance(input.weather.rain_prob / 100) ? 0.4 + rng.u() * 0.4 : 0;
  const laps = [], events = [];
  const ev = (t, kind, text, drivers = []) => events.push({ t: Math.max(0, Math.round(t)), lap: 0, kind, text, drivers });
  ev(0, 'session', `🟢 Arranca la ${`Práctica ${/^practica(\d)$/.exec(input.race.session ?? '')?.[1] ?? 3}`}. Pista abierta.`);
  const res = new Map(cars.map((c) => [c.id, { driver_id: c.id, team_id: c.team_id, best: null, laps: 0 }]));
  const stints = [];
  for (const c of cars) {
    const plan = planOf(input, c.id);
    if (plan?.mode === 'manual' && plan.runs?.length) {
      for (const pr of plan.runs) stints.push({ c, leave: Math.round(pr.at * dur * 0.9), n: pr.laps, tyre: bestTyreFor(w0) ?? pr.tyre, fuel: rng.u() });
      continue;
    }
    const nRuns = rng.int(3, 5);
    for (let r = 0; r < nRuns; r++) {
      stints.push({ c, leave: Math.round(((r + rng.u() * 0.8) / nRuns) * dur * 0.9), n: rng.int(2, 7), tyre: bestTyreFor(w0) ?? rng.pick(['S', 'M', 'H']), fuel: rng.u() });
    }
  }
  stints.sort((a, b) => a.leave - b.leave || a.c.id - b.c.id);
  const stopped = new Set();
  let best = Infinity;
  const attempt = new Map(cars.map((c) => [c.id, 0]));
  for (const st of stints) {
    const c = st.c;
    if (stopped.has(c.id)) continue;
    let t = st.leave + circuit.base_lap_ms * 1.25;
    for (let i = 0; i < st.n && t < dur; i++) {
      const lap = flyingLap(rng, c, circuit, k, st.tyre, w0, st.fuel * 2200 + i * TYRES[st.tyre].deg * 3);
      t += lap.t;
      const a = attempt.get(c.id) + 1; attempt.set(c.id, a);
      const r = res.get(c.id); r.laps += 1;
      if (lap.note === 'crash' || rng.chance(0.0015)) {
        stopped.add(c.id);
        laps.push({ lap: a, driver_id: c.id, lap_ms: null, total_ms: Math.round(t), tyre: st.tyre, tyre_age: i + 1, pits: 0, status: 'FP', pen_ms: 0, segment: 'FP', deleted: true });
        ev(t, lap.note === 'crash' ? 'crash' : 'dnf', lap.note === 'crash' ? `💥 ${c.name} pierde el auto y termina contra las barreras. Se le termina la práctica.` : `🔧 ${c.name} se para en la pista con un problema técnico.`, [c.id]);
        ev(t + 4000, 'red', '🟥 Bandera roja mientras retiran el auto.');
        break;
      }
      const deleted = lap.note === 'deleted';
      laps.push({ lap: a, driver_id: c.id, lap_ms: lap.t, total_ms: Math.round(t), tyre: st.tyre, tyre_age: i + 1, pits: 0, status: 'FP', pen_ms: 0, segment: 'FP', deleted });
      if (!deleted && (r.best === null || lap.t < r.best)) r.best = lap.t;
      if (!deleted && lap.t < best) { best = lap.t; ev(t, 'fastest', `⏱️ ${c.name} marca el mejor tiempo: ${fmtLap(lap.t)} (${TYRES[st.tyre].name}).`, [c.id]); }
      if (lap.note === 'error') ev(t - lap.t / 2, 'spin', `🌀 ${c.name} hace un trompo en ${corner(rng, circuit)}.`, [c.id]);
    }
  }
  ev(dur, 'finish', '🏁 Bandera a cuadros: termina la práctica.');
  const ranked = [...res.values()].sort((a, b) => (a.best ?? 9e9) - (b.best ?? 9e9) || a.driver_id - b.driver_id);
  const results = ranked.map((r, i) => ({ ...r, position: i + 1, pos: i + 1, status: 'fin', time_ms: r.best, best_ms: r.best }));
  laps.sort((a, b) => a.total_ms - b.total_ms || a.driver_id - b.driver_id);
  const sortedEvents = events.map((e, i) => ({ ...e, i })).sort((a, b) => a.t - b.t || a.i - b.i).map(({ i, ...e }) => e);
  return {
    engine: ENGINE_VERSION, session: input.race.session, laps_total: 0, grid: [], quali: results.map((r) => ({ pos: r.pos, driver_id: r.driver_id, q1: null, q2: null, q3: null, best: r.best_ms, laps: r.laps })),
    laps, events: sortedEvents, weather: [], flags: [], results, fastest: null, strategies: [], duration_ms: dur,
  };
}

// ───────────────────────── Carrera ─────────────────────────

function simulateRace(input, seedHex) {
  const rng = makeRng(seedHex);
  const circuit = input.circuit;
  const L = Math.max(3, circuit.laps);
  const sprint = !!input.race.sprint;
  const teamName = Object.fromEntries((input.teams ?? []).map((t) => [t.id, t.name]));
  const carOf = Object.fromEntries(input.cars.filter((c) => c.driver_id == null).map((c) => [c.team_id, c]));
  const carOfDriver = Object.fromEntries(input.cars.filter((c) => c.driver_id != null).map((c) => [c.driver_id, c]));
  const k = {
    car: circuit.base_lap_ms * 0.00032, // ms por punto de auto
    driver: circuit.base_lap_ms * 0.00026, // ms por punto de piloto
    sigma: circuit.base_lap_ms * 0.0048, // dispersión base por vuelta
  };
  const degScale = (circuit.real_laps || L) / L; // la carrera es más corta: los neumáticos duran menos vueltas
  const weather = weatherTimeline(rng, { ...input.weather }, L);
  const ctx = { circuit, laps: L, sprint, k, degScale, weather0: weather[0],
    chosen: Object.fromEntries((input.strategies ?? []).map((x) => [x.driver_id, x.plan])),
    custom: Object.fromEntries((input.custom_strategies ?? []).map((x) => [x.driver_id, { start: x.start, stops: x.stops }])) };

  // Puesta a punto del fin de semana por equipo y "forma del día" de cada piloto:
  // separan al pelotón aunque los autos y los pilotos sean parejos.
  const setup = {};
  for (const t of [...new Set(input.drivers.map((d) => d.team_id))].sort((a, b) => a - b)) setup[t] = rng.n() * circuit.base_lap_ms * 0.0016;
  const cars = [...input.drivers].sort(byId).map((d) => {
    const car = carOfDriver[d.id] ?? carOf[d.team_id] ?? { power: 50, drag: 50, downforce: 50, grip: 50, efficiency: 50, tyre_wear: 50, reliability: 50, pit_crew: 50 };
    const form = rng.n() * circuit.base_lap_ms * 0.0026;
    return {
      id: d.id, name: d.name, team_id: d.team_id, team: teamName[d.team_id] ?? '',
      profile: driverProfile(d.rating), car,
      carDelta: (carScore(car, circuit.kind) - 50) * k.car + setup[d.team_id] + form,
      wearF: 1.3 - (car.tyre_wear / 100) * 0.6,
    };
  });

  const events = [];
  const ev = (t, lap, kind, text, extra = {}) => events.push({ t: Math.max(0, Math.round(t)), lap, kind, text, ...extra });
  const radio = (t, lap, c, text, from = 'piloto') => ev(t, lap, 'radio', text, { drivers: [c.id], radio: from === 'piloto' ? c.name : `Ingeniero de ${c.name}` });

  // Clasificación
  // Si hubo sesión de clasificación, la grilla viene en las entradas; si no, se clasifica acá mismo.
  const given = (input.grid ?? []).filter((id) => cars.some((c) => c.id === id));
  const quali = given.length ? { order: [...given, ...cars.map((c) => c.id).filter((id) => !given.includes(id))], rows: [], tyre: null } : qualify(rng, ctx, cars);
  let grid = quali.order;
  // Penalizaciones de grilla (por pasarse del límite de unidad de potencia): cada auto del equipo retrocede N lugares
  for (const pen of input.grid_penalties ?? []) {
    for (const c of cars.filter((x) => x.team_id === pen.team_id && (pen.driver_id == null || pen.driver_id === x.id))) {
      const i = grid.indexOf(c.id);
      if (i < 0) continue;
      grid = [...grid.slice(0, i), ...grid.slice(i + 1)];
      grid.splice(Math.min(grid.length, i + pen.places), 0, c.id);
    }
  }
  const state = new Map();
  grid.forEach((id, i) => {
    const c = cars.find((x) => x.id === id);
    const plan = planStrategy(rng, c, ctx);
    const startTyre = bestTyreFor(weather[0].wet) ?? plan.stints[0].tyre;
    state.set(id, {
      c, grid: i + 1, total: i * 260, tyre: startTyre, age: 0, used: new Set([startTyre]), pits: 0, plan, stint: 0,
      out: false, outLap: null, reason: null, penMs: 0, warnings: 0, stuck: 0, damage: 0, laps: 0,
      best: null, driveThrough: false, rainCall: false, lastPos: i + 1,
    });
  });

  const laps = []; // filas por piloto y vuelta
  const flags = []; // estado de pista por vuelta
  let sc = 0, vsc = 0, red = false, scDeployedLap = 0;
  let fastest = { ms: Infinity, id: null, lap: 0 };
  const pitLoss = circuit.pit_loss_ms;
  ev(0, 1, 'start', `¡Luces apagadas y arranca el ${input.race.name}! ${cars.find((c) => c.id === grid[0]).name} larga desde la pole.`);
  for (const pen of input.grid_penalties ?? []) {
    ev(0, 1, 'penalty', `🟨 ${teamName[pen.team_id] ?? 'Un equipo'} larga con ${pen.places} lugares de penalización: superó el límite de la unidad de potencia.`, { drivers: cars.filter((x) => x.team_id === pen.team_id).map((x) => x.id) });
  }

  for (let lap = 1; lap <= L; lap++) {
    const wx = weather[lap - 1];
    const w = wx.wet;
    const prevWet = lap > 1 ? weather[lap - 2].wet : weather[0].wet;
    const running = grid.map((id) => state.get(id)).filter((s) => !s.out).sort((a, b) => a.total - b.total || a.c.id - b.c.id);
    const leaderStart = running[0]?.total ?? 0;
    if (!running.length) break;

    if (wx.rain > 0 && (lap === 1 || weather[lap - 2].rain === 0)) {
      ev(leaderStart + 20000, lap, 'weather', `🌧️ Empieza a llover. Pista ${w > 0.5 ? 'muy mojada' : 'húmeda'}.`);
      radio(leaderStart + 21000, lap, rng.pick(running).c, rng.pick(RADIO_RAIN));
    } else if (prevWet > 0.2 && w <= 0.2) {
      ev(leaderStart + 20000, lap, 'weather', '☀️ La pista se está secando: llega el momento de los neumáticos de seco.');
    }

    const flag = sc > 0 ? 'SC' : vsc > 0 ? 'VSC' : 'verde';
    flags.push({ lap, flag });
    const drs = !sprint ? lap >= 3 : lap >= 2;
    const drsOn = drs && flag === 'verde' && w < 0.2;

    // 1) Tiempo "ideal" de cada auto en esta vuelta
    const proposals = running.map((s, idx) => {
      const c = s.c, p = c.profile;
      const fuel = (1 - (lap - 1) / L) * (2600 - c.car.efficiency * 6);
      const life = tyreLifeOf(circuit, s.tyre) * L;
      const degMs = TYRES[s.tyre].deg * degScale * c.wearF * s.age * (1 + (wx.track_c - 30) * 0.012);
      const cliff = s.age > life ? (s.age - life) * 380 * c.wearF : 0;
      let t = circuit.base_lap_ms - c.carDelta - (p.pace - 70) * k.driver + fuel
        + TYRES[s.tyre].offset + degMs + cliff + wetPenalty(s.tyre, w) + w * 6500 + s.damage
        + rng.n() * k.sigma * (1.5 - p.consistency / 100) * (lap === 1 ? 2.6 : 1);
      if (lap === 1) t += 2200 + idx * 55; // largada
      const note = [];
      // Errores del piloto
      if (flag === 'verde' && rng.chance(p.errorRate * (1 + 3 * w) * (lap === 1 ? 2.5 : 1))) {
        const r = rng.u();
        if (r < 0.62) { t += 900 + rng.u() * 2600; note.push('error'); }
        else if (r < 0.9) { t += 5500 + rng.u() * 7000; note.push('spin'); }
        else note.push('crash');
      }
      // Límites de pista
      if (flag === 'verde' && rng.chance(0.006 + w * 0.01)) note.push('limits');
      // Fiabilidad
      const pFail = (0.018 + (100 - c.car.reliability) * 0.0006) / L;
      if (rng.chance(pFail)) note.push('failure');
      return { s, t, note };
    });

    // 2) Paradas en boxes
    for (const pr of proposals) {
      const s = pr.s;
      if (pr.note.includes('crash') || pr.note.includes('failure')) continue;
      let want = null;
      const need = bestTyreFor(w);
      const nextStint = s.plan.stints[s.stint + 1];
      if (need && s.tyre !== need && (DRY.includes(s.tyre) || (need === 'W' && s.tyre === 'I') || (need === 'I' && s.tyre === 'W' && w < 0.55))) {
        // Equipo atento o tarde según el pit crew
        if (!s.rainCall) s.rainCall = rng.chance(0.35 + s.c.car.pit_crew / 200) ? 'now' : 'next';
        else s.rainCall = 'now';
        if (s.rainCall === 'now') want = need;
      } else if (!need && !DRY.includes(s.tyre)) {
        want = w < 0.08 ? (lap > L * 0.6 ? 'S' : 'M') : null;
      } else if (!need && nextStint && lap < L - 1) {
        const target = nextStint ? s.plan.stints[s.stint].until : L;
        const life = tyreLifeOf(circuit, s.tyre) * L;
        // Undercut: sólo si está trabado varias vueltas, cerca de la ventana y el equipo se la juega
        const undercut = s.stuck >= 3 && lap >= target - 2 && lap >= 3 && rng.chance(0.4);
        const cheap = (sc > 0 || vsc > 0) && lap >= target - 4;
        if (lap >= target || cheap || undercut || s.age > life + 2) {
          want = nextStint.tyre;
          if (undercut && lap < target) pr.undercut = true;
        }
      }
      if (!need && !sprint && lap === L - 2 && s.used.size === 1 && DRY.includes(s.tyre) && w < 0.08) {
        want = DRY.find((x) => x !== s.tyre && x !== 'H') ?? 'M'; // regla de dos compuestos
      }
      if (want) {
        const crew = s.c.car.pit_crew;
        let stop = 2200 + (100 - crew) * 14 + Math.abs(rng.n()) * 300;
        let slow = false;
        if (rng.chance(0.035 * (1.5 - crew / 100))) { stop += 2500 + rng.u() * 6000; slow = true; }
        const loss = (sc > 0 ? pitLoss * 0.45 : vsc > 0 ? pitLoss * 0.65 : pitLoss) + stop;
        pr.t += loss;
        const from = s.tyre;
        s.tyre = want; s.age = 0; s.used.add(want); s.pits += 1; s.rainCall = false; s.stuck = 0;
        if (s.plan.stints[s.stint + 1]?.tyre === want || DRY.includes(want)) s.stint = Math.min(s.stint + 1, s.plan.stints.length - 1);
        pr.pit = { from, to: want, stop: Math.round(stop), slow };
        if (rng.chance(0.012)) pr.note.push('pitspeed');
        if (rng.chance(0.006 * (1.5 - crew / 100))) pr.note.push('unsafe');
      }
    }

    // 3) Neutralizaciones: SC / VSC
    if (flag === 'SC' || flag === 'VSC') {
      const factor = flag === 'SC' ? 1.38 : 1.3;
      for (const pr of proposals) pr.t = Math.max(pr.t, circuit.base_lap_ms * factor + (pr.pit ? pr.t - circuit.base_lap_ms : 0));
    }

    // 4) Resolver la vuelta en orden de pista (adelantamientos, tráfico, incidentes)
    const ordered = proposals; // ya está en orden de pista al inicio de la vuelta
    let prevEnd = -Infinity, prevPr = null;
    let incident = null;
    for (const pr of ordered) {
      const s = pr.s;
      let end = s.total + pr.t;
      if (pr.note.includes('crash')) {
        s.out = true; s.outLap = lap; s.reason = 'accidente';
        ev(s.total + pr.t * 0.55, lap, 'crash', `💥 ¡Accidente de ${s.c.name} en ${corner(rng, circuit)}! Abandona.`, { drivers: [s.c.id] });
        incident = incident ?? { kind: 'crash', s, at: s.total + pr.t * 0.55 };
        pr.end = s.total + pr.t * 0.55;
        continue;
      }
      if (pr.note.includes('failure')) {
        s.out = true; s.outLap = lap;
        s.reason = rng.pick(['motor', 'caja de cambios', 'hidráulica', 'frenos', 'suspensión', 'MGU-K']);
        ev(s.total + pr.t * 0.4, lap, 'dnf', `🔧 ${s.c.name} abandona por falla de ${s.reason}.`, { drivers: [s.c.id] });
        radio(s.total + pr.t * 0.4 + 800, lap, s.c, rng.pick(RADIO_FAIL));
        incident = incident ?? { kind: 'stopped', s, at: s.total + pr.t * 0.4 };
        pr.end = s.total + pr.t * 0.4;
        continue;
      }
      if (prevPr && flag === 'verde') {
        const gapStart = s.total - prevPr.s.total;
        if (end < prevEnd + 220) {
          // Intento de adelantamiento
          const a = s.c.profile, d = prevPr.s.c.profile;
          const pace = clamp((prevEnd - end) / 1000, 0, 3);
          let p = 0.16 + pace * 0.22 + (circuit.overtaking - 50) / 200 + (a.attack - d.defend) / 250;
          if (drsOn && gapStart < 1000) p += 0.22;
          if (lap === 1) p += 0.1;
          if (prevPr.pit) p = 0.97; // el de adelante entró a boxes
          if (pr.pit) p = 0.03;
          p = clamp(p, 0.03, 0.97);
          if (!prevPr.pit && !pr.pit && rng.chance(0.012 * (1 + w * 2) + (lap === 1 ? 0.02 : 0))) {
            // Toque
            const victim = prevPr.s;
            const dmg = rng.u();
            ev(end - 300, lap, 'collision', `⚠️ Toque entre ${s.c.name} y ${victim.c.name} en ${corner(rng, circuit)}.`, { drivers: [s.c.id, victim.c.id] });
            if (dmg < 0.25) {
              victim.out = true; victim.outLap = lap; victim.reason = 'daños por un toque';
              ev(end + 500, lap, 'dnf', `${victim.c.name} abandona con el auto roto.`, { drivers: [victim.c.id] });
              incident = incident ?? { kind: 'crash', s: victim, at: end + 500 };
            } else {
              victim.damage += 250 + Math.round(rng.u() * 600);
              prevPr.end += 2500 + rng.u() * 5000;
            }
            s.damage += 150 + Math.round(rng.u() * 300);
            end += 1500 + rng.u() * 2000;
            if (rng.chance(0.6)) {
              const pen = rng.chance(0.75) ? 5000 : 10000;
              s.penMs += pen;
              ev(end + 15000, lap, 'penalty', `🟨 Penalización de ${pen / 1000} segundos para ${s.c.name} por provocar una colisión.`, { drivers: [s.c.id] });
              radio(end + 16000, lap, s.c, `Nos dieron ${pen / 1000} segundos por el toque.`, 'ingeniero');
            }
            prevEnd = Math.max(prevEnd, prevPr.end);
          } else if (rng.chance(p)) {
            if (!prevPr.pit) {
              const where = corner(rng, circuit);
              ev(end - 400, lap, 'overtake', `${s.c.name} adelanta a ${prevPr.s.c.name} en ${where}${drsOn && gapStart < 1000 ? ' con DRS' : ''}.`, { drivers: [s.c.id, prevPr.s.c.id] });
            }
            s.stuck = 0;
            end = Math.min(end, prevEnd - 150);
          } else {
            end = prevEnd + 300 + rng.u() * 700;
            s.stuck += 1;
          }
        } else if (end - prevEnd < 1200) s.stuck += 1;
        else s.stuck = 0;
      } else if (prevPr && (flag === 'SC' || flag === 'VSC')) {
        // Bajo SC no se adelanta y el pelotón se junta detrás del Safety Car: 0,1 s entre autos.
        // Con VSC cada uno mantiene su distancia.
        if (flag === 'SC') {
          if (pr.pit) { pr.end = Math.max(end, prevEnd + 100); continue; } // el que entra a boxes queda atrás, fuera de la fila
          end = prevEnd + 100;
        } else end = Math.max(end, prevEnd + 150);
      }
      pr.end = end;
      prevEnd = end;
      prevPr = pr;
    }

    // 5) Aplicar la vuelta
    for (const pr of proposals) {
      const s = pr.s;
      if (s.out && s.outLap === lap) {
        laps.push({ lap, driver_id: s.c.id, lap_ms: null, total_ms: Math.round(pr.end), tyre: s.tyre, tyre_age: s.age, pits: s.pits, status: 'dnf', pen_ms: s.penMs });
        continue;
      }
      const lapMs = Math.round(pr.end - s.total);
      s.total = Math.round(pr.end);
      s.age += 1;
      s.laps = lap;
      if (pr.pit) {
        const tName = TYRES[pr.pit.to].name;
        ev(s.total - lapMs * 0.1, lap, 'pit', `🛞 ${s.c.name} entra a boxes: ${TYRES[pr.pit.from].name} → ${tName} (${(pr.pit.stop / 1000).toFixed(1)} s)${pr.pit.slow ? '. Parada lenta, pierde tiempo' : ''}${pr.undercut ? '. Intenta el undercut' : ''}.`, { drivers: [s.c.id] });
        if (rng.chance(0.5)) radio(s.total - lapMs * 0.2, lap, s.c, rng.pick(RADIO_PIT)(tName), 'ingeniero');
      }
      if (pr.note.includes('spin')) ev(s.total - lapMs * 0.5, lap, 'spin', `🌀 Trompo de ${s.c.name} en ${corner(rng, circuit)}. Sigue en carrera.`, { drivers: [s.c.id] });
      else if (pr.note.includes('error')) ev(s.total - lapMs * 0.5, lap, 'error', `${s.c.name} se pasa de largo en ${corner(rng, circuit)} y pierde tiempo.`, { drivers: [s.c.id] });
      if (pr.note.includes('limits')) {
        s.warnings += 1;
        if (s.warnings === 3) ev(s.total, lap, 'limits', `🏳️ Bandera blanca y negra para ${s.c.name} por límites de pista.`, { drivers: [s.c.id] });
        if (s.warnings === 5) { s.penMs += 5000; ev(s.total + 5000, lap, 'penalty', `🟨 +5 segundos para ${s.c.name} por exceder los límites de pista.`, { drivers: [s.c.id] }); }
      }
      if (pr.note.includes('pitspeed')) { s.penMs += 5000; ev(s.total + 8000, lap, 'penalty', `🟨 +5 segundos para ${s.c.name} por exceso de velocidad en boxes.`, { drivers: [s.c.id] }); }
      if (pr.note.includes('unsafe')) { s.penMs += 5000; ev(s.total + 9000, lap, 'penalty', `🟨 +5 segundos para ${s.c.name} por una liberación insegura.`, { drivers: [s.c.id] }); }
      const valid = flag === 'verde' && !pr.pit && lap > 1;
      if (valid && (s.best === null || lapMs < s.best)) s.best = lapMs;
      if (valid && lapMs < fastest.ms) {
        const firstTime = fastest.id !== null;
        fastest = { ms: lapMs, id: s.c.id, lap };
        if (firstTime && lap > Math.min(5, L / 3)) {
          ev(s.total, lap, 'fastest', `⏱️ Vuelta rápida para ${s.c.name}: ${fmtLap(lapMs)}.`, { drivers: [s.c.id] });
          if (rng.chance(0.35)) radio(s.total + 1500, lap, s.c, rng.pick(RADIO_FAST), 'ingeniero');
        }
      }
      laps.push({ lap, driver_id: s.c.id, lap_ms: lapMs, total_ms: s.total, tyre: s.tyre, tyre_age: s.age, pits: s.pits, status: 'run', pen_ms: s.penMs });
    }

    // 6) Posiciones al final de la vuelta (+ eventos de largada)
    const after = grid.map((id) => state.get(id)).filter((s) => !s.out).sort((a, b) => a.total - b.total || a.c.id - b.c.id);
    if (lap === 1) {
      for (const [i, s] of after.entries()) {
        if (s.grid - (i + 1) >= 3) ev(s.total - 2000, 1, 'start', `🚀 Gran largada de ${s.c.name}: de P${s.grid} a P${i + 1}.`, { drivers: [s.c.id] });
      }
    }
    for (const [i, s] of after.entries()) s.lastPos = i + 1;

    // 7) Neutralizaciones nuevas o que terminan
    if (sc > 0) { sc -= 1; if (sc === 0) ev((after[0]?.total ?? 0) + 1000, lap, 'green', '🟢 El Safety Car entra esta vuelta. ¡Relargada!'); }
    else if (vsc > 0) { vsc -= 1; if (vsc === 0) ev((after[0]?.total ?? 0) + 1000, lap, 'green', '🟢 Termina el VSC. Bandera verde.'); }
    if (incident) {
      // Todo abandono neutraliza la carrera: auto detenido → VSC o SC; accidente → SC, VSC o bandera roja
      const t0 = incident.at + 4000;
      const r = rng.u();
      if (lap === L) {
        ev(t0, lap, 'vsc', `🟡 Bandera amarilla en el sector del abandono de ${incident.s.c.name}. Se termina detrás del VSC.`);
      } else if (incident.kind === 'crash' && r < 0.1 + w * 0.15 && !red) {
        red = true;
        ev(t0, lap, 'red', '🟥 ¡Bandera roja! La carrera se detiene para reparar las barreras. Todos a boxes.');
        // Se reanuda detrás del SC, con neumáticos nuevos y el pelotón compacto
        for (const s of after) { s.age = 0; s.tyre = bestTyreFor(w) ?? (s.used.size > 1 ? s.tyre : DRY.find((x) => !s.used.has(x)) ?? 'M'); s.used.add(s.tyre); }
        sc = 2; scDeployedLap = lap;
      } else if ((incident.kind === 'crash' && r < 0.82) || (incident.kind === 'stopped' && r < 0.3)) {
        sc = Math.max(sc, rng.int(2, 3)); scDeployedLap = lap;
        ev(t0, lap, 'sc', `🟡 Safety Car en pista por ${incident.kind === 'crash' ? 'el accidente' : 'el auto detenido'} de ${incident.s.c.name}.`);
        const s = after[rng.int(0, Math.max(0, after.length - 1))];
        if (s) radio(t0 + 1500, lap, s.c, 'Safety Car, safety car. Mantené la delta.', 'ingeniero');
      } else {
        if (sc === 0) vsc = Math.max(vsc, rng.int(1, 2));
        ev(t0, lap, 'vsc', `🟡 Virtual Safety Car: hay un auto detenido (${incident.s.c.name}).`);
      }
    }
  }

  // ───── Final: los doblados terminan la vuelta en la que estaban cuando el líder cruza la meta
  const alive = grid.map((id) => state.get(id)).filter((s) => !s.out);
  const winner = [...alive].sort((a, b) => a.total - b.total || a.c.id - b.c.id)[0];
  const finishT = winner ? winner.total : 0;
  const keepLaps = new Map();
  for (const s of alive) {
    const mine = laps.filter((r) => r.driver_id === s.c.id && r.status === 'run');
    let last = mine.find((r) => r.total_ms >= finishT) ?? mine[mine.length - 1];
    keepLaps.set(s.c.id, last.lap);
    s.finalTotal = last.total_ms; s.laps = last.lap;
  }
  // Los que abandonaron conservan todas sus vueltas; los que siguen, hasta la bandera a cuadros
  const finalLaps = laps.filter((r) => !keepLaps.has(r.driver_id) || r.lap <= keepLaps.get(r.driver_id));
  for (const r of finalLaps) if (r.status === 'run' && r.lap === keepLaps.get(r.driver_id)) r.status = 'fin';

  // Clasificación final: vueltas completadas, después tiempo + penalizaciones
  const classified = alive.map((s) => ({ s, laps: s.laps, time: s.finalTotal + s.penMs }))
    .sort((a, b) => b.laps - a.laps || a.time - b.time || a.s.c.id - b.s.c.id);
  const retired = grid.map((id) => state.get(id)).filter((s) => s.out)
    .sort((a, b) => b.outLap - a.outLap || a.c.id - b.c.id);
  const fastestId = fastest.id;
  const results = [];
  classified.forEach(({ s, laps: n, time }, i) => {
    const lead = classified[0];
    const down = lead.laps - n;
    results.push({
      driver_id: s.c.id, team_id: s.c.team_id, position: i + 1, status: 'fin', grid: s.grid, laps: n,
      time_ms: time, pen_ms: s.penMs, pits: s.pits, best_ms: s.best,
      time_text: i === 0 ? fmtLap(time).replace(/^(\d+):/, (m, x) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}:`) : down > 0 ? `+${down} ${down === 1 ? 'vuelta' : 'vueltas'}` : fmtGap(time - lead.time),
      fastest_lap: s.c.id === fastestId,
    });
  });
  retired.forEach((s) => results.push({
    driver_id: s.c.id, team_id: s.c.team_id, position: null, status: 'dnf', grid: s.grid, laps: s.outLap - 1,
    time_ms: null, pen_ms: s.penMs, pits: s.pits, best_ms: s.best, time_text: `Abandono (${s.reason})`, fastest_lap: false,
  }));

  // Penalizaciones que cambian el orden: aviso al final
  if (winner) {
    const champ = classified[0].s;
    ev(champ.finalTotal, champ.laps, 'finish', `🏁 ¡${champ.c.name} gana el ${input.race.name}!${classified[1] ? ` Completan el podio ${classified[1].s.c.name}${classified[2] ? ` y ${classified[2].s.c.name}` : ''}.` : ''}`, { drivers: [champ.c.id] });
    radio(champ.finalTotal + 2500, champ.laps, champ.c, rng.pick(RADIO_WIN));
    if (fastestId) {
      const f = state.get(fastestId);
      ev(champ.finalTotal + 4000, champ.laps, 'fastest', `⏱️ La vuelta rápida de la carrera fue de ${f.c.name}: ${fmtLap(fastest.ms)}.`, { drivers: [fastestId] });
    }
  }

  // Eventos ordenados por tiempo (desempate estable por índice de creación)
  const sortedEvents = events.map((e, i) => ({ ...e, i })).sort((a, b) => a.t - b.t || a.i - b.i).map(({ i, ...e }) => e);
  finalLaps.sort((a, b) => a.lap - b.lap || a.total_ms - b.total_ms || a.driver_id - b.driver_id);
  // Posición y diferencias por vuelta
  const byLap = new Map();
  for (const r of finalLaps) { if (!byLap.has(r.lap)) byLap.set(r.lap, []); byLap.get(r.lap).push(r); }
  for (const [, rows] of byLap) {
    const run = rows.filter((r) => r.status !== 'dnf');
    const leader = run[0]?.total_ms ?? 0;
    run.forEach((r, i) => { r.pos = i + 1; r.gap_ms = r.total_ms - leader; r.int_ms = i === 0 ? 0 : r.total_ms - run[i - 1].total_ms; });
    rows.filter((r) => r.status === 'dnf').forEach((r) => { r.pos = null; r.gap_ms = null; r.int_ms = null; });
  }

  return {
    engine: ENGINE_VERSION,
    laps_total: L,
    quali: quali.rows,
    quali_tyre: quali.tyre,
    grid,
    laps: finalLaps,
    events: sortedEvents,
    weather,
    flags,
    results,
    fastest: fastestId ? { driver_id: fastestId, lap: fastest.lap, ms: fastest.ms } : null,
    strategies: grid.map((id) => ({ driver_id: id, plan: state.get(id).plan.stints })),
    duration_ms: finishT,
  };
}

// ───────────────────────── Hash ─────────────────────────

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
