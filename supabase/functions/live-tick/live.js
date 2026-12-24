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
/** Temperatura de pista ideal de cada compuesto de seco (°C); ±8 °C sin penalización. */
const TYRE_WINDOW = { S: 26, M: 34, H: 42 };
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

// Unidad de potencia gastada (pu_wear_v1): input.pu_wear = { [driverId]: { 'motor de combustión': %, turbo: %, … } }.
// Hasta 60 % no cambia nada; de 60 a 100 % suma hasta +1 vez el riesgo de rotura por componente; pasado de 100 %, mucho más.
const PU_REASON = { 'motor de combustión': 'motor', turbo: 'turbo', 'ERS (MGU-K)': 'MGU-K', batería: 'batería' };
export function puRiskMul(w) {
  if (!w) return 1;
  let x = 0;
  for (const v of Object.values(w)) {
    const n = Number(v) || 0;
    if (n > 60) x += (Math.min(n, 100) - 60) / 40;
    if (n > 100) x += (n - 100) / 20;
  }
  return Math.min(6, 1 + x);
}
function worstPu(w) {
  let best = null, bv = -1;
  for (const [k, v] of Object.entries(w ?? {})) if ((Number(v) || 0) > bv) { bv = Number(v) || 0; best = k; }
  return best;
}

export function carScore(car, kind) {
  const w = KIND_WEIGHTS[kind] ?? KIND_WEIGHTS.mixto;
  return car.power * w.power + (100 - car.drag) * w.drag + car.downforce * w.downforce + car.grip * w.grip + car.efficiency * w.efficiency;
}

/** Neumáticos. offset = ms respecto del medio; life = fracción de la carrera completa antes del "cliff". */
/**
 * Desgaste realista (input.features.tyre_wear): cada goma se gasta un % por vuelta según el compuesto (~2 % el medio),
 * el ritmo (atacar gasta más, cuidar menos), la temperatura de pista respecto de su ventana y el auto (I+D de neumáticos).
 * La vuelta pierde tiempo según el desgaste y, pasado ~70 %, se cae de golpe (y cerca del 90 % puede pinchar).
 */
const WEAR_BASE = { S: 2.7, M: 1.95, H: 1.4, I: 2.1, W: 1.6 };
const WEAR_MS = { S: 30, M: 26, H: 22, I: 24, W: 20 }; // ms por cada 1 % de desgaste
// input.features.wear_v2: más diferencia entre compuestos y el desgaste depende del largo de la vuelta
// (referencia: vuelta de 90 s; una de 1:50 gasta ~22 % más, una de 1:10 ~22 % menos).
const WEAR_V2 = { S: 3.0, M: 1.8, H: 1.1, I: 2.0, W: 1.5 };
const lapScaleOf = (input) => (input.features?.wear_v2 ? clamp((input.circuit?.base_lap_ms ?? 90000) / 90000, 0.6, 1.5) : null);
function wearPerLap(tyre, kind, trackC, wearF, extra = 1, lapScale = null) {
  if (lapScale != null) return wearPerLapV1(tyre, kind, trackC, wearF, extra) / (WEAR_BASE[tyre] ?? 2) * (WEAR_V2[tyre] ?? 2) * lapScale;
  return wearPerLapV1(tyre, kind, trackC, wearF, extra);
}
/**
 * input.features.race_v2: en carrera el desgaste va atado a la distancia de la carrera, igual que la estrategia
 * (el blando llega al bajón, ~70 %, al 30 % de la carrera; el medio al 50 % y el duro al 72 %), con los mismos
 * ajustes de ritmo, temperatura, auto y tandas largas que antes.
 */
function raceWearPerLap(tyre, kind, trackC, wearF, extra, L, circuit) {
  const life = tyreLifeOf(circuit, tyre) * Math.max(1, L);
  return (70 / life) * (wearPerLapV1(tyre, kind, trackC, wearF, extra) / (WEAR_BASE[tyre] ?? 2));
}
function wearPerLapV1(tyre, kind, trackC, wearF, extra = 1) {
  const kindMul = { push: 1.25, long: 1, cool: 0.55, out: 0.45, in: 0.5, race_push: 1.3, race_normal: 1, race_conserve: 0.7 }[kind] ?? 1;
  const win = TYRE_WINDOW[tyre];
  const temp = win == null ? 1 : 1 + Math.max(0, trackC - (win + 6)) * 0.03 + Math.max(0, (win - 10) - trackC) * 0.012;
  return (WEAR_BASE[tyre] ?? 2) * kindMul * temp * (0.75 + 0.5 * ((wearF - 0.7) / 0.6)) * extra;
}
const wearMs = (tyre, wear) => wear * (WEAR_MS[tyre] ?? 25) + (wear > 70 ? (wear - 70) * 90 : 0);
/** Un juego usado de `age` vueltas: desgaste estimado (para cuando se vuelve a poner) */
const usedWear = (tyre, age, lapScale = null) => Math.round(Math.max(0, age) * (lapScale != null ? (WEAR_V2[tyre] ?? 2) * lapScale : (WEAR_BASE[tyre] ?? 2)) * 0.9 * 10) / 10;
/** Desgaste de un juego usado al ponerlo. Con input.used_life = [mín, máx] (lo eligen los admins para una carrera)
 * todos los usados tienen entre mín y máx % de vida, fijo por piloto y juego (sin azar: se recalcula igual). */
function usedWearIn(input, tyre, age, id, L = null) {
  const ul = input.used_life;
  if (Array.isArray(ul) && age > 0) {
    const lo = clamp(Math.round(Number(ul[0]) || 0), 0, 100), hi = clamp(Math.round(Number(ul[1]) || lo), lo, 100);
    return 100 - (lo + ((id * 31 + age * 7 + tyre.charCodeAt(0)) % (hi - lo + 1)));
  }
  if (L && input.features?.race_v2) return Math.round(Math.max(0, age) * (70 / (tyreLifeOf(input.circuit, tyre) * Math.max(1, L))) * 0.9 * 10) / 10;
  return usedWear(tyre, age, lapScaleOf(input));
}

/** Vueltas típicas de cada goma en prácticas y qualy antes de caerse (las mismas que muestra el muro de boxes). */
const SESSION_LIFE = { S: 8, M: 13, H: 18, I: 12, W: 15 };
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
const KEY = { prep: 1, wx: 2, lap: 3, ot: 4, pit: 5, inc: 6, flag: 7, txt: 8, quali: 9, plan: 10, react: 11 };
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

// ───── Juegos de neumáticos por fin de semana (sólo si las entradas traen input.tyre_sets; si no, todo como antes)
// bag = { n: juegos nuevos por compuesto, u: vueltas de cada juego usado }. Se sale con uno nuevo si hay y se pidió
// uno nuevo; si no, con el usado más fresco; si no queda nada de ese compuesto, con el más parecido.
const SET_ORDER = { S: ['S', 'M', 'H'], M: ['M', 'H', 'S'], H: ['H', 'M', 'S'], I: ['I', 'W'], W: ['W', 'I'] };
function tyreBag(input, id) {
  if (!input.tyre_sets) return null;
  const n = input.tyre_sets[id] ?? input.tyre_sets.default ?? {};
  const u = input.tyre_used?.[id] ?? {};
  const bag = { n: {}, u: {} };
  for (const k of ['S', 'M', 'H', 'I', 'W']) { bag.n[k] = Math.max(0, Math.round(Number(n[k]) || 0)); bag.u[k] = (u[k] ?? []).map((x) => Math.max(0, Math.round(Number(x) || 0))); }
  // Límite de juegos NUEVOS que se pueden estrenar en esta sesión (como en la F1: cada sesión tiene su cupo)
  const cap = input.tyre_rules?.new_max;
  if (cap) { bag.cap = {}; bag.took = {}; for (const k of ['S', 'M', 'H', 'I', 'W']) { if (cap[k] != null) bag.cap[k] = Math.max(0, Math.round(Number(cap[k]) || 0)); bag.took[k] = 0; } }
  return bag;
}
const canNew = (bag, t) => !bag.cap || bag.cap[t] == null || bag.took[t] < bag.cap[t];
function newSet(bag, t) { bag.n[t] -= 1; if (bag.cap) bag.took[t] += 1; return { tyre: t, age: 0 }; }
function takeSet(bag, want, fresh) {
  const list = SET_ORDER[want] ?? [want];
  for (const t of list) {
    const used = bag.u[t];
    if (bag.n[t] > 0 && canNew(bag, t) && (fresh || !used.length)) return newSet(bag, t);
    if (used.length) { used.sort((a, b) => a - b); return { tyre: t, age: used.shift() }; }
  }
  // Con el cupo de nuevos agotado y sin usados parecidos: antes que quedarse sin gomas, estrena uno igual
  if (bag.cap) for (const t of list) if (bag.n[t] > 0) return newSet(bag, t);
  return { tyre: want, age: 0 }; // sin ningún juego parecido: caso extremo, el auto no se queda sin gomas
}
function returnSet(bag, tyre, age) {
  if (!bag || !tyre) return;
  if (age <= 0) { bag.n[tyre] += 1; if (bag.cap && bag.took[tyre] > 0) bag.took[tyre] -= 1; } else bag.u[tyre].push(age);
}
function bagLeft(c) {
  const n = { ...c.bag.n }, u = Object.fromEntries(Object.entries(c.bag.u).map(([k, v]) => [k, [...v]]));
  if (c.tyre) { if ((c.age ?? 0) <= 0) n[c.tyre] += 1; else u[c.tyre].push(c.age); }
  for (const k of Object.keys(u)) u[k].sort((a, b) => a - b);
  return { driver_id: c.id, new_left: n, used: u };
}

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
  // Auto del equipo y, si el jefe le puso mejoras/piezas distintas a cada auto, el de cada piloto (cars con driver_id)
  const carOf = Object.fromEntries((input.cars ?? []).filter((c) => c.driver_id == null).map((c) => [c.team_id, c]));
  const carOfDriver = Object.fromEntries((input.cars ?? []).filter((c) => c.driver_id != null).map((c) => [c.driver_id, c]));
  const setup = {};
  // luck_v2 (carreras nuevas): la mitad de azar por carrera (acierto de setup y forma del día), así pesan más la
  // valoración del piloto y el auto. Se sortea igual; sólo se achica el efecto.
  const luck = input.features?.luck_v2 ? 0.5 : 1;
  for (const t of [...new Set(input.drivers.map((d) => d.team_id))].sort((a, b) => a - b)) setup[t] = rng.n() * base * 0.0016 * luck;
  const cars = {};
  for (const d of [...input.drivers].sort((a, b) => a.id - b.id)) {
    const car = carOfDriver[d.id] ?? carOf[d.team_id] ?? { power: 50, drag: 50, downforce: 50, grip: 50, efficiency: 50, tyre_wear: 50, reliability: 50, pit_crew: 50 };
    const form = rng.n() * base * 0.0026 * luck;
    cars[d.id] = {
      id: d.id, name: d.name, team_id: d.team_id, team: teamName[d.team_id] ?? '', profile: driverProfile(d.rating), car,
      carDelta: (carScore(car, circuit.kind) - 50) * k.car + setup[d.team_id] + form + knowledge(input, d.id, base), wearF: 1.3 - (car.tyre_wear / 100) * 0.6,
      ...(input.prep?.[d.id] ? { prep: input.prep[d.id] } : {}),
    };
  }
  return { circuit, L, base, k, cars, sprint: !!input.race?.sprint, degScale: (circuit.real_laps || L) / L,
    weather: weatherTimeline(seed, input.weather ?? { air_c: 22, track_c: 32, wind_kmh: 5, wind_dir: 0, humidity: 50, rain_prob: 0 }, L), teamName };
}

/**
 * auto_brain_v1 — el automático que piensa. Con el modelo real de desgaste (el mismo con el que se corre) calcula cuánto
 * tarda en hacer las vueltas que faltan con cada combinación de juegos que LE QUEDAN: seguir con lo puesto y parar 0–3 veces,
 * o parar ahora. Reparte las vueltas entre los juegos de a una, siempre a la que menos cuesta (óptimo: el costo por vuelta
 * de una goma nunca baja). Usa sólo lo que ve un jefe en el muro: desgaste, juegos, clima de este momento y bandera.
 */
function bagSets(input, c, L) {
  const out = {};
  for (const t of DRY) out[t] = c.bag ? [...Array(Math.max(0, Math.min(4, c.bag.cap?.[t] != null ? Math.min(c.bag.n[t], c.bag.cap[t] - c.bag.took[t]) : c.bag.n[t]))).fill(0).map(() => ({ wear: 0 })),
    ...[...c.bag.u[t]].sort((a, b) => a - b).slice(0, 4).map((age) => ({ wear: usedWearIn(input, t, age, c.id, L), used: true }))] : Array(4).fill({ wear: 0 });
  return out;
}
const COMBOS = (() => { const r = [[]]; for (let a = 0; a < 3; a++) { r.push([a]); for (let b = a; b < 3; b++) { r.push([a, b]); for (let d = b; d < 3; d++) r.push([a, b, d]); } } return r; })();
/** cur: { tyre, wear } con el que sigue (null = para ahora / todavía no largó). Devuelve { cost, stints: [{ tyre, laps, used }] } o null. */
function bestRest(input, ctx, cc, { cur, left, sets, usedDry, stopMs, trackC, needTwo, noise }) {
  if (left <= 0) return { cost: 0, stints: [] };
  const L = ctx.L, rate = {}, temp = {};
  for (const t of DRY) {
    rate[t] = raceWearPerLap(t, 'race_normal', trackC, cc.wearF, prepF(cc, t), L, input.circuit);
    temp[t] = input.physics?.tyre ? Math.max(0, Math.abs(trackC - TYRE_WINDOW[t]) - 8) * 35 : 0;
  }
  // Pasado el 82 % se suma el riesgo de pincharse (perder la carrera cuesta mucho más que unos segundos)
  const lapCost = (t, w) => TYRES[t].offset + temp[t] + wearMs(t, w) + (w > 82 ? (w - 82) * 900 : 0);
  let best = null;
  for (const combo of COMBOS) {
    const stints = cur ? [{ tyre: cur.tyre, wear: cur.wear, laps: 0 }] : [];
    const n = {}; let ok = true;
    for (const k of combo) { const t = DRY[k], set = sets[t][n[t] ?? 0]; n[t] = (n[t] ?? 0) + 1; if (!set) { ok = false; break; } stints.push({ tyre: t, wear: set.wear, laps: 0, ...(set.used ? { used: true } : {}) }); }
    if (!ok || !stints.length || stints.length > left) continue;
    if (needTwo && new Set([...usedDry, ...stints.map((x) => x.tyre)]).size < 2) continue;
    let cost = (stints.length - 1) * stopMs + (noise ? noise(combo) : 0);
    for (const x of stints) { cost += lapCost(x.tyre, x.wear); x.laps = 1; }
    for (let i = stints.length; i < left; i++) {
      let bi = 0, bc = Infinity;
      for (let j = 0; j < stints.length; j++) { const x = stints[j], c = lapCost(x.tyre, x.wear + x.laps * rate[x.tyre]); if (c < bc) { bc = c; bi = j; } }
      stints[bi].laps += 1; cost += bc;
    }
    if (!best || cost < best.cost) best = { cost, stints };
  }
  return best;
}
/** De tramos por cantidad de vueltas a un plan del motor (until = vuelta en la que termina cada uno). */
const toPlan = (stints, from) => { let u = from; return stints.map((x) => ({ tyre: x.tyre, until: (u += x.laps), ...(x.used ? { set: 'used' } : {}) })); };

function autoPlan(seed, c, ctx, input) {
  const L = ctx.L;
  const custom = (input.custom_strategies ?? []).find((x) => x.driver_id === c.id);
  // sprint_strat_v1: en la sprint también vale la estrategia del jefe (puede ser sin paradas); si no armó, medio de punta a punta
  if (ctx.sprint) {
    if (input.features?.sprint_strat_v1 && custom && DRY.includes(custom.start) && !custom.stops?.length) return [{ tyre: custom.start, until: L, ...(custom.start_set === 'used' ? { set: 'used' } : {}) }];
    if (!input.features?.sprint_strat_v1 || !(custom?.stops?.length || (input.strategies ?? []).some((x) => x.driver_id === c.id))) { if (!input.features?.auto_brain_v1) return [{ tyre: 'M', until: L }]; }
  }
  if (custom?.stops?.length) {
    // set: 'used' = el jefe eligió un juego usado para ese stint (si no, nuevo). Sólo viene en estrategias armadas con esa opción.
    const stints = []; let tyre = custom.start, set = custom.start_set, prev = 0;
    const st = (t, until, k) => ({ tyre: t, until, ...(k === 'used' ? { set: 'used' } : {}) });
    for (const s of custom.stops) { const until = Math.min(L - 1, Math.max(prev + 1, Math.round(L * s.pct))); stints.push(st(tyre, until, set)); tyre = s.tyre; set = s.set; prev = until; }
    stints.push(st(tyre, L, set));
    return stints;
  }
  const chosen = (input.strategies ?? []).find((x) => x.driver_id === c.id)?.plan;
  if (chosen && PLANS[chosen]) return PLANS[chosen].map(([tyre, until]) => ({ tyre, until: Math.round(L * until) }));
  const rng = rngFor(seed, KEY.plan, c.id);
  if (input.features?.auto_brain_v1) {
    const w = ctx.weather[0], bag = tyreBag(input, c.id);
    const b = bestRest(input, ctx, c, { cur: null, left: L, sets: bagSets(input, { id: c.id, bag }, L), usedDry: [], stopMs: ctx.circuit.pit_loss_ms + 2900, trackC: w.track_c,
      needTwo: !ctx.sprint, noise: () => rng.n() * 1200 }); // cada ingeniero ve la carrera un poco distinta: no van todos igual
    if (b) return toPlan(rng.chance(0.5) ? b.stints : [...b.stints].reverse(), 0);
  }
  const cost = (plan) => {
    let total = 0, from = 0;
    plan.forEach(([t, until], i) => {
      const to = Math.round(L * until), life = tyreLifeOf(ctx.circuit, t) * L;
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

function initRace(input, seed) {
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
    // Con driver_id la sanción es sólo para ese auto (unidad de potencia cambiada); sin él, para los dos del equipo
    for (const id of ids.filter((x) => ctx.cars[x].team_id === pen.team_id && (pen.driver_id == null || pen.driver_id === x))) {
      const i = grid.indexOf(id); if (i < 0) continue;
      grid = [...grid.slice(0, i), ...grid.slice(i + 1)]; grid.splice(Math.min(grid.length, i + pen.places), 0, id);
    }
  }
  // pit_start_v1: los que rompieron el parc fermé (o se pasaron de componentes en el finde) largan desde la calle de boxes
  const pits = input.features?.pit_start_v1 ? (input.pit_start ?? []).map((x) => x.driver_id) : [];
  if (pits.length) grid = [...grid.filter((id) => !pits.includes(id)), ...grid.filter((id) => pits.includes(id))];
  const cars = {};
  // react_v1 (carreras nuevas): tiempo de reacción en la largada, con su propio azar (no cambia el resto de la carrera).
  // Mejor piloto, mejor reacción en promedio: ~0,20 s los buenos, ~0,30 s los flojos, entre 0,15 y 0,45 s.
  const rr = input.features?.react_v1 ? rngFor(seed, KEY.react) : null;
  grid.forEach((id, i) => {
    const c = ctx.cars[id];
    const plan = autoPlan(seed, c, ctx, input);
    const bag = tyreBag(input, id);
    const wetStart = bestTyreFor(ctx.weather[0].wet);
    const first = bag ? takeSet(bag, wetStart ?? plan[0].tyre, !(plan[0].set === 'used' && !wetStart)) : null;
    const tyre = first ? first.tyre : bestTyreFor(ctx.weather[0].wet) ?? plan[0].tyre;
    cars[id] = { id, grid: i + 1, laps: 0, sec: 0, tStart: i * 260, tEnd: null, lapStart: i * 260, secMs: [0, 0, 0],
      tyre, age: first ? first.age : 0, used: [tyre], ...(bag ? { bag } : {}), pits: 0, plan, stint: 0, pitThisLap: null, out: false, outLap: null, reason: null,
      penMs: 0, warnings: 0, damage: 0, best: null, stuck: 0, rainCall: 0, done: false, finalT: null, pace: 'normal',
      ...(input.features?.tyre_wear && (Array.isArray(input.used_life) || input.features?.race_v2) && first?.age > 0 ? { wear: usedWearIn(input, tyre, first.age, id, ctx.L) } : {}) };
    if (rr) cars[id].react = Math.round(clamp(0.33 - (c.profile.pace - 50) * 0.0026 + rr.n() * 0.035, 0.15, 0.45) * 1000) / 1000;
    if (pits.includes(id)) { cars[id].pitStart = true; delete cars[id].react; }
  });
  return { v: 9, L: ctx.L, t: 0, seq: 0, grid, cars, flag: { kind: 'verde', untilLap: 0, since: 0 }, red: false,
    fastest: { ms: null, id: null, lap: 0 }, secLast: [null, null, null], cross: {}, leaderLap: 0, finishT: null,
    wxLap: 0, done: false, results: null };
}

// ───────────────────────── Decisiones de los jefes ─────────────────────────
// Registro: [{ id, t, driver_id, kind, value }] ordenado por (t, id). Vale desde el sector que empieza en t o después.
/**
 * Tandas largas de las prácticas: cuantas más vueltas de tanda larga hizo el piloto con un compuesto en el finde,
 * mejor conoce cómo se gasta y lo cuida en carrera (hasta −12% de degradación con 12 vueltas o más de datos).
 * Sólo si la carrera trae input.prep; si no, factor 1 (igual que siempre).
 */
/**
 * Conocimiento de pista (input.practice = vueltas cronometradas de cada piloto en las prácticas del finde):
 * en la clasificación y la carrera, hasta 0,2 % más rápido por vuelta con 40 vueltas o más. Sin el dato, 0.
 */
function knowledge(input, id, base) {
  if (!input.practice) return 0;
  const n = Number(input.practice[id]) || 0;
  return base * 0.002 * Math.min(1, n / 40);
}

function prepF(cc, tyre) {
  if (!cc.prep) return 1;
  const n = Number(cc.prep[tyre]) || 0;
  return 1 - 0.12 * Math.min(1, n / 12);
}

function activeDecisions(decisions, id, t) {
  const mine = (decisions ?? []).filter((d) => d.driver_id === id && d.t <= t);
  let box = null, pace = null, plan = null, boxT = -1, manual = false, go = null, goT = -1, ers = null, defend = null, retire = null;
  for (const d of mine) {
    if (d.kind === 'auto') { box = null; pace = null; plan = null; manual = false; go = null; ers = null; defend = null; retire = null; continue; }
    if (d.kind === 'manual') manual = true;
    if (d.kind === 'box') { box = d.value ?? {}; boxT = d.t; }
    if (d.kind === 'cancel_box') { box = null; }
    if (d.kind === 'pace') pace = d.value;
    if (d.kind === 'plan') plan = d.value;
    if (d.kind === 'go') { go = d.value ?? {}; goT = d.t; }
    if (d.kind === 'ers') ers = ['recharge', 'balanced', 'attack'].includes(d.value) ? d.value : null;
    if (d.kind === 'defend') defend = { for: Number(d.value?.for) || null, t: d.t };
    if (d.kind === 'retire') retire = { t: d.t };
  }
  return { box, boxT, pace, plan, manual, go, goT, ers, defend, retire };
}

// ───────────────────────── Avance ─────────────────────────

/**
 * Avanza la carrera hasta `horizon` (ms desde la largada). Devuelve lo nuevo (vueltas, eventos, clima)
 * y deja `state` listo para seguir. Todo lo devuelto ocurrió en t <= horizon.
 */
function advanceRace(state, input, seed, decisions, horizon, ctxSeed = seed) {
  const ctx = context(input, ctxSeed);
  const out = { laps: [], events: [], weather: [] };
  if (state.done) return out;
  const S = state;
  const ev = (t, lap, kind, text, extra = {}) => { out.events.push({ seq: S.seq++, t: Math.max(0, Math.round(t)), lap, kind, text, ...extra }); };
  if (S.seq === 0 && horizon >= 0) {
    ev(0, 1, 'start', `¡Luces apagadas y arranca el ${input.race.name}! ${ctx.cars[S.grid[0]]?.name ?? 'El primero'} larga desde la pole.`);
    // Análisis de largada: los tres más rápidos en reaccionar y el más lento (react_v1)
    const re = Object.values(S.cars).filter((c) => c.react != null).sort((a, b) => a.react - b.react);
    if (re.length) {
      const nm = (c) => ctx.cars[c.id].name, f = (x) => x.toFixed(3).replace('.', ',');
      const top = re.slice(0, 3), worst = re.at(-1);
      ev(1200, 1, 'reaction', `⏱️ Reacción en la largada: ${top.map((c) => `${nm(c)} ${f(c.react)} s`).join(' · ')}. El más lento: ${nm(worst)} ${f(worst.react)} s.`,
        { drivers: [...top.map((c) => c.id), worst.id], reactions: Object.fromEntries(re.map((c) => [c.id, c.react])) });
    }
    for (const pen of input.grid_penalties ?? []) {
      const who = pen.driver_id != null && ctx.cars[pen.driver_id] ? ctx.cars[pen.driver_id].name : (ctx.teamName[pen.team_id] ?? 'Un equipo');
      ev(0, 1, 'penalty', `🟨 ${who} larga con ${pen.places} lugares de penalización${pen.reason ? ` (${pen.reason})` : ''}.`, pen.driver_id != null ? { drivers: [pen.driver_id] } : {});
    }
    for (const x of input.features?.pit_start_v1 ? input.pit_start ?? [] : []) {
      if (ctx.cars[x.driver_id]) ev(0, 1, 'penalty', `🚧 ${ctx.cars[x.driver_id].name} larga desde la calle de boxes${x.reason ? ` (${x.reason})` : ''}.`, { drivers: [x.driver_id] });
    }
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
    // Bandera roja de dirección de carrera (los admins), si la carrera la admite
    if (input.features?.red_flags && next) {
      const rd = (decisions ?? []).find((d) => d.kind === 'red' && d.t > (S.lastRedDec ?? -1));
      if (rd && rd.t <= next.t && rd.t <= horizon) { S.lastRedDec = rd.t; raceRed(rd.t, Math.max(1, S.leaderLap), ' por decisión de dirección de carrera', Number(rd.value?.minutes) || 10); continue; }
    }
    // orders_v2: una orden de ritmo/ERS que llega a mitad de sector se aplica desde ese instante
    // (el resto del sector se recalcula con el nuevo ritmo; determinista: la decisión lleva su hora)
    if (input.features?.orders_v2 && next) {
      let decEv = null;
      for (const c of running()) {
        if (c.tEnd === null) continue;
        const d = (decisions ?? []).filter((x) => x.driver_id === c.id && (x.kind === 'pace' || x.kind === 'ers') && x.t > c.tStart && x.t < c.tEnd && x.t > (c.lastPaceT ?? -1)).sort((a, b) => a.t - b.t)[0];
        if (d && d.t <= horizon && (!decEv || d.t < decEv.t)) decEv = { c, t: d.t, d };
        // box_v2: "Cancelar parada" vale hasta que el auto dobla hacia los boxes, aunque ya esté en el último sector
        const pit = c.pitThisLap;
        if (pit?.undo) {
          const x = (decisions ?? []).filter((q) => q.driver_id === c.id && q.kind === 'cancel_box' && q.t > c.tStart && q.t > pit.boxT && q.t < c.tEnd - pit.extra).sort((a, b) => a.t - b.t)[0];
          if (x && x.t <= horizon && (!decEv || x.t < decEv.t)) decEv = { c, t: x.t, d: x };
        }
      }
      if (decEv && decEv.t < next.t) { if (decEv.d.kind === 'cancel_box') cancelPit(decEv.c, decEv.t); else applyPaceDec(decEv); continue; }
    }
    if (!next || next.t > horizon) break;
    const st = next.c, cc = ctx.cars[st.id];
    if (!next.isEnd) startSector(st, cc); else endSector(st, cc);
    if (!running().length) { finish(); break; }
  }
  S.t = Math.max(S.t, Math.min(horizon, S.done ? S.finishT ?? horizon : horizon));
  return out;

  // orders_v2: aplica una orden de ritmo/ERS a mitad de sector, recalculando sólo el resto del sector
  function applyPaceDec({ c: st, t, d }) {
    const s = st.sec, span = Math.max(1, st.tEnd - st.tStart), frac = Math.max(0, Math.min(1, (st.tEnd - t) / span));
    const decNow = activeDecisions(decisions, st.id, t);
    if (d.kind === 'pace') {
      const f = (p) => p === 'push' ? -260 : p === 'conserve' ? 320 : 0;
      const old = st.sectorPace ?? st.pace ?? 'normal', nw = decNow.pace ?? 'normal';
      st.tEnd += Math.round((f(nw) - f(old)) * SECTOR_SPLIT[s] * frac);
      st.sectorPace = nw; st.pace = nw;
    } else if (S.flag.kind === 'verde' && input.physics?.ers) {
      const f = (e) => e === 'attack' ? -350 : e === 'recharge' ? 250 : 0;
      const old = st.sectorErs ?? 'balanced', use = (e) => (e === 'attack' ? -6 : e === 'recharge' ? 5 : 0);
      let nw = decNow.ers ?? 'balanced';
      if (nw === 'attack' && (st.bat ?? 100) <= 0) nw = 'balanced'; // sin batería no hay ataque
      if (st.bat !== undefined) st.bat = clamp(st.bat + (use(nw) - use(old)) * frac, 0, 100); // lo que queda del sector se gasta o se carga con el modo nuevo
      st.tEnd += Math.round((f(nw) - f(old)) * SECTOR_SPLIT[s] * frac);
      st.sectorErs = nw; st.ers = nw;
    }
    st.lastPaceT = d.t;
    if (st.tEnd < t + 1000) st.tEnd = t + 1000;
  }

  // box_v2: deshace una parada ya calculada (tiempo, sanción cumplida y avisos) porque el jefe la canceló a tiempo
  function cancelPit(st, t) {
    const pit = st.pitThisLap, u = pit.undo, team = ctx.cars[st.id].team_id, s = st.sec;
    st.tEnd = Math.max(t + 1, st.tEnd - pit.extra);
    st.penMs = u.penMs; st.penPend = u.penPend;
    st.pend = st.pend.filter((_, i) => i < u.from || i >= u.to);
    if (S.box && S.box[team] === u.boxSet) S.box[team] = u.box;
    st.usedBoxT = pit.boxT; st.pitThisLap = null;
    for (const ref of [S.secLast[s], S.secLastLap?.[`${s}:${st.laps}`]]) if (ref?.id === st.id) ref.tEnd = st.tEnd;
  }

  // ¿Hay una orden de boxes por cumplir? box_v2: la que llega mientras está parando (o antes de que el jefe lo vea en la
  // transmisión, que va 13 s atrasada) es la MISMA parada, salvo que confirme que quiere otra (`again`)
  function boxDue(st, dec) {
    if (!dec.box || dec.boxT === st.usedBoxT) return false;
    if (input.features?.box_v2 && st.lastPitT != null && dec.boxT <= st.lastPitT + 15000 && !dec.box.again) { st.usedBoxT = dec.boxT; return false; }
    return true;
  }

  // Órdenes de equipo (input.features.team_orders): "dejá pasar a tu compañero". La orden vale dos vueltas;
  // el de adelante levanta lo justo para que el compañero (que viene a menos de 2,5 s y sin autos en el medio) pase.
  function letPassOrder(st, t0, lap) {
    if (!input.features?.team_orders) return null;
    const d = (decisions ?? []).filter((x) => x.driver_id === st.id && x.kind === 'let_pass' && x.t <= t0).pop();
    if (!d) return null;
    S.lp = S.lp ?? {};
    const key = st.id + ':' + d.t;
    const o = (S.lp[key] ??= { giver: st.id, mate: Number(d.value?.for), from: lap, lifts: 0, done: false });
    if (o.done) return null;
    const m = S.cars[o.mate];
    if (!m || m.out || m.done || ctx.cars[o.mate]?.team_id !== ctx.cars[st.id].team_id || lap > o.from + 2) {
      o.done = true;
      if (m && !m.out) st.pend.push(['radio', `📻 ${ctx.cars[st.id].name} no pudo dejar pasar a ${ctx.cars[o.mate].name}: no estaba lo bastante cerca.`, [st.id, o.mate]]);
      return null;
    }
    return o;
  }

  // auto_brain_v1: ¿conviene parar en esta vuelta? Compara parar ahora (con Safety Car cuesta menos de la mitad) contra seguir
  // con lo puesto y parar cuando toque. Devuelve { gain (ms a favor de parar ya), stints } con el plan para lo que falta.
  function thinkPit(st, cc, lap, w, lossNow) {
    const left = L - lap; if (left <= 0) return null;
    const usedDry = st.used, o = { left, sets: bagSets(input, st, L), usedDry, stopMs: ctx.circuit.pit_loss_ms + 2900, trackC: w.track_c, needTwo: !ctx.sprint };
    const now = bestRest(input, ctx, cc, { ...o, cur: null });
    if (!now) return null;
    if (!DRY.includes(st.tyre) || st.limp) return { gain: Infinity, stints: now.stints };
    const stay = bestRest(input, ctx, cc, { ...o, cur: { tyre: st.tyre, wear: (st.wear ?? 0) + (st.wearX ?? 0) * 2 } });
    return { gain: stay ? stay.cost - now.cost - lossNow : Infinity, stints: now.stints };
  }
  function setRest(st, lap, stints, inc) { st.plan = [...st.plan.slice(0, st.stint), ...(inc ? [{ ...(st.plan[st.stint] ?? { tyre: st.tyre }), until: lap }] : []), ...toPlan(stints, lap)]; }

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
    if (dec.plan && Array.isArray(dec.plan.stints) && dec.plan.stints.length) st.plan = dec.plan.stints.map((x) => ({ tyre: x.tyre, until: Math.min(L, Math.max(1, Math.round(x.until))), ...(x.set === 'used' ? { set: 'used' } : {}) }));
    st.pace = dec.pace ?? 'normal';
    if (input.features?.race_v2) st.man = !!dec.manual;
    // Radios de equipo y defensa agresiva (sólo carreras creadas con esas opciones; sin ellas, igual que siempre)
    if (input.features?.team_radios) {
      S.radioSeen ??= {};
      const radios = (decisions ?? []).filter((d) => d.driver_id === st.id && (d.kind === 'radio' || d.kind === 'pilot_radio') && d.t <= t0 && !S.radioSeen[d.id ?? st.id + ':' + d.t])
        .sort((x, y) => (x.t - y.t) || ((x.id ?? 0) - (y.id ?? 0)));
      for (const d of radios) {
        S.radioSeen[d.id ?? st.id + ':' + d.t] = 1;
        const txt = String(d.value?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 180);
        if (txt) ev(t0, lap, 'radio', `📻 ${cc.name}: ${txt}`, { drivers: [st.id] });
      }
    }
    if (input.features?.defend_v2 && dec.defend && dec.defend.t !== st.defT) {
      st.defT = dec.defend.t; st.defFor = dec.defend.for; st.defUntil = lap * 3 + s + 6; // dos vueltas
      ev(t0, lap, 'radio', `📻 ${cc.name} defiende la posición con todo. Orden del jefe de equipo.`, { drivers: dec.defend.for ? [st.id, dec.defend.for] : [st.id] });
    }
    const rng = rngFor(seed, KEY.lap, st.id, lap, s);
    const p = cc.profile;
    const fuel = (1 - (lap - 1) / L) * (2600 - cc.car.efficiency * 6);
    const life = tyreLifeOf(ctx.circuit, st.tyre) * L;
    const paceDeg = st.pace === 'push' ? 1.4 : st.pace === 'conserve' ? 0.65 : 1;
    const tw = input.features?.tyre_wear;
    const degMs = tw ? wearMs(st.tyre, (st.wear ?? 0) + (st.wearX ?? 0) * 2) : TYRES[st.tyre].deg * ctx.degScale * cc.wearF * paceDeg * (st.age + (st.wearX ?? 0)) * (1 + (w.track_c - 30) * 0.012) * prepF(cc, st.tyre);
    const cliff = tw ? 0 : st.age > life ? (st.age - life) * 380 * cc.wearF : 0;
    let lapMs = ctx.base - cc.carDelta - (p.pace - 70) * ctx.k.driver + fuel + TYRES[st.tyre].offset + degMs + cliff
      + wetPenalty(st.tyre, w.wet) + w.wet * 6500 + st.damage + (st.pace === 'push' ? -260 : st.pace === 'conserve' ? 320 : 0);
    let t = lapMs * SECTOR_SPLIT[s] + rng.n() * ctx.k.sigma * (1.5 - p.consistency / 100) * (lap === 1 ? 2.6 : 1) * 0.58;
    if (lap === 1 && s === 0) t += 2200 + (st.grid - 1) * 55 + (st.react != null ? (st.react - 0.25) * 1800 : 0) + (st.pitStart ? 7000 : 0); // desde boxes sale cuando pasó el último; reacción: 0,1 s tarde ≈ 0,18 s perdidos
    // ── Física (sólo si las entradas de la sesión la traen: input.physics; si no, igual que antes)
    const ph = input.physics;
    st.drs = false;
    if (ph) {
      const prevCar = S.secLast[s];
      const gapAhead = prevCar && prevCar.id !== st.id && !S.cars[prevCar.id].out && prevCar.tStart != null ? t0 - prevCar.tStart : null;
      const close = flag === 'verde' && gapAhead !== null && gapAhead >= 0 && gapAhead < 1000;
      let dMs = 0;
      // Neumático fuera de su ventana de temperatura: menos grip y, si está muy caliente, más desgaste
      if (ph.tyre && DRY.includes(st.tyre)) {
        const off = w.track_c - TYRE_WINDOW[st.tyre];
        dMs += Math.max(0, Math.abs(off) - 8) * 35 * SECTOR_SPLIT[s];
        if (off > 8) st.wearX = Math.round(((st.wearX ?? 0) + (off - 8) * 0.004) * 1000) / 1000;
      }
      // Frenos calientes: fade y, al límite, falla
      if (ph.brakes) {
        if (st.brk === undefined) st.brk = 30;
        if (st.brk > 70) dMs += (st.brk - 70) * 25 * SECTOR_SPLIT[s];
      }
      // ERS: ataque gasta batería y gana tiempo; recarga al revés. En automático decide la IA.
      if (ph.ers) {
        if (st.bat === undefined) st.bat = 100;
        let mode = dec.ers;
        if (!mode) {
          if (input.features?.orders_v2 && !dec.manual) {
            // Automático que varía: ataca en recta/push/pegado, recarga en frenadas y cuidando.
            if (st.bat <= 8 || st.pace === 'conserve') mode = 'recharge';
            else if (s === 0 && st.bat > 35) mode = 'attack';
            else if (close && st.bat > 25) mode = 'attack';
            else if (st.pace === 'push' && st.bat > 45) mode = 'attack';
            else if (s === 2 && st.bat < 75) mode = 'recharge';
            else mode = 'balanced';
          } else mode = dec.manual ? 'balanced' : close && st.bat > 40 ? 'attack' : st.bat < 25 ? 'recharge' : 'balanced';
        }
        if (mode === 'attack' && st.bat <= 0) mode = 'balanced';
        st.ers = mode;
        if (flag === 'verde') {
          dMs += (mode === 'attack' ? -350 : mode === 'recharge' ? 250 : 0) * SECTOR_SPLIT[s];
          st.bat = clamp(st.bat + (mode === 'attack' ? -6 : mode === 'recharge' ? 5 : 0), 0, 100);
        } else st.bat = clamp(st.bat + 4, 0, 100);
      }
      // Evolución de pista: más goma en la línea, más rápido (se lava con lluvia)
      if (ph.evo) dMs -= Math.min(S.rubber ?? 0, 30) * 22 * SECTOR_SPLIT[s];
      // DRS (regla del segundo en la detección) y aire sucio / rebufo
      const rv1 = input.features?.realism_v1;
      if (rv1 && close && w.wet < 0.2) {
        // realism_v1: DRS sólo desde la vuelta 3 y dos vueltas después de cada relargada. Si el de adelante también
        // tiene DRS (tren de DRS), la ventaja casi se anula. El aire sucio depende de cuán pegado va y de la pista:
        // en los circuitos lentos y de curvas (más carga) se pierde más y se recalientan más las gomas.
        const z = input.circuit.drs_zones ?? 1, zones = Array.isArray(z) ? z.length : Number(z) || 0;
        const aSt = S.cars[prevCar.id];
        if (ph.drs && s === 0 && lap >= Math.max(3, S.drsFrom ?? 3) && zones > 0) {
          st.drs = true; st.drsTrain = !!aSt.drs && aSt.laps === st.laps;
          dMs -= (st.drsTrain ? 60 : 180) * zones;
        }
        if (ph.dirty) {
          const near = clamp((1000 - gapAhead) / 1000, 0, 1);
          const kind = ctx.circuit.kind, load = kind === 'lento' ? 1.35 : kind === 'velocidad' ? 0.8 : 1;
          if (s === 1 || s === 2) {
            dMs += Math.round((s === 1 ? 170 : 90) * (0.4 + 0.6 * near) * load);
            st.wearX = Math.round(((st.wearX ?? 0) + (s === 1 ? 0.18 : 0.08) * load * (0.5 + near)) * 1000) / 1000;
          } else if (!st.drs) dMs -= Math.round(90 * (0.5 + 0.5 * near));
        }
      } else if (close && w.wet < 0.2) {
        const z = input.circuit.drs_zones ?? 1, zones = Array.isArray(z) ? z.length : Number(z) || 0;
        if (ph.drs && s === 0 && lap > 2 && zones > 0) { st.drs = true; dMs -= 180 * zones; }
        if (ph.dirty) {
          if (s === 1) { dMs += 140; st.wearX = Math.round(((st.wearX ?? 0) + 0.15) * 1000) / 1000; }
          else if (s === 0 && !st.drs) dMs -= 70;
        }
      }
      t += dMs;
    }
    st.note = null; st.pend = [];
    if (flag === 'verde') {
      let errMul = st.pace === 'push' ? (input.features?.orders_v2 ? 2.0 : 1.4) : 1;
      // realism_v1: más errores con presión (lo vienen atacando de cerca), con gomas gastadas y en el final
      if (input.features?.realism_v1) {
        if (st.press != null && lap * 3 + s <= st.press) errMul *= 1.9;
        const wr = tw ? (st.wear ?? 0) : (st.age / Math.max(1, life)) * 70;
        if (wr > 65) errMul *= 1 + (wr - 65) / 35;
        if (lap > L - 5) errMul *= 1.25;
      }
      if (rng.chance(p.errorRate * errMul * (1 + 3 * w.wet) * (lap === 1 ? 2.5 : 1) / 3)) {
        const r = rng.u();
        if (r < 0.62) { t += 900 + rng.u() * 2600; st.note = 'error'; }
        else if (r < 0.9) { t += 5500 + rng.u() * 7000; st.note = 'spin'; }
        else st.note = 'crash';
      } else if (rng.chance((0.006 + w.wet * 0.01) / 3)) st.note = 'limits';
      // realism_v1: bloqueo en la frenada (azar aparte): pierde poco pero le queda un plano en la goma (se gasta más).
      // Más con presión, empujando, con lluvia y con la goma gastada.
      if (!st.note && input.features?.realism_v1 && rngFor(seed, KEY.inc, st.id, lap, s + 60).chance(0.0035 * errMul * (1 + 2 * w.wet) * (lap === 1 ? 2 : 1) * (130 - p.consistency) / 60)) {
        t += 300 + rngFor(seed, KEY.inc, st.id, lap, s + 61).u() * 700; st.note = 'lockup';
        st.wearX = Math.round(((st.wearX ?? 0) + 1.5) * 1000) / 1000;
      }
    }
    // pu_wear_v1: un componente de la unidad de potencia gastado (más de 60 %) rompe más seguido
    const puMul = input.features?.pu_wear_v1 ? puRiskMul(input.pu_wear?.[st.id]) : 1;
    if (!st.note && rng.chance((0.018 + (100 - cc.car.reliability) * 0.0006) / L / 3 * puMul)) {
      st.note = 'failure';
      if (puMul > 1 && rngFor(seed, KEY.inc, st.id, lap, s + 90).chance((puMul - 1) / puMul)) st.puPart = worstPu(input.pu_wear?.[st.id]);
    }
    if (!st.note && ph?.brakes && st.brk > 85 && rngFor(seed, KEY.flag, st.id, lap, s + 20).chance((st.brk - 85) * 0.002)) { st.note = 'failure'; st.brakeFail = true; }
    // Pinchazos (input.features.punctures): con la goma pasada de su vida útil, cada sector puede pinchar.
    // Si llega a boxes despacio cambia y sigue; si no llega, abandona.
    if (input.features?.punctures && st.limp) t += SECTOR_SPLIT[s] * ctx.base * 0.55;
    else if (input.features?.punctures && !st.note && (tw ? (st.wear ?? 0) > 88 : st.age > life)) {
      const pr = rngFor(seed, KEY.inc, st.id, lap, s + 40);
      if (pr.chance(Math.min(0.3, 0.02 * (tw ? ((st.wear ?? 0) - 88) / 2 : st.age - life)))) {
        if (pr.chance(0.75)) { st.limp = true; t += SECTOR_SPLIT[s] * ctx.base * 0.7; st.pend.push(['incident', `💥 ¡Pinchazo de ${cc.name}! Vuelve despacio a boxes con la goma destrozada.`, [st.id]]); }
        else { st.note = 'failure'; st.punctOut = true; }
      }
    }
    if (flag === 'SC' || flag === 'VSC') t = Math.max(t, ctx.base * (flag === 'SC' ? 1.38 : 1.3) * SECTOR_SPLIT[s]);
    // El de adelante levanta para que pase el compañero (sólo con bandera verde y si el compañero viene justo atrás)
    const lpo = flag === 'verde' && !st.note ? letPassOrder(st, t0, lap) : null;
    if (lpo && lpo.lifts < 3 && !st.pitThisLap) {
      const m = S.cars[lpo.mate];
      const arrive = m.tEnd ?? m.tStart;
      const P = st.laps * 3 + s, mP = m.laps * 3 + m.sec + (m.tEnd !== null ? 1 : 0);
      // Nadie en el medio: ningún otro auto llega a este punto entre los dos
      const between = mP === P && arrive != null && running().some((o) => o.id !== st.id && o.id !== m.id
        && o.laps * 3 + o.sec + (o.tEnd !== null ? 1 : 0) === P && (o.tEnd ?? o.tStart) <= arrive);
      if (mP === P && !between && arrive != null && arrive - t0 >= 0 && arrive - t0 < 2500 && !m.pitThisLap) {
        t += arrive - t0 + 450; lpo.lifts += 1;
        if (lpo.lifts === 1) st.pend.push(['radio', `📻 «${cc.name}, dejá pasar a ${ctx.cars[lpo.mate].name}». Orden de equipo.`, [st.id, lpo.mate]]);
      }
    }

    // Boxes: se decide al empezar el último sector (vuelta de entrada)
    if (s === 2 && !st.note?.match(/crash|failure/) && lap < L) {
      let want = null, brain = null;
      const think = input.features?.auto_brain_v1 && !dec.manual;
      const need = bestTyreFor(w.wet), due = boxDue(st, dec);
      if (st.limp) want = (due ? dec.box.tyre : null) ?? need ?? (DRY.includes(st.tyre) ? st.tyre : 'M'); // pinchado: entra sí o sí
      else if (due) want = dec.box.tyre ?? need ?? nextDry(st);
      else if (dec.manual) want = null; // "Lo decido yo": la IA no para por su cuenta
      else if (need && st.tyre !== need && (DRY.includes(st.tyre) || (need === 'W' && st.tyre === 'I'))) {
        st.rainCall += 1;
        if (st.rainCall >= 2 || rngFor(seed, KEY.pit, st.id, lap).chance(0.35 + cc.car.pit_crew / 200)) want = need;
      } else if (!need && !DRY.includes(st.tyre)) want = w.wet < 0.08 ? (lap > L * 0.6 ? 'S' : 'M') : null;
      else if (!need && (!ctx.sprint || input.features?.sprint_strat_v1)) {
        const nextStint = st.plan[st.stint + 1];
        const wearNow = (st.wear ?? 0) + (st.wearX ?? 0) * 2;
        if (think && (S.flag.kind !== 'verde' || (wearNow > 70 && !nextStint)) && st.lastPitLap !== lap - 1) {
          // Safety Car (o goma terminada sin parada prevista): se rehace la cuenta. Con el pelotón junto parar cuesta lugares, y si
          // el compañero ya entra en esta vuelta hay que esperar atrás: tiene que ganar claramente.
          const mate = running().some((o) => o.id !== st.id && ctx.cars[o.id].team_id === cc.team_id && o.pitThisLap);
          const mul = S.flag.kind === 'SC' ? 0.45 : S.flag.kind === 'VSC' ? 0.65 : 1;
          const b = thinkPit(st, cc, lap, w, ctx.circuit.pit_loss_ms * mul + 2900);
          if (b && b.gain > (mate ? 2500 : 0)) { brain = b; want = b.stints[0].tyre; }
        }
        if (!want && nextStint) {
          const target = st.plan[st.stint].until;
          const cheap = !think && S.flag.kind !== 'verde' && lap >= target - 4;
          const undercut = st.stuck >= 3 && lap >= target - 2 && lap >= 3 && rngFor(seed, KEY.pit, st.id, lap, 1).chance(0.4);
          if (lap >= target || cheap || undercut || (tw ? (st.wear ?? 0) > 72 : st.age > life + 2)) want = nextStint.tyre;
        }
        if (!want && !ctx.sprint && lap === L - 2 && st.used.length === 1 && DRY.includes(st.tyre) && w.wet < 0.08) want = DRY.find((x) => x !== st.tyre && x !== 'H') ?? 'M';
      }
      // Pinchado o vuelta a la goma de seco: el automático elige el juego que conviene para lo que falta y rehace el plan
      if (think && want && !due && !brain && !need && (st.limp || !DRY.includes(st.tyre))) { const b = thinkPit(st, cc, lap, w, 0); if (b) { brain = b; want = b.stints[0].tyre; } }
      if (brain) setRest(st, lap, brain.stints, true);
      if (want && TYRES[want]) {
        const crew = cc.car.pit_crew, prng = rngFor(seed, KEY.pit, st.id, lap, 2);
        let stop = 2200 + (100 - crew) * 14 + Math.abs(prng.n()) * 300, slow = false;
        if (prng.chance(0.035 * (1.5 - crew / 100))) { stop += 2500 + prng.u() * 6000; slow = true; }
        const loss = (S.flag.kind === 'SC' ? 0.45 : S.flag.kind === 'VSC' ? 0.65 : 1) * ctx.circuit.pit_loss_ms;
        const undo = { penMs: st.penMs, penPend: st.penPend, from: st.pend.length, box: S.box?.[cc.team_id] ?? 0 };
        stop += pitV2(st, cc, lap, t0 + t, stop);
        undo.to = st.pend.length; undo.boxSet = S.box?.[cc.team_id];
        t += loss * 0.5 + stop;
        const manual = due;
        st.pitThisLap = { to: want, stop: Math.round(stop), slow, manual, rest: Math.round(loss * 0.5), boxT: manual ? dec.boxT : null, ...(brain && S.flag.kind !== 'verde' ? { sc: S.flag.kind } : {}), ...((manual && dec.box.set === 'used') || (!manual && st.plan[st.stint + 1]?.tyre === want && st.plan[st.stint + 1]?.set === 'used') ? { used: true } : {}),
          ...(input.features?.box_v2 ? { extra: Math.round(loss * 0.5 + stop), ...(manual && !st.limp ? { undo } : {}) } : {}) };
      }
    }
    if (s === 0 && st.outLapRest) { t += st.outLapRest; st.outLapRest = 0; }
    // Defender a muerte cuesta ritmo: el defensor cuida el auto y pierde tiempo por vuelta
    if (input.features?.defend_v2 && st.defUntil != null && lap * 3 + s <= st.defUntil) t += 180 * SECTOR_SPLIT[s];

    // Tráfico: el auto que empezó este mismo sector justo antes es el de adelante
    const ahead = S.secLast[s];
    let end = t0 + t;
    const crash = st.note === 'crash', fail = st.note === 'failure';
    if (crash) end = t0 + t * 0.55;
    else if (fail) end = t0 + t * 0.4;
    else if (S.flag.kind === 'SC' && input.features?.sc_v2) {
      // sc_v2 — Safety Car: cada auto se acerca al auto de SU MISMA VUELTA que va adelante (los doblados no frenan a
      // nadie) descontando hasta un 30 % del tiempo de sector detrás del SC, sin quedar a menos de 0,1 s: en una o dos
      // vueltas se arma la fila detrás del líder. El que para en boxes conserva su tiempo (la parada cuesta) y al que
      // está entrando o saliendo de boxes se lo pasa (va por la calle de boxes).
      const pitting = (x) => (x.pitThisLap && s === 2) || (s === 0 && x.pits > 0 && x.age === 0);
      const ref = S.secLastLap?.[`${s}:${st.laps}`];
      const rSt = ref && ref.id !== st.id ? S.cars[ref.id] : null;
      if (!pitting(st) && rSt && !rSt.out && ref.tEnd != null && !pitting(rSt)) {
        end = Math.max(ref.tEnd + 100, end - ctx.base * 1.38 * SECTOR_SPLIT[s] * 0.3);
      }
    }
    else if (ahead && ahead.id !== st.id && ahead.tEnd !== null && !S.cars[ahead.id].out
      // Con SC o VSC sólo cuenta el auto de adelante en la misma vuelta (o que nos saca vuelta): el líder sigue al Safety Car
      && (S.flag.kind === 'verde' || S.cars[ahead.id].laps >= st.laps)) {
      const aEnd = ahead.tEnd, aSt = S.cars[ahead.id];
      if (S.flag.kind === 'SC') {
        // Fila detrás del SC: nadie queda a menos de 0,1 s del de adelante ni baja del ritmo del SC.
        // sc_v2 (sólo carreras nuevas): el tiempo propio se respeta — si el auto viene más lento o
        // paró en boxes (la parada ya va partida entre el último sector de entrada y el primero de
        // salida), pierde ese tiempo en vez de quedar fijado a 0,1 s detrás del de adelante.
        const floor = t0 + ctx.base * 1.38 * SECTOR_SPLIT[s] * 0.75;
        end = input.features?.sc_v2 ? Math.max(end, aEnd + 100, floor) : Math.max(aEnd + 100, floor);
      }
      else if (S.flag.kind === 'VSC') end = Math.max(end, aEnd + 150);
      else if (input.features?.team_orders && S.lp && aSt.laps === st.laps && end < aEnd + 2500
        && Object.values(S.lp).some((o) => !o.done && o.lifts > 0 && o.giver === ahead.id && o.mate === st.id)) {
        const o = Object.values(S.lp).find((x) => !x.done && x.lifts > 0 && x.giver === ahead.id && x.mate === st.id);
        o.done = true; o.passedLap = lap; st.stuck = 0;
        end = Math.min(end, aEnd - 200);
        st.pend.push(['overtake', `🔄 ${ctx.cars[ahead.id].name} deja pasar a ${cc.name} por orden de equipo.`, [st.id, ahead.id]]);
      } else if (input.features?.race_v2 && aSt.laps < st.laps && end < aEnd + 1200) {
        // Bandera azul (race_v2): el doblado se corre enseguida y el que viene más rápido pasa sin pelea
        end = Math.min(end + 60, aEnd - 50); st.stuck = 0;
        st.pend.push(['blue', `🔵 Bandera azul: ${ctx.cars[ahead.id].name} deja pasar a ${cc.name}.`, [st.id, ahead.id]]);
      } else if (end < aEnd + 220) {
        const lapped = aSt.laps < st.laps;
        const orng = rngFor(seed, KEY.ot, st.id, lap, s);
        // Defensa agresiva (defend_v2): al auto que viene defendiendo le cuesta mucho más superarlo
        const defBoost = input.features?.defend_v2 && aSt.defUntil != null && lap * 3 + s <= aSt.defUntil && (aSt.defFor == null || aSt.defFor === st.id) ? 45 : 0;
        // orders_v2: rebufo en carrera — pegado atrás gana velocidad y, si viene de perseguirlo, más chance de pasar
        let towBonus = 0;
        if (input.features?.orders_v2 && !lapped) {
          end -= Math.round(130 * SECTOR_SPLIT[s]);
          if (st.stuck >= 1) towBonus = 0.16;
        }
        let pOt = lapped ? 0.95 : 0.16 + clamp((aEnd - end) / 1000, 0, 3) * 0.22 + (ctx.circuit.overtaking - 50) / 200
          + (p.attack - (ctx.cars[ahead.id].profile.defend + defBoost)) / 250 + towBonus + (ph?.drs ? (st.drs ? 0.22 : 0) : s === 0 && lap > 2 && w.wet < 0.2 ? 0.12 : 0);
        if (aSt.pitThisLap && s === 2) pOt = 0.97;
        // Después de dejarlo pasar por orden de equipo no lo vuelve a atacar por unas vueltas
        if (input.features?.team_orders && S.lp && Object.values(S.lp).some((o) => o.passedLap && o.giver === st.id && o.mate === ahead.id && lap <= o.passedLap + 3)) pOt = 0.01;
        if (st.pitThisLap && s === 2) pOt = 0.03;
        const v2 = input.features?.race_v2;
        // race_v2: el que acaba de perder el lugar no lo recupera enseguida (no más pasarse y repasarse en la misma vuelta)
        if (v2 && st.lost?.by === ahead.id && lap * 3 + s < st.lost.until) pOt *= 0.2;
        // limp_pass_v1: al auto que vuelve pinchado (va muy despacio) se lo pasa siempre, aunque sea el compañero
        // al que se acaba de dejar pasar por orden de equipo, y sin toques (antes quedaba atrapado todo el sector)
        const limpAhead = input.features?.limp_pass_v1 && aSt.limp && !st.limp;
        if (limpAhead) pOt = 0.97;
        // race_v2: no hay toques con un auto que está entrando o saliendo de boxes
        const pitNear = limpAhead || (v2 && (st.pitThisLap || aSt.pitThisLap || (s === 0 && (st.age === 0 || aSt.age === 0))));
        if (!lapped && !pitNear && orng.chance(0.004 * (1 + w.wet * 2) + (lap === 1 ? 0.007 : 0))) {
          st.pend.push(['collision', `⚠️ Toque entre ${cc.name} y ${ctx.cars[ahead.id].name} en ${corner(orng, ctx.circuit)}.`, [st.id, ahead.id]]);
          st.damage += 150 + Math.round(orng.u() * 300);
          end = aEnd + 1500 + orng.u() * 2000;
          if (orng.chance(0.6)) { const pen = orng.chance(0.75) ? 5000 : 10000; st.penPend = pen; st.pend.push(['penalty', `🟨 Penalización de ${pen / 1000} segundos para ${cc.name} por provocar una colisión.`, [st.id]]); }
        } else if (orng.chance(clamp(pOt, 0.03, 0.97))) {
          if (!lapped && !aSt.pitThisLap) st.pend.push(['overtake', `${cc.name} adelanta a ${ctx.cars[ahead.id].name} en ${corner(orng, ctx.circuit)}.`, [st.id, ahead.id]]);
          if (v2 && !lapped) aSt.lost = { by: st.id, until: lap * 3 + s + 4 };
          end = Math.min(end, aEnd - (lapped ? 50 : 150)); st.stuck = 0;
        } else {
          end = aEnd + 300 + orng.u() * 700; st.stuck += 1;
          if (input.features?.realism_v1 && !lapped) aSt.press = lap * 3 + s + 3; // presión al de adelante por un sector y medio
        }
      }
    }
    st.tEnd = Math.round(Math.max(end, t0 + 1000));
    st.sectorPace = st.pace; st.sectorErs = st.ers ?? 'balanced';
    S.secLast[s] = { id: st.id, tEnd: st.tEnd, tStart: t0 };
    // sc_v2: el último auto de cada vuelta que empezó este sector (para armar la fila detrás del Safety Car)
    if (input.features?.sc_v2) { S.secLastLap ??= {}; S.secLastLap[`${s}:${st.laps}`] = { id: st.id, tEnd: st.tEnd, tStart: t0 }; }
  }

  /**
   * pits_v2 (carreras nuevas): lo que se suma a la parada.
   *  · Sanciones de tiempo: se cumplen detenido en esta parada (si no vuelve a parar, se suman al final como antes).
   *  · Doble parada: si el compañero está en el box, espera a que salga.
   *  · Liberación insegura: rara, más con mecánicos flojos y en doble parada; 5 s para la próxima parada o al final.
   */
  function pitV2(st, cc, lap, tArrive, stop) {
    if (!input.features?.pits_v2) return 0;
    let add = 0;
    const team = cc.team_id;
    S.box ??= {};
    const free = S.box[team] ?? 0;
    const wait = free > tArrive ? Math.min(12000, free - tArrive + 600) : 0;
    if (wait > 0) { add += wait; st.pend.push(['pit_wait', `⏳ Doble parada en ${cc.team}: ${cc.name} espera ${(wait / 1000).toFixed(1).replace('.', ',')} s a que salga su compañero.`, [st.id]]); }
    if (st.penMs > 0) {
      const owe = st.penMs; st.penMs = 0; add += owe;
      st.pend.push(['penalty', `🟨 ${cc.name} cumple su sanción de ${owe / 1000} segundos detenido en boxes.`, [st.id]]);
    }
    S.box[team] = tArrive + add + stop;
    const pr = rngFor(seed, KEY.pit, st.id, lap, 7);
    if (pr.chance((0.006 + (100 - cc.car.pit_crew) * 0.00012) * (wait > 0 ? 3 : 1))) {
      st.penPend = (st.penPend ?? 0) + 5000;
      st.pend.push(['investigation', `🔍 Investigan a ${cc.name} por una liberación insegura en boxes.`, [st.id]]);
      st.pend.push(['penalty', `🟨 Penalización de 5 segundos para ${cc.name} por liberación insegura.`, [st.id]]);
    }
    return add;
  }

  function nextDry(st) {
    const n = st.plan[st.stint + 1]?.tyre;
    return n && DRY.includes(n) ? n : DRY.find((x) => x !== st.tyre) ?? 'M';
  }

  // ── Al terminar un sector: se publica lo que pasó
  function endSector(st, cc) {
    const lap = st.laps + 1, s = st.sec;
    let t1 = st.tEnd;
    const ir = rngFor(seed, KEY.inc, st.id, lap, s);
    // orders_v2: una orden de boxes llegada durante la vuelta (incluso en el tercer sector) se cumple
    // al terminar ESTA vuelta: se suma la parada al cierre en vez de esperar a la siguiente.
    if (input.features?.orders_v2 && s === 2 && !st.pitThisLap && st.note !== 'crash' && st.note !== 'failure' && lap < L) {
      const decNow = activeDecisions(decisions, st.id, t1);
      if (boxDue(st, decNow)) {
        const want = decNow.box.tyre && TYRES[decNow.box.tyre] ? decNow.box.tyre : st.plan[st.stint + 1]?.tyre;
        if (want && TYRES[want]) {
          const crew = cc.car.pit_crew, prng = rngFor(seed, KEY.pit, st.id, lap, 2);
          let stop = 2200 + (100 - crew) * 14 + Math.abs(prng.n()) * 300, slow = false;
          if (prng.chance(0.035 * (1.5 - crew / 100))) { stop += 2500 + prng.u() * 6000; slow = true; }
          const loss = (S.flag.kind === 'SC' ? 0.45 : S.flag.kind === 'VSC' ? 0.65 : 1) * ctx.circuit.pit_loss_ms;
          stop += pitV2(st, cc, lap, t1, stop);
          st.pitThisLap = { to: want, stop: Math.round(stop), slow, manual: true, rest: Math.round(loss * 0.5), boxT: decNow.boxT, ...(decNow.box.set === 'used' ? { used: true } : {}),
            ...(input.features?.box_v2 ? { extra: Math.round(loss * 0.5 + stop) } : {}) };
          st.tEnd = t1 + Math.round(loss * 0.5 + stop); t1 = st.tEnd;
          // pit_defer_v1: la vuelta con parada se cierra en su momento (cuando le toca en el orden de sucesos), calculada
          // de una o de a pedazos; antes, si entraba en el mismo tramo, se cerraba en el acto y el resultado cambiaba
          if (t1 > horizon || input.features?.pit_defer_v1) return; // se cierra después, ya con la parada adentro
        }
      }
    }
    st.secMs[s] = t1 - st.tStart;
    for (const [kind, text, drivers] of st.pend ?? []) ev(t1, lap, kind, text, { drivers });
    st.pend = [];
    if (st.penPend) { st.penMs += st.penPend; st.penPend = 0; }
    if (st.note === 'crash' || st.note === 'failure') {
      st.out = true; st.outLap = lap;
      if (st.note === 'crash') { st.reason = 'accidente'; ev(t1, lap, 'crash', `💥 ¡Accidente de ${cc.name} en ${corner(ir, ctx.circuit)}! Abandona.`, { drivers: [st.id] }); }
      else if (st.punctOut) { st.reason = 'pinchazo'; ev(t1, lap, 'dnf', `💥 ${cc.name} pincha y no llega a boxes: abandona.`, { drivers: [st.id] }); }
      else { st.reason = st.brakeFail ? 'frenos' : st.puPart ? PU_REASON[st.puPart] ?? 'motor' : pick(ir, ['motor', 'caja de cambios', 'hidráulica', 'frenos', 'suspensión', 'MGU-K']); ev(t1, lap, 'dnf', `🔧 ${cc.name} abandona por falla de ${st.reason}.`, { drivers: [st.id] }); }
      out.laps.push({ lap, driver_id: st.id, lap_ms: null, total_ms: Math.round(t1), tyre: st.tyre, tyre_age: st.age, pits: st.pits, status: 'dnf', pen_ms: st.penMs, pos: null, gap_ms: null, int_ms: null });
      neutralize(st, cc, t1, lap, st.note === 'crash' ? 'crash' : 'stopped');
      st.tEnd = null;
      return;
    }
    if (st.note === 'spin') ev(t1 - st.secMs[s] / 2, lap, 'spin', `🌀 Trompo de ${cc.name} en ${corner(ir, ctx.circuit)}. Sigue en carrera.`, { drivers: [st.id] });
    else if (st.note === 'lockup') ev(t1 - st.secMs[s] / 2, lap, 'lockup', `🔒 Bloqueo de ${cc.name} en la frenada de ${corner(ir, ctx.circuit)}: plano en la goma.`, { drivers: [st.id] });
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
    // Retiro por orden del equipo: entra a boxes al terminar la vuelta y abandona (DNF, sin neutralizar)
    if (activeDecisions(decisions, st.id, t1).retire) {
      st.out = true; st.outLap = lap; st.reason = 'retirado por el equipo'; st.pitThisLap = null;
      ev(t1, lap, 'dnf', `🏁 ${cc.name} entra a boxes y retira el auto por decisión del equipo. Abandona la carrera.`, { drivers: [st.id] });
      out.laps.push({ lap, driver_id: st.id, lap_ms: lapMs, total_ms: Math.round(t1), tyre: st.tyre, tyre_age: st.age, pits: st.pits, status: 'dnf', pen_ms: st.penMs, pos: null, gap_ms: null, int_ms: null });
      return;
    }
    if (input.features?.tyre_wear) {
      const wl = ctx.weather[Math.min(lap, ctx.weather.length) - 1];
      const wr = input.features?.race_v2
        ? raceWearPerLap(st.tyre, 'race_' + (st.pace ?? 'normal'), wl.track_c, cc.wearF, prepF(cc, st.tyre), L, input.circuit)
        : wearPerLap(st.tyre, 'race_' + (st.pace ?? 'normal'), wl.track_c, cc.wearF, prepF(cc, st.tyre), lapScaleOf(input));
      st.wear = Math.round(((st.wear ?? 0) + wr * (S.flag.kind === 'verde' ? 1 : 0.4)) * 10) / 10;
      if (input.features?.wear_v2) st.wearRate = Math.round(wr * 100) / 100; // % por vuelta a este ritmo (lo muestra el muro de boxes)
    }
    if (input.physics?.brakes) {
      const heat = (st.pace === 'push' ? 14 : st.pace === 'conserve' ? 5 : 9) + (ctx.circuit.kind === 'lento' ? 4 : ctx.circuit.kind === 'velocidad' ? -2 : 0);
      // race_v2: en automático, con los frenos muy calientes el piloto frena antes y los deja enfriar
      const cool = input.features?.race_v2 && !st.man && (st.brk ?? 30) > 72 ? 6 : 0;
      st.brk = clamp((st.brk ?? 30) + heat - cool - (S.flag.kind === 'verde' ? 10 : 18), 0, 100);
    }
    const pit = st.pitThisLap;
    if (pit) {
      const from = st.tyre;
      if (input.features?.box_v2) {
        // Otra orden de boxes mientras está parando: cambia el neumático de ESTA parada, no pide una segunda
        const again = activeDecisions(decisions, st.id, t1);
        if (again.box && !again.box.again && again.boxT > (pit.boxT ?? st.usedBoxT ?? -1)) {
          if (TYRES[again.box.tyre]) { pit.to = again.box.tyre; if (again.box.set === 'used') pit.used = true; else delete pit.used; }
          pit.manual = true; pit.boxT = again.boxT;
        }
        st.lastPitT = t1; st.lastPitLap = lap;
      }
      if (st.wearX) st.wearX = 0;
      if (st.bag) { if (!st.limp) returnSet(st.bag, from, st.age); const got = takeSet(st.bag, pit.to, !pit.used); pit.to = got.tyre; st.tyre = got.tyre; st.age = got.age; }
      else { st.tyre = pit.to; st.age = 0; }
      if (input.features?.tyre_wear) st.wear = usedWearIn(input, st.tyre, st.age, st.id, L);
      if (input.features?.wear_v2) delete st.wearRate; // goma nueva: hasta completar una vuelta no hay ritmo de desgaste propio
      if (!st.used.includes(pit.to)) st.used.push(pit.to); st.pits += 1; st.rainCall = 0; st.stuck = 0;
      // Un pinchazo lejos de la parada prevista no gasta la parada del plan: el plan sigue desde donde iba
      if (st.limp && st.plan[st.stint + 1] && lap < st.plan[st.stint].until - 3) st.plan[st.stint] = { ...st.plan[st.stint], tyre: pit.to };
      else if (st.plan[st.stint + 1]?.tyre === pit.to || DRY.includes(pit.to)) st.stint = Math.min(st.stint + 1, st.plan.length - 1);
      st.outLapRest = pit.rest;
      ev(t1, lap, 'pit', `🛞 ${cc.name} entra a boxes: ${TYRES[from].name} → ${TYRES[pit.to].name} (${(pit.stop / 1000).toFixed(1)} s)${pit.slow ? '. Parada lenta, pierde tiempo' : ''}${pit.manual ? '. Decisión del jefe de equipo' : pit.sc ? `. Aprovecha el ${pit.sc === 'SC' ? 'Safety Car' : 'Safety Car virtual'}` : ''}.`, { drivers: [st.id] });
      st.pitThisLap = null; if (st.limp) st.limp = false;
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
      status: 'run', pen_ms: st.penMs, pos, gap_ms: t1 - cr.first, int_ms: cr.last === null ? 0 : t1 - cr.last, secs: [...st.secMs] };
    cr.n += 1; cr.last = t1;
    if (lap === 1 && st.grid - pos >= 3) ev(t1, 1, 'start', `🚀 Gran largada de ${cc.name}: de P${st.grid} a P${pos}.`, { drivers: [st.id] });
    if (pos === 1) {
      S.leaderLap = lap;
      if (input.physics?.evo) { const wl = ctx.weather[Math.min(lap, ctx.weather.length) - 1]; S.rubber = wl.wet < 0.2 ? (S.rubber ?? 0) + 1 : Math.max(0, (S.rubber ?? 0) - 4); }
    }
    // Bandera a cuadros: el líder completa la distancia; los demás terminan la vuelta en curso
    if (S.finishT === null && lap >= L) S.finishT = t1;
    if (S.finishT !== null) { st.done = true; st.finalT = t1; row.status = 'fin'; }
    out.laps.push(row);
    // Fin de neutralización
    if (S.flag.kind !== 'verde' && pos === 1 && lap >= S.flag.untilLap) {
      ev(t1, lap, 'green', S.flag.kind === 'SC' ? '🟢 El Safety Car entra esta vuelta. ¡Relargada!' : '🟢 Termina el VSC. Bandera verde.');
      S.flag = { kind: 'verde', untilLap: 0, since: t1 };
      // realism_v1: como en la F1, el DRS se habilita dos vueltas después de la relargada
      if (input.features?.realism_v1 && input.physics?.drs) S.drsFrom = lap + 2;
    }
    // realism_v1: aviso de DRS habilitado (al largar la vuelta 3 y dos vueltas después de cada relargada)
    if (input.features?.realism_v1 && input.physics?.drs && pos === 1 && S.flag.kind === 'verde' && lap < L
      && lap + 1 === Math.max(3, S.drsFrom ?? 3) && S.drsSaid !== lap + 1) {
      S.drsSaid = lap + 1;
      if (ctx.weather[Math.min(lap + 1, ctx.weather.length) - 1].wet < 0.2) ev(t1, lap + 1, 'drs', '🟩 DRS habilitado.');
    }
  }

  // ── Todo abandono neutraliza: auto detenido → VSC o SC; accidente → SC, VSC o bandera roja
  function neutralize(st, cc, t, lap, kind) {
    const r = rngFor(seed, KEY.flag, st.id, lap).u();
    const lead = Math.max(S.leaderLap, lap);
    if (lap >= L) { ev(t, lap, 'vsc', `🟡 Bandera amarilla en el sector del abandono de ${cc.name}.`); return; }
    if (input.features?.red_flags && kind === 'crash' && r < 0.08 && !(S.rfUntil != null && t < S.rfUntil)) {
      raceRed(t, lap, ` por el accidente de ${cc.name}`, 8 + rngFor(seed, KEY.flag, st.id, lap, 77).u() * 4);
      return;
    }
    if (!input.features?.red_flags && kind === 'crash' && r < 0.08 && !S.red) {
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

  /**
   * Bandera roja en carrera (input.features.red_flags): la carrera se detiene, todos esperan en boxes (pueden cambiar
   * neumáticos sin perder tiempo) y se reanuda detrás del Safety Car. El reloj de cada auto se corre la duración
   * de la pausa, así nadie gana ni pierde por dónde estaba.
   */
  function raceRed(t, lap, why, minutes) {
    if (lap >= L) return;
    const dur = Math.max(60000, Math.round(minutes * 60000));
    S.red = true; S.rfFrom = t; S.rfUntil = t + dur; S.redTotal = (S.redTotal ?? 0) + dur;
    ev(t, lap, 'red', `🟥 ¡Bandera roja${why}! La carrera se detiene. Se reanuda en aproximadamente ${Math.round(dur / 60000)} minutos detrás del Safety Car.`);
    for (const c of Object.values(S.cars)) {
      if (c.out || c.done) continue;
      c.outLapRest = 0; // la salida de boxes ya la hizo durante la roja
      c.tStart += dur; if (c.tEnd !== null) c.tEnd += dur; c.lapStart += dur;
      // Cambio de neumáticos gratis: la orden de boxes del jefe, o la IA si la goma está gastada
      const dec = activeDecisions(decisions, c.id, t);
      let want = null;
      if (dec.box && dec.boxT !== c.usedBoxT) { want = dec.box.tyre ?? null; c.usedBoxT = dec.boxT; }
      else if (!dec.manual && input.features?.auto_brain_v1) {
        const cl = Math.min(L - 1, c.laps), w = ctx.weather[Math.min(cl + 1, ctx.weather.length) - 1], need = bestTyreFor(w.wet);
        if (need) want = need === c.tyre ? null : need;
        else if (cl > 0) { const b = thinkPit(c, ctx.cars[c.id], cl, w, 0); if (b && b.gain > 800) { want = b.stints[0].tyre; setRest(c, cl, b.stints, false); } }
      } else if (!dec.manual && c.age > tyreLifeOf(input.circuit, c.tyre) * L * 0.35) want = nextDry(c);
      if (want && TYRES[want] && !c.pitThisLap) {
        const from = c.tyre;
        if (c.bag) { returnSet(c.bag, c.tyre, c.age); const got = takeSet(c.bag, want, true); c.tyre = got.tyre; c.age = got.age; }
        else { c.tyre = want; c.age = 0; }
        if (input.features?.tyre_wear) c.wear = usedWearIn(input, c.tyre, c.age, c.id, L);
        if (input.features?.wear_v2) delete c.wearRate;
        if (!c.used.includes(c.tyre)) c.used.push(c.tyre);
        if (c.wearX) c.wearX = 0;
        ev(t + 1, lap, 'pit', `🛞 ${ctx.cars[c.id].name} cambia neumáticos durante la bandera roja: ${TYRES[from].name} → ${TYRES[c.tyre].name}.`, { drivers: [c.id] });
      }
    }
    for (const k of [0, 1, 2]) if (S.secLast[k]) { S.secLast[k].tStart += dur; if (S.secLast[k].tEnd != null) S.secLast[k].tEnd += dur; }
    for (const x of Object.values(S.secLastLap ?? {})) { x.tStart += dur; if (x.tEnd != null) x.tEnd += dur; }
    for (const cr of Object.values(S.cross)) { cr.first += dur; if (cr.last != null) cr.last += dur; }
    S.flag = { kind: 'SC', untilLap: Math.max(S.leaderLap, lap) + 2, since: S.rfUntil };
    ev(S.rfUntil, lap, 'sc', '🟡 Se reanuda la carrera detrás del Safety Car.');
  }

  // ── Resultado oficial
  function finish() {
    S.done = true;
    const all = Object.values(S.cars);
    // race_v2: en seco hay que usar dos compuestos distintos; el que no cumple se lleva 30 segundos
    if (input.features?.race_v2 && !ctx.sprint) {
      const tEndRule = Math.max(...all.map((c) => c.finalT ?? c.tStart ?? 0));
      for (const c of all.filter((x) => !x.out && x.used.every((t) => DRY.includes(t)) && new Set(x.used).size < 2).sort((a, b) => a.id - b.id)) {
        c.penMs += 30000;
        ev(tEndRule, c.laps, 'penalty', `🟨 +30 segundos para ${ctx.cars[c.id].name} por no usar dos compuestos de seco.`, { drivers: [c.id] });
      }
    }
    const classified = all.filter((c) => !c.out).map((c) => ({ c, laps: c.laps, time: (c.finalT ?? c.lapStart) + c.penMs }))
      .sort((a, b) => b.laps - a.laps || a.time - b.time || a.c.id - b.c.id);
    const retired = all.filter((c) => c.out).sort((a, b) => b.outLap - a.outLap || a.id - b.id);
    const lead = classified[0];
    S.results = [
      ...classified.map(({ c, laps, time }, i) => {
        const down = lead.laps - laps;
        return { driver_id: c.id, team_id: ctx.cars[c.id].team_id, position: i + 1, status: 'fin', grid: c.grid, laps, time_ms: time, pen_ms: c.penMs, pits: c.pits, best_ms: c.best,
          time_text: i === 0 ? fmtLap(time - (S.redTotal ?? 0)).replace(/^(\d+):/, (m, x) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}:`) : down > 0 ? `+${down} ${down === 1 ? 'vuelta' : 'vueltas'}` : fmtGap(time - lead.time),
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


// ═════════════════════════ Prácticas, tests y clasificación en tiempo real ═════════════════════════
// Cada auto alterna boxes ↔ pista. En pista hace vueltas de salida, rápidas, de enfriamiento y de entrada,
// sector por sector. La IA arma sus tandas; un jefe en "Lo decido yo" las manda él (salir, vuelta rápida,
// tanda larga, entrar a boxes, compuesto).

const isSession = (input) => /^(practica|clasificacion)/.test(input.race?.session ?? '');
const KIND_MUL = { out: 1.25, push: 1, long: 1, cool: 1.14, in: 1.2 };

/** Tandas de la sesión: práctica = una; clasificación = Q1/Q2/Q3 (mismos cortes que muestra la página). */
function sessionSegments(input) {
  const f = input.format ?? {};
  const base = input.circuit.base_lap_ms;
  if (input.race.session.startsWith('practica')) { const d = f.duration_ms ?? 1800000; return [{ name: 'FP', seg: 0, start: 0, end: d, flag: d + base, keep: 0 }]; }
  const n = input.drivers.length;
  const cut2 = n > 15 ? n - Math.ceil((n - 10) / 2) : n;
  const list = cut2 === n ? [[1, Math.min(10, n)], [3, 0]] : [[1, cut2], [2, Math.min(10, cut2)], [3, 0]];
  const durs = [f.q1_ms ?? 360000, f.q2_ms ?? 300000, f.q3_ms ?? 240000];
  let start = 0;
  return list.map(([seg, keep]) => {
    const s = { name: 'Q' + seg, seg, start, end: start + durs[seg - 1], keep, base };
    s.flag = s.end + base;
    start = s.flag + (f.break_ms ?? 60000);
    return s;
  });
}

/** Tandas que arma la IA para un piloto en una tanda de la sesión (intención privada: nunca se publica). */
function autoRuns(seed, id, segIdx, seg, quali, dry) {
  const r = rngFor(seed, KEY.plan, id, segIdx + 100);
  const dur = seg.end - seg.start;
  if (quali) {
    // Una salida temprana con dos intentos (rápida, enfriamiento, rápida) y, si da el tiempo, otra al final
    const two = dur >= 3.6 * (seg.base ?? 90000) || r.chance(0.5);
    return [
      { at: seg.start + Math.round(r.u() * dur * 0.22), push: two ? 2 : 1, kind: 'push', tyre: dry ? 'S' : null },
      { at: seg.start + Math.round(dur * 0.62 + r.u() * dur * 0.1), push: 1, kind: 'push', tyre: dry ? 'S' : null },
    ];
  }
  const n = r.int(3, 5);
  return [...Array(n)].map((_, k) => {
    const long = r.chance(0.35);
    return { at: seg.start + Math.round(((k + r.u() * 0.7) / n) * dur * 0.88), push: long ? r.int(5, 9) : r.int(2, 4), kind: long ? 'long' : 'push', tyre: dry ? pick(r, long ? ['M', 'H'] : ['S', 'M']) : null };
  });
}

/**
 * auto_brain_v1 — prácticas: tandas largas para juntar datos (las vueltas dan conocimiento de pista y cuidan la goma en carrera) y
 * una tanda rápida; los juegos los elige `brainSet`. El orden cambia según la práctica para probar los dos compuestos de carrera.
 */
function brainPractice(seed, id, seg, session) {
  const r = rngFor(seed, KEY.plan, id, 900), dur = seg.end - seg.start, laps = Math.max(4, Math.floor(dur / (seg.base ?? 90000) * 0.95) - 5);
  const alt = Number(session.slice(-1)) % 2 === 0, at = (f) => seg.start + Math.round((f + r.u() * 0.03) * dur);
  const a = Math.min(10, Math.max(2, Math.round(laps * 0.42))), q = laps >= 9 ? 3 : 2, b = Math.min(10, Math.max(2, laps - a - q));
  return [{ at: at(0), push: a, kind: 'long', tyre: alt ? 'H' : 'M' }, { at: at(0.12), push: q, kind: 'push', tyre: 'S' }, { at: at(0.2), push: b, kind: 'long', tyre: alt ? 'M' : 'H' }, { at: at(0.3), push: 2, kind: 'push', tyre: 'S' }];
}
// Juegos nuevos que se guardan en las prácticas: dos blandos por tanda de la clasificación y uno o dos de cada compuesto de carrera
const KEEP_NEW = { S: 6, M: 2, H: 1 };

function initSession(input, seed) {
  const ctx = context(input, seed);
  const segs = sessionSegments(input);
  const quali = !input.race.session.startsWith('practica');
  const dry = !bestTyreFor(ctx.weather[0].wet);
  const cars = {};
  for (const id of Object.keys(ctx.cars).map(Number).sort((a, b) => a - b)) {
    cars[id] = { id, where: 'garage', runs: input.features?.auto_brain_v1 && !quali && dry ? brainPractice(seed, id, { base: ctx.base, ...segs[0] }, input.race.session) : autoRuns(seed, id, 0, segs[0], quali, dry), run: null, lapKind: null, pushLeft: 0, sec: 0,
      tStart: null, tEnd: null, lapStart: null, tyre: null, age: 0, laps: 0, attempt: 0, best: null, segBest: {}, out: false, elim: false,
      lastGoT: -1, lastBoxT: -1, note: null, pend: [] };
    const bag = tyreBag(input, id);
    if (bag) cars[id].bag = bag;
  }
  return { v: 9, kind: 'session', t: 0, seq: 0, segs, segIdx: 0, segDone: [], cars, done: false, results: null, quali: null, fastest: { ms: null, id: null }, wxLap: 0, red: 0 };
}

function advanceSession(S, input, seed, decisions, horizon) {
  const ctx = context(input, seed);
  const out = { laps: [], events: [], weather: [] };
  if (S.done) return out;
  const quali = !input.race.session.startsWith('practica');
  const ev = (t, kind, text, drivers = []) => out.events.push({ seq: S.seq++, t: Math.max(0, Math.round(t)), lap: 0, kind, text, drivers });
  const label = /^practica\d$/.test(input.race.session) ? `Práctica ${input.race.session.slice(-1)}` : 'Clasificación';
  if (S.seq === 0 && horizon >= 0) ev(0, 'session', quali ? '🟢 Arranca la Q1. Pista abierta.' : `🟢 Arranca la ${label}. Pista abierta.`);
  const wxAt = (t) => ctx.weather[Math.min(ctx.weather.length - 1, Math.max(0, Math.floor(t / ctx.base)))];

  for (let guard = 0; guard < 200000; guard++) {
    const seg = S.segs[S.segIdx];
    if (!seg) break;
    // Próximo suceso: fin/comienzo de sector, salida de boxes o cierre de la tanda
    let next = { t: seg.flag, what: 'flag' };
    if ((S.opened ?? 0) < S.segIdx && seg.start <= next.t) next = { t: seg.start, what: 'open' };
    for (const c of Object.values(S.cars)) {
      if (c.out || c.elim) continue;
      if (c.where === 'track') {
        const isEnd = c.tEnd !== null, t = isEnd ? c.tEnd : c.tStart;
        if (t < next.t || (t === next.t && !['flag', 'open'].includes(next.what) && c.id < next.c?.id)) next = { t, what: isEnd ? 'end' : 'start', c };
      } else {
        const lv = leaveTime(c, seg);
        if (lv !== null && lv <= seg.end && (lv < next.t || (lv === next.t && !['flag', 'open'].includes(next.what) && c.id < next.c?.id))) next = { t: lv, what: 'leave', c };
      }
    }
    // Bandera roja de dirección de carrera (los admins), si la sesión la admite
    if (input.features?.red_flags) {
      const rd = (decisions ?? []).find((d) => d.kind === 'red' && d.t > (S.lastRedDec ?? -1));
      if (rd && rd.t <= next.t) next = { t: rd.t, what: 'red', d: rd };
    }
    if (next.t > horizon) break;
    if (next.what === 'red') { S.lastRedDec = next.d.t; sessionRed(next.t, ' por decisión de dirección de carrera', Number(next.d.value?.minutes) || 10, false); continue; }
    if (next.what === 'open') { S.opened = S.segIdx; ev(seg.start, 'session', `🟢 Arranca la ${seg.name}.`); continue; }
    if (next.what === 'flag') { if (!closeSegment(seg)) break; continue; }
    if (next.what === 'leave') leave(next.c, next.t, seg);
    else if (next.what === 'start') startSec(next.c, seg);
    else endSec(next.c, seg);
  }
  S.t = Math.max(S.t, horizon);
  return out;

  // Cuándo sale de boxes: orden del jefe ("go") o la próxima tanda de la IA (si está en automático)
  function leaveTime(c, seg) {
    // Una orden de salir que llegó mientras el auto todavía estaba en pista (el panel se ve con unos segundos
    // de atraso) no se pierde: queda pendiente y sale apenas vuelve a boxes y se puede.
    const goes = (decisions ?? []).filter((d) => d.driver_id === c.id && d.kind === 'go' && d.t > c.lastGoT && d.t < seg.end);
    // Gana lo que pase PRIMERO (la orden del jefe o la próxima tanda de la IA): una orden sólo cuenta desde el
    // instante en que existe, así avanzar de a pedacitos (en vivo) da lo mismo que recalcular todo de una (/verificar).
    const manualNow = (t) => activeDecisions(decisions, c.id, t).manual;
    const goT = goes.length ? Math.max(goes[0].t, seg.start, input.features?.orders_v2 ? 0 : (c.inSince ?? 0)) : null;
    const run = c.runs.find((r) => !r.done && r.at >= seg.start);
    let autoT = run ? Math.max(run.at, c.inSince ?? 0, seg.start) : null;
    if (autoT !== null && manualNow(autoT)) autoT = null;
    // auto_brain_v1: si el jefe tiene el auto en «Lo decido yo» pero no está (no lo sacó y el auto sigue sin tiempo en esta
    // tanda de la clasificación), sale solo con lo justo para marcar una vuelta
    if (input.features?.auto_brain_v1 && quali && c.segBest[seg.name] == null && c.rescued !== seg.name) {
      const rt = Math.max(seg.end - Math.round(ctx.base * 2.9), c.inSince ?? 0, seg.start);
      if (rt < seg.end - ctx.base * 1.3 && manualNow(rt)) autoT = rt;
    }
    let lv = goT === null ? autoT : autoT === null || goT <= autoT ? goT : autoT;
    // Con bandera roja nadie sale de boxes hasta que se reanude
    if (lv !== null && S.redUntil != null && lv >= S.redFrom && lv < S.redUntil) lv = S.redUntil;
    return lv;
  }

  /** Bandera roja en prácticas/qualy: todos a boxes, se frena el reloj y se reanuda en unos minutos. */
  function sessionRed(t, why, minutes, auto) {
    const seg = S.segs[S.segIdx];
    if (!seg || t >= seg.end || (S.redUntil != null && t < S.redUntil)) return;
    let dur = Math.round(minutes * 60000);
    if (auto) dur = Math.min(dur, Math.round((seg.end - seg.start) * 0.35));
    dur = Math.max(60000, dur);
    S.redFrom = t; S.redUntil = t + dur;
    // El reloj se detiene: la tanda (y las que siguen) terminan más tarde
    for (let i = S.segIdx; i < S.segs.length; i++) {
      const g = S.segs[i];
      if (i > S.segIdx) g.start += dur;
      g.end += dur; g.flag += dur;
    }
    ev(t, 'red', `🟥 Bandera roja${why}. Todos a boxes. Se reanuda en aproximadamente ${Math.round(dur / 60000)} minutos.`);
    ev(S.redUntil, 'green', '🟢 Se reanuda la sesión: pista abierta.');
  }

  function leave(c, t, seg) {
    const go = (decisions ?? []).filter((d) => d.driver_id === c.id && d.kind === 'go' && d.t > c.lastGoT && d.t <= t).pop();
    const w = wxAt(t);
    const need = bestTyreFor(w.wet);
    let run;
    if (go) {
      c.lastGoT = go.t; const v = go.value ?? {};
      // input.features.run_laps: el jefe pide N vueltas (hace exactamente N y vuelve) o ninguna (sigue hasta que lo llame)
      const asked = Math.round(Number(v.laps) || 0);
      const push = input.features?.run_laps ? (asked > 0 ? Math.min(60, asked) : 999) : Math.max(1, Math.min(15, Number(v.laps) || (v.kind === 'long' ? 6 : quali ? 1 : 3)));
      run = { kind: v.kind === 'long' ? 'long' : 'push', push, tyre: v.tyre ?? null, manual: true, ...(input.features?.run_laps && !(asked > 0) ? { open: true } : {}), ...(['new', 'used', 'keep'].includes(v.set) ? { set: v.set } : {}) };
    }
    else if (input.features?.auto_brain_v1 && quali && activeDecisions(decisions, c.id, t).manual) {
      c.rescued = seg.name; run = { kind: 'push', push: 1, tyre: 'S', rescue: true };
      ev(t, 'radio', `📻 Nadie mandó a pista a ${ctx.cars[c.id].name} y se termina la ${seg.name}: el equipo lo saca para marcar un tiempo.`, [c.id]);
    }
    else { run = c.runs.find((r) => !r.done && r.at >= seg.start); run.done = true; }
    let tyre = (run.tyre && TYRES[run.tyre] ? run.tyre : null) ?? need ?? (quali ? 'S' : 'M');
    // auto_tyres_v1: el automático no estrena juegos nuevos sin aprobación del jefe (input.auto_new: cuántos puede
    // estrenar cada piloto en esta sesión). Sin aprobación usa el que tiene puesto o uno usado; en prácticas, si no hay
    // ninguno usado, se queda en boxes. En la clasificación, antes de quedarse sin tiempo, estrena uno (y lo avisa).
    // auto_tyres_v2: sin aprobación cargada el automático sale como siempre (la aprobación es sólo un límite que pone el jefe)
    if (input.features?.auto_brain_v1 && c.bag && !run.manual && !need) {
      const pick2 = brainSet(c, run, seg, tyre, t);
      if (!pick2) return; // no le hace falta salir: guarda el juego
      run.set = pick2.set; tyre = pick2.tyre;
      if (input.features?.auto_tyres_v1 && input.auto_new?.[c.id] != null && run.set === 'new') { // el límite que puso el jefe manda
        c.autoNew = c.autoNew ?? 0;
        if (c.autoNew >= Math.max(0, Number(input.auto_new[c.id]) || 0)) {
          const u = (SET_ORDER[tyre] ?? [tyre]).find((x) => c.bag.u[x]?.length);
          if (c.tyre && (c.age ?? 0) > 0) { run.set = 'keep'; tyre = c.tyre; } else if (u) { run.set = 'used'; tyre = u; } else if (!quali) return;
        }
      }
    } else if (input.features?.auto_tyres_v1 && c.bag && !run.manual && (!input.features?.auto_tyres_v2 || input.auto_new?.[c.id] != null)) {
      const allowed = Math.max(0, Number(input.auto_new?.[c.id]) || 0);
      c.autoNew = c.autoNew ?? 0;
      const okNew = c.autoNew < allowed && (run.kind === 'push' || !c.tyre);
      if (okNew) run.set = 'new';
      else if (c.tyre && (c.age ?? 0) > 0 && (!need || c.tyre === need)) { run.set = 'keep'; tyre = c.tyre; }
      else {
        const used = (SET_ORDER[tyre] ?? [tyre]).find((t) => c.bag.u[t]?.length);
        if (used) { run.set = 'used'; tyre = used; }
        else if (!quali) {
          if (!c.saidNoNew) { c.saidNoNew = true; ev(t, 'radio', `📻 ${ctx.cars[c.id].name} se queda en boxes: el automático no estrena juegos nuevos sin la aprobación del jefe.`, [c.id]); }
          return;
        } else { run.set = 'new'; ev(t, 'radio', `📻 ${ctx.cars[c.id].name} estrena un juego nuevo para no quedarse sin tiempo en la clasificación (no había usados).`, [c.id]); }
      }
    }
    if (c.bag) {
      // Vuelta rápida: juego nuevo si queda. Tanda larga con el mismo compuesto: sigue con el que tiene puesto.
      // El jefe puede pedir juego nuevo, usado o seguir con el que tiene puesto
      const fresh = run.set === 'used' ? false : run.set === 'new' ? true : run.kind === 'push';
      if (run.set === 'keep' && c.tyre) tyre = c.tyre;
      const keep = run.set === 'keep' ? !!c.tyre : run.set ? false : c.tyre === tyre && !fresh && c.age < 12;
      if (!keep) {
        returnSet(c.bag, c.tyre, c.age);
        const got = takeSet(c.bag, tyre, fresh);
        if (input.features?.auto_tyres_v1 && !run.manual && got.age === 0) c.autoNew = (c.autoNew ?? 0) + 1;
        if (got.tyre !== tyre) ev(t, 'radio', `📻 ${ctx.cars[c.id].name} no tiene más juegos de ${TYRES[tyre].name}s: sale con ${TYRES[got.tyre].name}s.`, [c.id]);
        // tyre_msg_v1: si pidió juego nuevo y no quedaba, se avisa (antes salía con uno usado sin decir nada)
        else if (input.features?.tyre_msg_v1 && fresh && got.age > 0) ev(t, 'radio', `📻 A ${ctx.cars[c.id].name} no le quedan ${TYRES[tyre].name}s nuevos: sale con uno usado (${got.age} ${got.age === 1 ? 'vuelta' : 'vueltas'}).`, [c.id]);
        tyre = got.tyre; c.age = got.age;
        if (input.features?.tyre_wear) c.wear = usedWearIn(input, tyre, got.age, c.id);
        if (input.features?.wear_v2) delete c.wearRate;
      }
    } else if (tyre !== c.tyre) { c.age = 0; if (input.features?.tyre_wear) c.wear = 0; if (input.features?.wear_v2) delete c.wearRate; }
    if (input.features?.tyre_wear && c.wear == null) c.wear = usedWearIn(input, tyre, c.age, c.id);
    // Las órdenes de boxes que ya existían cuando sale quedan cumplidas (si no, vuelve a entrar en la primera vuelta)
    if (input.features?.box_once) {
      const lastBox = (decisions ?? []).filter((d) => d.driver_id === c.id && d.kind === 'box' && d.t <= t).pop();
      if (lastBox && lastBox.t > c.lastBoxT) c.lastBoxT = lastBox.t;
    }
    c.tyre = tyre; c.where = 'track'; c.run = run; c.pushLeft = run.push; c.lapKind = 'out'; c.sec = 0; c.tStart = t; c.tEnd = null; c.lapStart = t;
    if (run.manual) {
      // tyre_msg_v1: el aviso dice si el juego es nuevo o usado
      const setTxt = input.features?.tyre_msg_v1 ? ((c.age ?? 0) > 0 ? ` usados (${c.age} ${c.age === 1 ? 'vuelta' : 'vueltas'})` : ' nuevos') : '';
      ev(t, 'radio', `📻 ${ctx.cars[c.id].name} sale a pista con ${TYRES[tyre].name}s${setTxt}${run.kind === 'long' ? ' para una tanda larga' : ''}. Orden del jefe de equipo.`, [c.id]);
    }
  }

  /**
   * auto_brain_v1: con qué juego sale. Prácticas: primero lo que ya está usado y todavía sirve; estrena sólo lo que sobra después
   * de guardar los de la clasificación y la carrera. Clasificación: estrena blandos dejando uno para cada tanda que falta; si
   * corre riesgo de quedar afuera usa lo mejor que tenga, y si está cómodo adentro no vuelve a salir (null).
   */
  function brainSet(c, run, seg, want, t) {
    const b = c.bag, life = (x, age) => usedWearIn(input, x, age, c.id, Math.max(1, Number(input.circuit.laps) || 50));
    const fit = c.tyre && DRY.includes(c.tyre) ? c.tyre : null;
    const usedOf = (x) => [...(b.u[x] ?? []), ...(fit === x && (c.age ?? 0) > 0 ? [c.age] : [])].sort((p, q) => p - q)[0];
    const use = (x) => (fit === x && c.age === usedOf(x) ? { set: 'keep', tyre: x } : { set: 'used', tyre: x });
    const fresh = (x) => (fit === x && (c.age ?? 0) <= 0 ? { set: 'keep', tyre: x } : { set: 'new', tyre: x });
    const news = (x) => b.n[x] + (fit === x && (c.age ?? 0) <= 0 ? 1 : 0);
    if (!quali) {
      const order = run.kind === 'long' ? [want, want === 'M' ? 'H' : 'M', 'S'] : ['S', 'M', 'H'];
      for (const x of order) if (usedOf(x) != null && life(x, usedOf(x) + run.push) < 68) return use(x);
      for (const x of order) if (news(x) > KEEP_NEW[x] && canNew(b, x)) return fresh(x);
      const old = order.filter((x) => usedOf(x) != null && life(x, usedOf(x)) < 72).sort((x, y) => life(x, usedOf(x)) - life(y, usedOf(y)))[0];
      if (old) { run.push = Math.min(run.push, 3); return use(old); }
      const spare = order.filter((x) => news(x) > 0).sort((x, y) => (news(y) - KEEP_NEW[y]) - (news(x) - KEEP_NEW[x]))[0];
      if (spare && !c.laps) return fresh(spare); // todavía no giró en esta práctica: algo tiene que usar
      return null;
    }
    const later = S.segs.length - 1 - S.segIdx, key = seg.name, mine = c.segBest[key];
    let risk = true;
    if (mine != null && seg.keep) {
      // Margen sobre el corte: los de atrás todavía pueden mejorar (pista más rápida y goma nueva)
      const others = Object.values(S.cars).filter((x) => x.id !== c.id && !x.elim && !x.out).map((x) => x.segBest[key]).filter((x) => x != null).sort((p, q) => p - q);
      const cut = others[seg.keep - 1];
      risk = cut == null ? Object.values(S.cars).filter((x) => !x.elim && !x.out).length > seg.keep : cut - mine < ctx.base * 0.006;
      if (!risk) return null;
    }
    const usedS = usedOf('S');
    // Primer intento: estrena si después le queda uno por tanda. Segundo intento (o última tanda): lo mejor que haya.
    if (news('S') > 0 && canNew(b, 'S') && (news('S') > later || mine != null || usedS == null || life('S', usedS) > 25)) return fresh('S');
    if (usedS != null && life('S', usedS) < 70) return use('S');
    for (const x of ['M', 'H']) { if (news(x) > 1) return fresh(x); if (usedOf(x) != null && life(x, usedOf(x)) < 60) return use(x); }
    return news('S') > 0 ? fresh('S') : usedS != null ? use('S') : fresh(want);
  }

  function startSec(c, seg) {
    const cc = ctx.cars[c.id], p = cc.profile, t0 = c.tStart, s = c.sec;
    const w = wxAt(t0);
    // Clima publicado una vez por "vuelta" de reloj de sesión
    const wl = Math.floor(t0 / ctx.base) + 1;
    if (wl > S.wxLap) { S.wxLap = wl; const est = w.rain > 0 ? 100 : clamp(Math.round((input.weather?.rain_prob ?? 0) * 0.7 + Math.max(0, w.humidity - 60) * 0.8 + w.wet * 40), 0, 100); out.weather.push({ ...w, lap: wl, rain_prob: est, flag: 'verde', t: Math.round(t0) }); }
    const dec = activeDecisions(decisions, c.id, t0);
    // Radios de equipo en la sesión (sólo sesiones creadas con la opción)
    if (input.features?.team_radios) {
      S.radioSeen ??= {};
      const radios = (decisions ?? []).filter((d) => d.driver_id === c.id && (d.kind === 'radio' || d.kind === 'pilot_radio') && d.t <= t0 && !S.radioSeen[d.id ?? c.id + ':' + d.t])
        .sort((x, y) => (x.t - y.t) || ((x.id ?? 0) - (y.id ?? 0)));
      for (const d of radios) {
        S.radioSeen[d.id ?? c.id + ':' + d.t] = 1;
        const txt = String(d.value?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 180);
        if (txt) ev(t0, 'radio', `📻 ${cc.name}: ${txt}`, [c.id]);
      }
    }
    // Al empezar una vuelta: ¿qué vuelta es? (orden de boxes, fin de tanda o de la sesión)
    if (s === 0 && c.lapKind !== 'out') {
      const boxNow = dec.box && dec.boxT > c.lastBoxT;
      if (boxNow) { c.lastBoxT = dec.boxT; if (input.features?.manual_hold) c.boxedByBoss = true; }
      // "Lo decido yo" (input.features.manual_hold): terminada la tanda pedida, sigue en pista hasta que el jefe lo llame
      // Con run_laps sólo sigue sin parar si el jefe no dijo cuántas vueltas (o si venía en una tanda de la IA)
      const hold = input.features?.manual_hold && dec.manual && !c.run?.rescue && !c.limp && (!input.features?.run_laps || !c.run?.manual || !!c.run?.open);
      if (input.features?.orders_v2 && boxNow) {
        // orders_v2: entra a boxes al terminar ESTA vuelta (completa su vuelta cronometrada, sin in-lap extra)
        c.boxAfterLap = true;
        c.lapKind = c.run?.kind === 'long' ? 'long' : quali && c.prevKind === 'push' ? 'cool' : 'push';
      }
      else if (hold && !boxNow && t0 < seg.end && c.pushLeft <= 0) c.lapKind = c.run?.kind === 'long' ? 'long' : quali && c.prevKind === 'push' ? 'cool' : 'push';
      else if (boxNow || t0 >= seg.end || c.pushLeft <= 0 || c.limp) c.lapKind = c.lapKind === 'in' ? 'in' : (c.pushLeft <= 0 && c.run?.kind === 'push' && quali && !boxNow && t0 < seg.end && c.run.push > 1 ? 'cool' : 'in');
      else c.lapKind = c.run?.kind === 'long' ? 'long' : quali && c.prevKind === 'push' ? 'cool' : 'push';
    }
    // orders_v2: la orden de boxes que llega a mitad de vuelta también se cumple al terminarla
    if (input.features?.orders_v2 && dec.box && dec.boxT > c.lastBoxT && c.lapKind !== 'in') {
      c.boxAfterLap = true; c.lastBoxT = dec.boxT;
      if (input.features?.manual_hold) c.boxedByBoss = true;
    }
    // cancel_v2: "Cancelar parada" antes de terminar la vuelta → sigue en pista (no hace la entrada a boxes)
    if (input.features?.cancel_v2 && c.boxAfterLap) {
      const cx = (decisions ?? []).filter((d) => d.driver_id === c.id && d.kind === 'cancel_box' && d.t <= t0 && d.t >= c.lastBoxT).pop();
      if (cx && cx.t > (c.lastCancelT ?? -1)) {
        c.lastCancelT = cx.t; c.boxAfterLap = false; c.boxedByBoss = false;
        if (c.lapKind === 'in') c.lapKind = c.run?.kind === 'long' ? 'long' : 'push';
        ev(t0, 'radio', `📻 ${cc.name}: parada cancelada, sigue en pista.`, [c.id]);
      }
    }
    // Bandera roja: la vuelta se aborta y vuelve despacio a boxes
    if (S.redUntil != null && t0 >= S.redFrom && t0 < S.redUntil && c.lapKind !== 'in') c.lapKind = 'in';
    const rng = rngFor(seed, KEY.lap, c.id, 1000 + (c.n ?? 0), s);
    const fuel = c.run?.kind === 'long' ? 1800 : quali ? 0 : 900;
    const evo = -Math.min(900, t0 / 1000 * 0.25); // la pista mejora con las vueltas (goma en la línea)
    const pushMs = c.lapKind === 'push' && quali ? -1200 - (S.segs[S.segIdx].seg || 0) * 140 : 0;
    // Rebufo entre compañeros (input.features.team_orders): el que lo da tiene que estar en pista delante;
    // el que lo recibe gana en las rectas y el que lo da pierde un poco (no hace su vuelta ideal).
    let towMul = 1;
    if (input.features?.team_orders) {
      const towK = ctx.circuit.kind === 'velocidad' ? 0.0045 : ctx.circuit.kind === 'lento' ? 0.0018 : 0.003;
      const latestTow = (driverId) => (decisions ?? []).filter((x) => x.driver_id === driverId && x.kind === 'tow' && x.t <= t0).pop();
      if (c.lapKind === 'push') {
        for (const g of Object.values(S.cars)) {
          if (g.id === c.id || g.out || g.where !== 'track' || g.lapKind === 'in' || ctx.cars[g.id].team_id !== cc.team_id) continue;
          const d = latestTow(g.id);
          if (!d || Number(d.value?.for) !== c.id) continue;
          if (input.features?.orders_v2) {
            // Rebufo realista: el que da tiene que venir delante y cerca al empezar este sector,
            // y si yo ya le estaba dando rebufo a él, no recibo (una sola dirección a la vez).
            const mine = latestTow(c.id);
            if (mine && Number(mine.value?.for) === g.id && mine.t < d.t) continue;
            const gap0 = t0 - (g.tStart ?? t0);
            if (g.sec !== s || g.laps < c.laps || gap0 < 0 || gap0 > 2000) continue;
          }
          towMul -= towK;
          S.towSeen = S.towSeen ?? {};
          if (!S.towSeen[g.id + ':' + d.t]) { S.towSeen[g.id + ':' + d.t] = true; ev(t0, 'radio', `📻 ${ctx.cars[g.id].name} le da rebufo a ${cc.name}. Orden de equipo.`, [g.id, c.id]); }
          break;
        }
        const mine = latestTow(c.id);
        const m = mine && S.cars[Number(mine.value?.for)];
        if (m && !m.out && m.where === 'track' && m.lapKind === 'push') {
          if (!input.features?.orders_v2 || (m.sec === s && m.tStart != null && m.tStart >= t0 && m.tStart - t0 < 2000 && m.laps === c.laps)) towMul += 0.0015;
        }
      } else if (input.features?.orders_v2 && c.lapKind === 'out') {
        // En vuelta de salida los dos se ordenan: el que da (atrás) aprieta suave y el de adelante levanta suave.
        const mine = latestTow(c.id);
        const recv = mine && S.cars[Number(mine.value?.for)];
        if (recv && !recv.out && recv.where === 'track' && recv.lapKind === 'out' && (recv.laps > c.laps || (recv.laps === c.laps && (recv.tStart ?? 0) < t0))) towMul *= 0.995;
        for (const g of Object.values(S.cars)) {
          if (g.id === c.id || g.out || g.where !== 'track' || g.lapKind !== 'out' || ctx.cars[g.id].team_id !== cc.team_id) continue;
          const d = latestTow(g.id);
          if (d && Number(d.value?.for) === c.id && (g.laps < c.laps || (g.laps === c.laps && (g.tStart ?? 0) > t0))) towMul *= 1.005;
        }
      }
    }
    const lapMs = (ctx.base - cc.carDelta - (p.pace - 70) * ctx.k.driver + TYRES[c.tyre].offset + wetPenalty(c.tyre, w.wet) + w.wet * 6500
      + (input.features?.tyre_wear ? wearMs(c.tyre, c.wear ?? 0) : TYRES[c.tyre].deg * c.age * 3) + fuel + evo + pushMs
      + (input.physics?.tyre && DRY.includes(c.tyre) ? Math.max(0, Math.abs(w.track_c - TYRE_WINDOW[c.tyre]) - 8) * 35 : 0)) * KIND_MUL[c.lapKind];
    let t = lapMs * towMul * SECTOR_SPLIT[s] + rng.n() * ctx.k.sigma * (1.5 - p.consistency / 100) * 0.42;
    c.note = null; c.pend = [];
    if (c.lapKind === 'push' || c.lapKind === 'long') {
      if (rng.chance(p.errorRate * 2 * (1 + 2 * w.wet))) { t += 900 + rng.u() * 2500; c.note = rng.chance(0.45) ? 'deleted' : 'error'; }
      else if (rng.chance((0.03 + w.wet * 0.03) / 3)) c.note = 'deleted';
      if (rng.chance(p.errorRate * 0.12 * (1 + 2 * w.wet))) c.note = 'crash';
      else if (rng.chance(0.0005)) c.note = 'failure';
    }
    // Gomas pasadas de vida (input.features.punctures): se caen mucho y pueden pinchar
    if (input.features?.punctures && c.tyre) {
      const life = SESSION_LIFE[c.tyre] ?? 14;
      if (c.limp) t += lapMs * SECTOR_SPLIT[s] * 0.55;
      else if (input.features?.tyre_wear ? (c.wear ?? 0) > 88 : c.age > life) {
        if (!input.features?.tyre_wear) t += (c.age - life) * 220 * SECTOR_SPLIT[s];
        const pr = rngFor(seed, KEY.inc, c.id, 5000 + (c.n ?? 0), s);
        const over = input.features?.tyre_wear ? ((c.wear ?? 0) - 88) / 2 : c.age - life;
        if (!['crash', 'failure'].includes(c.note) && pr.chance(Math.min(0.3, 0.02 * over))) {
          if (pr.chance(0.75)) { c.limp = true; c.lapKind = 'in'; t += lapMs * SECTOR_SPLIT[s] * 0.7; ev(t0, 'incident', `💥 ¡Pinchazo de ${cc.name}! Vuelve despacio a boxes.`, [c.id]); }
          else { c.note = 'failure'; c.punctOut = true; }
        }
      }
    }
    c.flags = c.flags ?? {};
    if (c.note === 'deleted') c.flags.deleted = true;
    c.tEnd = Math.round(Math.max(t0 + 1000, t0 + (c.note === 'crash' ? t * 0.6 : c.note === 'failure' ? t * 0.5 : t)));
  }

  function endSec(c, seg) {
    const cc = ctx.cars[c.id], t1 = c.tEnd, s = c.sec;
    const ir = rngFor(seed, KEY.inc, c.id, 1000 + (c.n ?? 0), s);
    if (c.note === 'crash' || c.note === 'failure') {
      c.out = true; c.where = 'garage'; c.tEnd = null;
      if (c.punctOut) { ev(t1, 'dnf', `💥 ${cc.name} pincha y no llega a boxes: se le termina la sesión.`, [c.id]); out.laps.push({ lap: ++c.attempt, driver_id: c.id, lap_ms: null, total_ms: Math.round(t1), tyre: c.tyre, tyre_age: c.age, pits: 0, status: seg.name, pen_ms: 0, segment: seg.name, deleted: true }); return; }
      ev(t1, c.note === 'crash' ? 'crash' : 'dnf', c.note === 'crash' ? `💥 ${cc.name} pierde el auto en ${corner(ir, ctx.circuit)} y termina contra las barreras. Se le termina la sesión.` : `🔧 ${cc.name} se para en la pista con un problema técnico.`, [c.id]);
      if (input.features?.red_flags && c.note === 'crash') {
        const rr = rngFor(seed, KEY.flag, c.id, 1000 + (c.n ?? 0), 77);
        sessionRed(t1, ` por el accidente de ${cc.name}`, 8 + rr.u() * 4, true);
      } else if (input.features?.red_flags) ev(t1, 'incident', `🟡 Bandera amarilla: retiran el auto de ${cc.name}.`, [c.id]);
      else ev(t1, 'red', '🟥 Bandera roja mientras retiran el auto.');
      out.laps.push({ lap: ++c.attempt, driver_id: c.id, lap_ms: null, total_ms: Math.round(t1), tyre: c.tyre, tyre_age: c.age, pits: 0, status: seg.name, pen_ms: 0, segment: seg.name, deleted: true });
      return;
    }
    if (c.note === 'error') ev(t1, 'spin', `🌀 ${cc.name} se pasa de largo en ${corner(ir, ctx.circuit)}.`, [c.id]);
    c.secMs = c.secMs ?? [0, 0, 0];
    c.secMs[s] = t1 - c.tStart;
    if (s < 2) { c.sec = s + 1; c.tStart = t1; c.tEnd = null; return; }
    // Fin de vuelta
    const lapMs = t1 - c.lapStart, kind = c.lapKind;
    c.age += 1; c.n = (c.n ?? 0) + 1;
    if (input.features?.tyre_wear) {
      // life_v2: en prácticas y qualy el desgaste también sale de la duración cargada en Panel → Circuitos
      // (a ritmo de tanda larga llega al bajón en las vueltas cargadas; atacando, ~20 % antes)
      const wr = input.features?.life_v2 && input.circuit?.tyre_life && DRY.includes(c.tyre)
        ? raceWearPerLap(c.tyre, kind, wxAt(t1).track_c, cc.wearF, 1, Math.max(1, Number(input.circuit.laps) || 50), input.circuit)
        : wearPerLap(c.tyre, kind, wxAt(t1).track_c, cc.wearF, 1, lapScaleOf(input));
      c.wear = Math.round(((c.wear ?? 0) + wr) * 10) / 10;
      if (input.features?.wear_v2 && (kind === 'push' || kind === 'long')) c.wearRate = Math.round(wr * 100) / 100;
    }
    const timed = kind === 'push' || kind === 'long';
    if (timed) {
      c.pushLeft -= 1; c.laps += 1;
      const deleted = !!c.flags?.deleted;
      out.laps.push({ lap: ++c.attempt, driver_id: c.id, lap_ms: lapMs, total_ms: Math.round(t1), tyre: c.tyre, tyre_age: c.age, pits: 0, status: seg.name, pen_ms: 0, segment: seg.name, deleted, secs: [...c.secMs] });
      if (deleted) ev(t1, 'limits', `🏳️ Le borran la vuelta a ${cc.name} (${fmtLap(lapMs)}) por límites de pista.`, [c.id]);
      else {
        const key = seg.name;
        if (c.segBest[key] == null || lapMs < c.segBest[key]) c.segBest[key] = lapMs;
        if (c.best === null || lapMs < c.best) c.best = lapMs;
        const segTop = Object.values(S.cars).reduce((m, x) => (x.id !== c.id && x.segBest[key] != null && (m === null || x.segBest[key] < m) ? x.segBest[key] : m), null);
        if (segTop === null || lapMs < segTop) ev(t1, 'fastest', quali ? `⏱️ ${cc.name} se pone primero en la ${seg.name}: ${fmtLap(lapMs)}.` : `⏱️ ${cc.name} marca el mejor tiempo: ${fmtLap(lapMs)} (${TYRES[c.tyre].name}).`, [c.id]);
      }
    }
    c.flags = {}; c.prevKind = kind;
    if (kind === 'in' && c.limp) { c.limp = false; c.tyre = null; c.age = 0; } // el juego pinchado se tira
    else if (kind === 'in' && input.features?.manual_hold && c.boxedByBoss) ev(t1, 'radio', `📻 ${cc.name} entra a boxes. Orden del jefe de equipo.`, [c.id]);
    if (kind === 'in') c.boxedByBoss = false;
    // orders_v2: entra a boxes al terminar la vuelta en curso (ya cumplida como vuelta cronometrada, sin in-lap)
    if (input.features?.orders_v2 && c.boxAfterLap && kind !== 'in') {
      c.boxAfterLap = false;
      if (input.features?.manual_hold && c.boxedByBoss) ev(t1, 'radio', `📻 ${cc.name} entra a boxes. Orden del jefe de equipo.`, [c.id]);
      c.boxedByBoss = false;
      c.where = 'garage'; c.garageAt = t1; c.inSince = t1 + (quali ? 20000 : 45000); c.tStart = null; c.tEnd = null; c.lapKind = null;
      return;
    }
    if (kind === 'in') { c.where = 'garage'; c.garageAt = t1; c.inSince = t1 + (quali ? 20000 : 45000); c.tStart = null; c.tEnd = null; c.lapKind = null; return; }
    c.lapKind = kind === 'out' ? (c.run?.kind === 'long' ? 'long' : 'push') : kind;
    c.sec = 0; c.tStart = t1; c.tEnd = null; c.lapStart = t1;
  }

  // Cierre de una tanda: eliminados, próxima tanda o fin de la sesión
  function closeSegment(seg) {
    // Si alguien sigue en una vuelta empezada antes de la bandera, se espera a que la termine
    if (Object.values(S.cars).some((c) => !c.out && !c.elim && c.where === 'track' && c.lapKind !== 'in')) {
      for (const c of Object.values(S.cars)) if (c.where === 'track' && !c.out && c.tEnd === null && c.sec === 0) c.lapKind = 'in';
      // seguimos procesando hasta que todos estén en vuelta de entrada o en boxes
      const pending = Object.values(S.cars).filter((c) => !c.out && !c.elim && c.where === 'track' && c.lapKind !== 'in');
      if (pending.length) { seg.flag = Math.min(...pending.map((c) => c.tEnd ?? c.tStart)) + 1; return true; }
    }
    const key = seg.name;
    const field = Object.values(S.cars).filter((c) => !c.elim);
    const ranked = field.map((c) => ({ c, t: c.segBest[key] ?? null })).sort((x, y) => (x.t ?? 9e9) - (y.t ?? 9e9) || x.c.id - y.c.id);
    for (const c of Object.values(S.cars)) if (c.where === 'track') {
      c.where = 'garage'; c.tStart = null; c.tEnd = null; c.boxAfterLap = false; c.boxedByBoss = false;
      if (c.limp) { c.limp = false; c.tyre = null; c.age = 0; } // el juego pinchado se tira
    }
    S.segDone.push(seg.name);
    if (seg.keep) {
      const gone = ranked.slice(seg.keep).map((x) => x.c);
      for (const c of gone) { c.elim = true; c.elimAt = S.segIdx; }
      ev(seg.flag, 'session', gone.length ? `🏁 Termina la ${seg.name}. Eliminados: ${gone.map((c) => ctx.cars[c.id].name).join(', ')}.` : `🏁 Termina la ${seg.name}. Pasan todos.`, gone.map((c) => c.id));
      S.segIdx += 1;
      const nx = S.segs[S.segIdx];
      const dry = !bestTyreFor(wxAt(nx.start).wet);
      for (const c of Object.values(S.cars)) if (!c.elim && !c.out) { c.runs = autoRuns(seed, c.id, S.segIdx, nx, true, dry); c.inSince = nx.start; }
      return true;
    }
    // Fin de la sesión
    S.done = true;
    if (quali) {
      const order = [];
      for (let i = S.segs.length - 1; i >= 0; i--) {
        const k = S.segs[i].name;
        const inSeg = Object.values(S.cars).filter((c) => !order.includes(c.id) && !(c.elimAt < i)) // cada uno, en la tanda donde quedó afuera (antes los de la Q1 salían por id)
          .sort((a, b) => (a.segBest[k] ?? 9e9) - (b.segBest[k] ?? 9e9) || a.id - b.id);
        for (const c of inSeg) if (!order.includes(c.id)) order.push(c.id);
      }
      const q = (c, n) => c.segBest['Q' + n] ?? null;
      S.quali = order.map((id, i) => { const c = S.cars[id]; const best = q(c, 3) ?? q(c, 2) ?? q(c, 1); return { pos: i + 1, driver_id: id, q1: q(c, 1), q2: q(c, 2), q3: q(c, 3), best, laps: c.laps }; });
      const pole = S.quali[0];
      ev(seg.flag, 'finish', `🏆 ¡${ctx.cars[pole.driver_id].name} se queda con la pole position! ${fmtLap(pole.best ?? 0)}.`, [pole.driver_id]);
    } else {
      const ranked2 = Object.values(S.cars).sort((a, b) => (a.best ?? 9e9) - (b.best ?? 9e9) || a.id - b.id);
      S.quali = ranked2.map((c, i) => ({ pos: i + 1, driver_id: c.id, q1: null, q2: null, q3: null, best: c.best, laps: c.laps }));
      ev(seg.flag, 'finish', '🏁 Bandera a cuadros: termina la sesión.');
    }
    S.results = S.quali.map((r) => ({ driver_id: r.driver_id, team_id: ctx.cars[r.driver_id].team_id, position: r.pos, pos: r.pos, status: 'fin', time_ms: r.best, best_ms: r.best }));
    S.finishT = seg.flag;
    S.t = seg.flag;
    return false;
  }
}

// ───────────────────────── Puntos de entrada (carrera o sesión) ─────────────────────────
/** Plan de clima de la sesión (lo mismo que usa el motor): para el radar de lluvia. No cambia la simulación. */
export function weatherPlan(input, seed) {
  return context(input, baseSeed(input, seed)).weather.map((w) => ({ rain: w.rain, wet: w.wet }));
}
/**
 * Carrera reanudada (input.resume = { at, seed, lap }): hasta `at` (ms) es la carrera original, con su semilla (ya pública) y sus
 * órdenes; desde ahí sigue con la semilla nueva (secreta hasta el final). La forma del día y el clima son siempre los originales.
 */
const baseSeed = (input, seed) => input.resume?.seed ?? seed;
export function initState(input, seed) { return isSession(input) ? initSession(input, seed) : initRace(input, baseSeed(input, seed)); }
export function advance(state, input, seed, decisions, horizon) {
  if (state.kind === 'session') return advanceSession(state, input, seed, decisions, horizon);
  const r = input.resume;
  if (!r) return advanceRace(state, input, seed, decisions, horizon);
  if (state.resumed) return advanceRace(state, input, seed, decisions, horizon, r.seed);
  const a = advanceRace(state, input, r.seed, decisions, Math.min(horizon, r.at));
  if (horizon <= r.at || state.done) return a;
  state.resumed = true;
  a.events.push({ seq: state.seq++, t: Math.round(r.at), lap: r.lap, kind: 'green', text: `🔄 La carrera se reanuda desde la vuelta ${r.lap}, con las diferencias, los neumáticos y el desgaste de ese momento.` });
  const b = advanceRace(state, input, seed, decisions, horizon, r.seed);
  return { laps: [...a.laps, ...b.laps], events: [...a.events, ...b.events], weather: [...a.weather, ...b.weather] };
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
  return { engine: ENGINE_VERSION, laps, events: all.events, weather: all.weather, results: state.results ?? [], quali: state.quali ?? [],
    fastest: state.fastest?.id ? { driver_id: state.fastest.id, lap: state.fastest.lap, ms: state.fastest.ms } : null, laps_total: state.kind === 'session' ? 0 : state.L,
    ...(Object.values(state.cars).some((c) => c.bag) ? { tyres: Object.values(state.cars).filter((c) => c.bag).map(bagLeft).sort((a, b) => a.driver_id - b.driver_id) } : {}) };
}

// Piezas que comparte el motor en tiempo real nuevo (rt.js)
export const kit = { DRY, SECTOR_SPLIT, TYRE_WINDOW, KIND_WEIGHTS, PU_REASON, worstPu, wearMs, raceWearPerLap, wearPerLap, lapScaleOf, usedWearIn, tyreLifeOf, wetPenalty, bestTyreFor, SET_ORDER, tyreBag, canNew, takeSet, returnSet, bagLeft,
  pick, corner, bagSets, bestRest, toPlan, autoPlan, knowledge, prepF, activeDecisions, isSession, KIND_MUL, sessionSegments, autoRuns, brainPractice, KEEP_NEW, clamp };
