// COPIA GENERADA de web/src/sim/rt.js — no editar acá (npm run sync:engine).
/**
 * CM'S F1 — motor EN TIEMPO REAL, paso a paso (cmsf1-rt/1).
 *
 * Diferencias con live.js (cmsf1-sim/9), que queda para las sesiones viejas:
 *  - NADA se decide antes. No hay semilla guardada: el azar de cada cosa se sortea en el momento en que pasa (`rnd`), también el
 *    clima (las nubes aparecen en el radar unos minutos antes y algunas se desvían) y la forma del piloto (cambia vuelta a vuelta).
 *  - La vuelta se corre en 20 tramos (~4,5 s cada uno) en vez de 3 sectores. En cada tramo cambian el desgaste, la temperatura de la
 *    goma, los frenos y la batería, y se vuelven a leer las órdenes: una orden vale desde el tramo siguiente.
 *  - Las decisiones pesan más: ritmo, batería, cuándo parar y cuidar frenos y gomas mueven más tiempo que la suerte. Sin orden del
 *    jefe, el automático maneja todo eso con lo mismo que se ve en el muro.
 *  - Frenos: suben atacando o pegado a otro auto y se enfrían en menos de una vuelta si se levanta o se va con aire limpio.
 *  - Los atributos del auto actúan donde corresponde: motor y resistencia en las rectas, carga y agarre en las curvas.
 *
 * El estado es JSON puro y conserva los campos que leen la base y la página (tStart/tEnd del SECTOR, secMs, wear, bat, brk…).
 * `tr` = camino reciente de cada auto: [[p, t, boxes?], …] con p = vueltas + avance (cada sector vale un tercio).
 */
import { TYRES, makeRng, carScore, driverProfile, fmtGap, fmtLap, puRiskMul, kit } from './live.js';

const { DRY, SECTOR_SPLIT, KIND_WEIGHTS, PU_REASON, worstPu, wearMs, raceWearPerLap, usedWearIn, tyreLifeOf, wetPenalty, bestTyreFor, SET_ORDER, tyreBag, canNew, takeSet, returnSet, bagLeft,
  pick, corner, bagSets, bestRest, toPlan, autoPlan, knowledge, prepF, activeDecisions, isSession, KIND_MUL, sessionSegments, autoRuns, brainPractice, KEEP_NEW, clamp } = kit;

export const ENGINE_VERSION = 'cmsf1-rt/1';

// ───────────────────────── Azar ─────────────────────────
/** Envuelve un generador uniforme [0,1). En el servidor es criptográfico; en las pruebas, uno con semilla. */
export function makeRnd(u = Math.random) {
  const r = {
    u, int: (lo, hi) => lo + Math.floor(u() * (hi - lo + 1)), chance: (p) => u() < p,
    n: () => { let s = 0; for (let i = 0; i < 6; i++) s += u(); return (s - 3) * 1.4142135623730951; },
    hex: () => { let h = ''; for (let i = 0; i < 32; i++) h += Math.floor(u() * 16).toString(16); return h; },
  };
  return r;
}
export function cryptoRnd() { return makeRnd(() => { const a = crypto.getRandomValues(new Uint32Array(2)); return (a[0] * 2097152 + (a[1] >>> 11)) / 9007199254740992; }); }

// ───────────────────────── La vuelta en tramos ─────────────────────────
const PARTS = [7, 7, 6], M = 20;
const SEC = [], INN = [];
PARTS.forEach((n, s) => { for (let i = 0; i < n; i++) { SEC.push(s); INN.push(i); } });
/** Reparto de la vuelta entre los sectores: el real del circuito si viene cargado (`circuit.sectors`), si no el de siempre. */
const splitOf = (c) => { const x = c.sectors; return Array.isArray(x) && x.length === 3 && x.every((v) => v > 0.1 && v < 0.7) && Math.abs(x[0] + x[1] + x[2] - 1) < 0.002 ? x : SECTOR_SPLIT; };
const PROG = [...SEC.map((_, k) => (SEC[k] + INN[k] / PARTS[SEC[k]]) / 3), 1];
const LAST = M - 1; // el último tramo empieza en la entrada de boxes
const VSC_END = 13, SC_OUT = 14; // tramos de la última vuelta neutralizada: aviso del VSC y entrada del Safety Car a boxes
/** Rectas de cada tipo de circuito, y los tramos donde se puede intentar pasar (el final de cada recta principal). */
const LAYOUT = {
  velocidad: { straight: [19, 0, 1, 5, 6, 10, 11, 16], zones: [[0, 1], [10, 11], [5, 6], [16]], pass: [2, 7, 12] },
  mixto: { straight: [19, 0, 5, 10, 16], zones: [[0], [10], [5], [16]], pass: [1, 6, 11] },
  lento: { straight: [19, 0, 10], zones: [[0], [10]], pass: [1, 6, 11] },
};
/** Dónde se pasa de verdad en cada circuito: sus tres frenadas más fuertes, medidas en la pista 3D. Los que no están usan las del tipo de circuito. */
const PASS = {
  'albert-park': [3, 14, 16], 'austin': [0, 8, 11], 'autodromo-oscar-y-juan-galvez': [9, 12, 17], 'baku': [0, 4, 9],
  'barcelona': [1, 8, 14], 'barcelona-catalunya': [1, 8, 14], 'buenos-aires-callejero': [3, 11, 17], 'circuito-callejero-de-buenos-aires': [3, 11, 17],
  'gilles-villeneuve': [0, 6, 13], 'hermanos-rodriguez': [2, 7, 15], 'hockenheim': [2, 7, 11], 'hungaroring': [1, 4, 15],
  'imola': [0, 6, 16], 'interlagos': [0, 5, 15], 'istanbul-park': [7, 12, 16], 'jeddah': [0, 7, 17],
  'jeddah-corniche': [0, 7, 17], 'las-vegas': [0, 5, 16], 'losail': [1, 7, 17], 'madrid': [0, 5, 16],
  'marina-bay': [6, 14, 17], 'miami-autodrome': [0, 10, 17], 'montecarlo': [0, 5, 12], 'montreal': [0, 6, 13],
  'monza': [1, 6, 13], 'oscar-y-juan-galvez': [9, 12, 17], 'portimao': [2, 6, 14], 'red-bull-ring': [1, 5, 9],
  'sakhir': [1, 4, 17], 'sepang': [1, 11, 18], 'shanghai': [0, 5, 16], 'silverstone': [2, 6, 17],
  'spa-francorchamps': [0, 6, 18], 'suzuka': [9, 15, 17], 'yas-marina': [4, 8, 15], 'zandvoort': [0, 10, 14],
};
export const TUNE = {
  pace: { push: -430, normal: 0, conserve: 380 },
  ers: { attack: { ms: -560, bat: -17 }, balanced: { ms: 0, bat: 1.5 }, recharge: { ms: 340, bat: 19 } },
  brake: { base: 46, push: 30, conserve: -20, lento: 9, velocidad: -5, close: 13, neutral: -32, rate: 0.085 },
  pass: 0.25, reach: 460, // chance base de pasar y desde qué distancia (ms) se intenta en la frenada
  tyreOpt: { S: 95, M: 100, H: 105, I: 72, W: 62 },
};

// Parar con Safety Car o VSC (es una oportunidad, nunca una obligación): con menos de `fresh` % de desgaste no para; si no, tiene que ganar
// `min` ms, `young` más si la goma está joven (< 35 %) y `place` más por cada auto que lo pasaría y que no tiene pinta de parar.
const RAIN_PIT = { min: 500, place: 300, again: 12000 }; // lluvia: ganancia mínima, por puesto que pierde y para volver a parar enseguida
const SC_PIT = { fresh: 20, min: 2000, young: 3000, place: 500 };

export function context(input) {
  const circuit = input.circuit, L = Math.max(3, circuit.laps), base = circuit.base_lap_ms;
  const lay = LAYOUT[circuit.kind] ?? LAYOUT.mixto, w = KIND_WEIGHTS[circuit.kind] ?? KIND_WEIGHTS.mixto;
  const k = { car: base * 0.00036, driver: base * 0.00026, sigma: base * 0.0048 };
  const split = splitOf(circuit), FR = SEC.map((s) => split[s] / PARTS[s]), isStraight = FR.map((_, i) => lay.straight.includes(i));
  // Cuánto de recta tiene cada tramo: lo medido en ese circuito (`circuit.full`, % a fondo) o las rectas del tipo de circuito.
  // `share` es el promedio de la vuelta: lo que el auto gana en total no cambia, cambia dónde lo gana.
  const real = Array.isArray(circuit.full) && circuit.full.length === M && circuit.full.every((v) => v >= 0 && v <= 100), fast = isStraight.map((x, i) => (real ? circuit.full[i] / 100 : x ? 1 : 0));
  const share = clamp(fast.reduce((a, x, i) => a + x * FR[i], 0), 0.02, 0.98);
  const teamName = Object.fromEntries((input.teams ?? []).map((t) => [t.id, t.name]));
  const byTeam = {}, byDriver = {};
  for (const c of input.cars ?? []) if (c.driver_id == null) byTeam[c.team_id] = c; else byDriver[c.driver_id] = c;
  const cars = {};
  for (const d of [...input.drivers].sort((a, b) => a.id - b.id)) {
    const car = byDriver[d.id] ?? byTeam[d.team_id] ?? { power: 50, drag: 50, downforce: 50, grip: 50, efficiency: 50, tyre_wear: 50, reliability: 50, pit_crew: 50 };
    const st = (car.power - 50) * w.power + (50 - car.drag) * w.drag, co = (car.downforce - 50) * w.downforce + (car.grip - 50) * w.grip, ef = (car.efficiency - 50) * w.efficiency;
    const know = knowledge(input, d.id, base);
    cars[d.id] = { id: d.id, name: d.name, team_id: d.team_id, team: teamName[d.team_id] ?? '', profile: driverProfile(d.rating), car, wearF: 1.3 - (car.tyre_wear / 100) * 0.6,
      carDelta: (carScore(car, circuit.kind) - 50) * k.car + know,
      seg: fast.map((x) => ((st * x) / share + (co * (1 - x)) / (1 - share)) * k.car + ef * k.car + know), // ms por vuelta que gana en ese tramo
      ...(input.prep?.[d.id] ? { prep: input.prep[d.id] } : {}) };
  }
  // Zonas de DRS cargadas en el circuito, repartidas en las rectas
  const z = circuit.drs_zones ?? 1, nz = Math.min(lay.zones.length, Array.isArray(z) ? z.length : Number(z) || 0), drs = {};
  lay.zones.slice(0, nz).forEach((list, i) => { for (const x of list) drs[x] = i + 1; });
  return { circuit, L, base, k, FR, cars, teamName, sprint: !!input.race?.sprint, degScale: (circuit.real_laps || L) / L, isStraight, drs, zoneLen: (i) => lay.zones[i - 1].length, pass: PASS[circuit.slug] ?? lay.pass, corners: M - lay.straight.length };
}

// ───────────────────────── Clima: se decide mientras pasa ─────────────────────────
const WX_STEP = 15000;
function wxInit(input, R0, dur) {
  const R = input.plan_seed ? makeRnd(makeRng(input.plan_seed).u) : R0; // el pronóstico que ya se mostró antes de largar
  const b = input.weather ?? { air_c: 22, track_c: 32, wind_kmh: 5, wind_dir: 0, humidity: 50, rain_prob: 0 };
  const lam = (-Math.log(1 - Math.min(0.96, (b.rain_prob ?? 0) / 100)) * 1.25) / Math.max(1, dur);
  const wx = { t: 0, air: b.air_c, track: b.track_c, wind: b.wind_kmh, dir: b.wind_dir, hum: b.humidity, rain: 0, wet: 0, lam, dur, prob: b.rain_prob ?? 0, cells: [] };
  if (R.chance(1 - Math.exp(-lam * 420000))) wx.cells.push(cloud(input, R, R.u() * 420000)); // lo que ya se ve en el radar al largar
  return wx;
}
const cloud = (input, R, at) => ({ at: Math.round(at), len: Math.round(input.circuit.base_lap_ms * (3 + R.u() * 12)), peak: Math.round((0.35 + R.u() * 0.6) * 100) / 100 });
/** Avanza el clima hasta t. Devuelve los avisos (empieza a llover / se seca). */
function wxTo(S, input, R, t) {
  const wx = S.wx, news = [];
  while (wx.t + WX_STEP <= t) {
    wx.t += WX_STEP; const dt = WX_STEP / input.circuit.base_lap_ms, wasRain = wx.rain, wasWet = wx.wet;
    if (wx.cells.length < 3 && wx.t < wx.dur * 1.3 && R.chance(wx.lam * WX_STEP)) wx.cells.push(cloud(input, R, wx.t + 240000 + R.u() * 300000));
    wx.cells = wx.cells.filter((c) => c.at + c.len > wx.t && !(c.at > wx.t && R.chance(0.0125))); // algunas nubes se desvían antes de llegar
    let i = 0;
    for (const c of wx.cells) if (wx.t >= c.at) i = Math.max(i, c.peak * Math.min(1, (wx.t - c.at + WX_STEP) / 45000, (c.at + c.len - wx.t) / 45000 + 0.25) * (0.75 + 0.25 * R.u()));
    wx.rain = i;
    wx.wet = clamp(i > 0 ? wx.wet + i * 0.32 * dt : wx.wet - (0.06 + (wx.track - 15) * 0.002) * dt, 0, 1);
    if (bestTyreFor(wx.wet)) wx.moj = true; // carrera de mojado: ya no obliga a parar ni a usar dos compuestos
    wx.air += R.n() * 0.15 * Math.sqrt(dt) - (i > 0 ? 0.25 * dt : 0);
    wx.track += (wx.air + 9 - wx.track) * 0.15 * dt + R.n() * 0.2 * Math.sqrt(dt) - (i > 0 ? 1.2 * dt : 0);
    wx.wind = clamp(wx.wind + R.n() * 1.2 * Math.sqrt(dt), 0, 60); wx.dir = (wx.dir + Math.round(R.n() * 6 * Math.sqrt(dt)) + 360) % 360;
    wx.hum = clamp(wx.hum + (i > 0 ? 2.5 : -0.4) * dt + R.n() * 0.6 * Math.sqrt(dt), 15, 100);
    if (i > 0 && wasRain === 0) news.push([wx.t, `🌧️ Empieza a llover. Pista ${wx.wet > 0.5 ? 'muy mojada' : 'húmeda'}.`]);
    else if (wasWet > 0.2 && wx.wet <= 0.2 && i === 0) news.push([wx.t, '☀️ La pista se está secando: llega el momento de los neumáticos de seco.']);
  }
  return news;
}
const wxNow = (wx) => ({ air_c: Math.round(wx.air * 10) / 10, track_c: Math.round(wx.track * 10) / 10, wind_kmh: Math.round(wx.wind), wind_dir: wx.dir, humidity: Math.round(wx.hum), rain: Math.round(wx.rain * 100), wet: Math.round(wx.wet * 100) / 100 });
const wxChance = (wx, now) => (now.rain > 0 ? 100 : clamp(Math.round(wx.prob * 0.7 + Math.max(0, now.humidity - 60) * 0.8 + now.wet * 40), 0, 100));
/** Lo que muestra el radar: ahora y las nubes que se ven venir (tramos de una vuelta base desde el inicio; lo que ya pasó, en cero). */
export function radar(state, input) {
  const wx = state.wx, base = input.circuit.base_lap_ms, from = Math.floor(wx.t / base), out = [];
  for (let i = 0; i <= from + Math.ceil(780000 / base); i++) {
    const t = i * base, c = i < from ? null : wx.cells.find((x) => t >= x.at && t < x.at + x.len);
    out.push(i === from || i === from - 1 ? { rain: Math.round(wx.rain * 100), wet: Math.round(wx.wet * 100) / 100 } : { rain: c ? Math.round(c.peak * 100) : 0, wet: 0 });
  }
  return out;
}

// ───────────────────────── Goma, frenos y batería: cambian en cada tramo ─────────────────────────
const r1 = (x) => Math.round(x * 10) / 10, r2 = (x) => Math.round(x * 100) / 100;
/** Milisegundos por vuelta que cuesta la temperatura de la goma. Fría no agarra; pasada de temperatura patina. */
function tempMs(tyre, tt) { const d = tt - (TUNE.tyreOpt[tyre] ?? 100); return d < -8 ? Math.min(1600, (-8 - d) * 42) : d > 7 ? (d - 7) * 30 : 0; }
const brakeMs = (b) => (b > 70 ? (b - 70) * 28 : 0);
/** Un tramo de temperatura de goma. mode: push | normal | conserve | slow. */
function stepTyreTemp(c, track, mode, close, wet) {
  const opt = TUNE.tyreOpt[c.tyre] ?? 100, win = kit.TYRE_WINDOW[c.tyre];
  const goal = opt + (win == null ? 0 : clamp((track - win) * 0.45, -9, 12)) + ({ push: 6, normal: 0, conserve: -7, slow: -26 }[mode] ?? 0) + (close ? 5 : 0) - (win != null ? wet * 30 : 0);
  c.tt = r1((c.tt ?? opt - 20) + (goal - (c.tt ?? opt - 20)) * 0.13);
}
function stepBrakes(c, kind, mode, close) {
  const B = TUNE.brake, goal = clamp(B.base + (B[kind] ?? 0) + (mode === 'slow' ? B.neutral : B[mode] ?? 0) + (close && mode !== 'slow' ? B.close : 0), 8, 100);
  const b = c.brk ?? 30; c.brk = r1(clamp(b + (goal - b) * B.rate * (goal < b ? 1.5 : 1), 0, 100)); // enfriar es más rápido que calentar
}
/** Suma el camino recorrido (para dibujar el auto exacto, sin estimar). */
function trail(c, p, t, mark = 0) { (c.tr ??= []).push(mark ? [r4(p), Math.round(t), mark] : [r4(p), Math.round(t)]); if (c.tr.length > 7) c.tr.shift(); }
const r4 = (x) => Math.round(x * 10000) / 10000;

// ═════════════════════════ Carrera ═════════════════════════

function initRace(input, R) {
  const X = context(input), ids = Object.keys(X.cars).map(Number).sort((a, b) => a - b);
  const wx = wxInit(input, R, X.L * X.base), w0 = wxNow(wx), seed = input.plan_seed ?? R.hex(); // plan_seed: sólo para que el plan del automático sea el que ya vio el jefe
  let grid = [...new Set(input.grid ?? [])].filter((id) => X.cars[id]);
  if (grid.length < ids.length) {
    const rest = ids.filter((id) => !grid.includes(id)).map((id) => { const c = X.cars[id]; return { id, t: X.base - c.carDelta - (c.profile.pace - 70) * X.k.driver + R.n() * X.k.sigma * (1.5 - c.profile.consistency / 100) }; });
    grid = [...grid, ...rest.sort((a, b) => a.t - b.t || a.id - b.id).map((x) => x.id)];
  }
  for (const pen of input.grid_penalties ?? []) for (const id of ids.filter((x) => X.cars[x].team_id === pen.team_id && (pen.driver_id == null || pen.driver_id === x))) {
    const i = grid.indexOf(id); if (i < 0) continue;
    grid = [...grid.slice(0, i), ...grid.slice(i + 1)]; grid.splice(Math.min(grid.length, i + pen.places), 0, id);
  }
  const pits = (input.pit_start ?? []).map((x) => x.driver_id);
  if (pits.length) grid = [...grid.filter((id) => !pits.includes(id)), ...grid.filter((id) => pits.includes(id))];
  const cars = {};
  grid.forEach((id, i) => {
    const cc = X.cars[id], plan = autoPlan(seed, cc, { ...X, weather: [w0] }, input), bag = tyreBag(input, id), need = bestTyreFor(w0.wet);
    const first = bag ? takeSet(bag, need ?? plan[0].tyre, !(plan[0].set === 'used' && !need)) : { tyre: need ?? plan[0].tyre, age: 0 };
    const t0 = i * 260, c = { id, grid: i + 1, laps: 0, k: 0, sec: 0, a: t0, b: null, tStart: t0, tEnd: null, lapStart: t0, secMs: [0, 0, 0], tyre: first.tyre, age: first.age, used: [first.tyre], ...(bag ? { bag } : {}),
      wear: usedWearIn(input, first.tyre, first.age, id, X.L), tt: (TUNE.tyreOpt[first.tyre] ?? 100) - 16, brk: 30, bat: 100, form: 0, pits: 0, plan, stint: 0, pitThisLap: null, out: false, outLap: null, reason: null,
      penMs: 0, warnings: 0, damage: 0, best: null, stuck: 0, held: 0, rainCall: 0, done: false, finalT: null, pace: 'normal', ers: 'balanced', tr: [] };
    if (pits.includes(id)) c.pitStart = true; else c.react = Math.round(clamp(0.33 - (cc.profile.pace - 50) * 0.0026 + R.n() * 0.035, 0.15, 0.45) * 1000) / 1000;
    cars[id] = c;
  });
  return { v: 10, L: X.L, t: 0, seq: 0, grid, cars, wx, flag: { kind: 'verde', untilLap: 0, since: 0 }, red: false, fastest: { ms: null, id: null, lap: 0 }, line: {}, cross: {}, leaderLap: 0, finishT: null, wxLap: 0, done: false, results: null };
}

function advanceRace(S, input, R, decisions, horizon) {
  const X = context(input), out = { laps: [], events: [], weather: [] }, L = X.L, F = input.features ?? {}, ph = input.physics ?? {};
  if (S.done) return out;
  const ev = (t, lap, kind, text, extra = {}) => { out.events.push({ seq: S.seq++, t: Math.max(0, Math.round(t)), lap, kind, text, ...extra }); };
  const nm = (id) => X.cars[id]?.name ?? 'Un piloto', secTxt = (x) => x.toFixed(3).replace('.', ',');
  if (S.seq === 0 && horizon >= 0) {
    ev(0, 1, 'start', `¡Luces apagadas y arranca el ${input.race.name}!${S.grid.length ? ` ${nm(S.grid[0])} larga desde la pole.` : ''}`);
    const re = Object.values(S.cars).filter((c) => c.react != null).sort((a, b) => a.react - b.react || a.id - b.id);
    if (re.length) {
      const top = re.slice(0, 3), worst = re.at(-1);
      ev(1200, 1, 'reaction', `⏱️ Reacción en la largada: ${top.map((c) => `${nm(c.id)} ${secTxt(c.react)} s`).join(' · ')}. El más lento: ${nm(worst.id)} ${secTxt(worst.react)} s.`, { drivers: [...top.map((c) => c.id), worst.id], reactions: Object.fromEntries(re.map((c) => [c.id, c.react])) });
    }
    for (const pen of input.grid_penalties ?? []) ev(0, 1, 'penalty', `🟨 ${pen.driver_id != null && X.cars[pen.driver_id] ? nm(pen.driver_id) : X.teamName[pen.team_id] ?? 'Un equipo'} larga con ${pen.places} lugares de penalización${pen.reason ? ` (${pen.reason})` : ''}.`, pen.driver_id != null ? { drivers: [pen.driver_id] } : {});
    for (const x of input.pit_start ?? []) if (X.cars[x.driver_id]) ev(0, 1, 'penalty', `🚧 ${nm(x.driver_id)} larga desde la calle de boxes${x.reason ? ` (${x.reason})` : ''}.`, { drivers: [x.driver_id] });
  }
  const running = () => Object.values(S.cars).filter((c) => !c.out && !c.done);

  for (let guard = 0; guard < 400000; guard++) {
    let c = null, t = Infinity, end = false;
    for (const x of running()) { const e = x.b !== null, y = e ? x.b : x.a; if (y < t || (y === t && ((e && !end) || (e === end && x.id < c.id)))) { c = x; t = y; end = e; } }
    if (!c) { finish(); break; }
    const red = (decisions ?? []).find((d) => d.kind === 'red' && d.t > (S.lastRedDec ?? -1));
    if (red && red.t <= t && red.t <= horizon) { S.lastRedDec = red.t; raceRed(red.t, Math.max(1, S.leaderLap), ' por decisión de dirección de carrera', Number(red.value?.minutes) || 10); continue; }
    if (t > horizon) break;
    for (const [tw, text] of wxTo(S, input, R, t)) ev(tw, S.leaderLap + 1, 'weather', text);
    if (end) endSeg(c, X.cars[c.id]); else startSeg(c, X.cars[c.id]);
  }
  S.t = Math.max(S.t, Math.min(horizon, S.done ? S.finishT ?? horizon : horizon));
  return out;

  function letPass(c, t0, lap) {
    const d = (decisions ?? []).filter((x) => x.driver_id === c.id && x.kind === 'let_pass' && x.t <= t0).pop();
    if (!d) return null;
    S.lp ??= {};
    const o = (S.lp[`${c.id}:${d.t}`] ??= { giver: c.id, mate: Number(d.value?.for), from: lap, lifts: 0, done: false });
    if (o.done) return null;
    const m = S.cars[o.mate];
    if (!m || m.out || m.done || X.cars[o.mate].team_id !== X.cars[c.id].team_id || lap > o.from + 2) {
      o.done = true;
      if (m && !m.out) c.pend.push(['radio', `📻 ${nm(c.id)} no pudo dejar pasar a ${nm(o.mate)}: no estaba lo bastante cerca.`, [c.id, o.mate]]);
      return null;
    }
    return o;
  }

  // ¿Conviene parar en esta vuelta? Compara con el modelo real de desgaste parar ya contra seguir y parar cuando toque.
  function thinkPit(c, cc, lap, w, lossNow) {
    const left = L - lap; if (left <= 0) return null;
    const o = { left, sets: bagSets(input, c, L), usedDry: c.used, stopMs: X.circuit.pit_loss_ms + 2900, trackC: w.track_c, needTwo: !X.sprint && !S.wx.moj };
    const now = bestRest(input, X, cc, { ...o, cur: null });
    if (!now) return null;
    if (!DRY.includes(c.tyre) || c.limp) return { gain: Infinity, stints: now.stints };
    const stay = bestRest(input, X, cc, { ...o, cur: { tyre: c.tyre, wear: c.wear } });
    return { gain: stay ? stay.cost - now.cost - lossNow : Infinity, stints: now.stints };
  }
  // El plan lo armó el jefe (estrategia cargada o cambiada desde el muro): el automático no le agrega ni le saca paradas
  function bossPlan(c, dec) { return !!dec.plan || (input.custom_strategies ?? []).some((x) => x.driver_id === c.id && (x.stops?.length || X.sprint)) || (input.strategies ?? []).some((x) => x.driver_id === c.id && x.plan); }
  /** Con Safety Car: ¿cuánto gana si adelanta a esta vuelta la próxima parada de SU plan (mismas gomas, misma cantidad de paradas)? */
  function earlyGain(c, cc, lap, w, lossNow) {
    const next = c.plan[c.stint + 1], target = c.plan[c.stint].until, end = Math.min(L, next.until); if (target <= lap) return Infinity;
    const cost = (t, wear, n) => { const rate = raceWearPerLap(t, 'race_normal', w.track_c, cc.wearF, prepF(cc, t), L, input.circuit); let ms = 0; for (let i = 0; i < n; i++) { const x = wear + i * rate; ms += TYRES[t].offset + wearMs(t, x) + (x > 82 ? (x - 82) * 900 : 0); } return ms; };
    return cost(c.tyre, c.wear, target - lap) + cost(next.tyre, 0, end - target) - cost(next.tyre, 0, end - lap) + X.circuit.pit_loss_ms + 2900 - lossNow;
  }
  /** Cuántos autos lo pasan si para ahora y no parecen tener que parar (goma con menos de 45 % de desgaste: se ve por las vueltas que lleva). */
  function scTraffic(c, loss) {
    const at = (x) => x.laps + PROG[x.k], me = at(c); let n = 0;
    for (const o of running()) { const gap = (me - at(o)) * X.base; if (o.id !== c.id && gap >= 0 && gap < loss && !o.pitThisLap && o.wear < 45) n += 1; }
    return n;
  }
  /**
   * Lluvia: ¿conviene cambiar en esta vuelta, y a qué? Estima el agua de cada vuelta que falta con lo que ya se ve en el radar y compara seguir
   * (y cambiar cuando toque) contra parar ahora, con lo que cuesta cada parada. `to`: 'I', 'W' o 'D' (seco). `gain` en ms.
   */
  function rainPlan(c, lap, w, lossNow) {
    const n = L - lap; if (n <= 0) return null;
    const wx = S.wx, slow = S.flag.kind === 'verde' ? 0 : Math.max(0, S.flag.untilLap - lap), wet = []; let x = wx.wet, t = wx.t;
    for (let i = 0; i < n; i++) {
      const from = x, end = t + X.base * (i < slow ? 1.4 : 1.08);
      while (t < end) { t += WX_STEP; const r = Math.max(0, ...wx.cells.map((q) => (t >= q.at && t < q.at + q.len ? q.peak * 0.87 : 0))), dt = WX_STEP / X.base; x = clamp(r > 0 ? x + r * 0.32 * dt : x - (0.06 + (w.track_c - 15) * 0.002) * dt, 0, 1); }
      wet.push((from + x) / 2);
    }
    const G = ['D', 'I', 'W'], ms = (g, i) => (wetPenalty(g === 'D' ? 'M' : g, wet[i]) + (g === 'D' ? 0 : TYRES[g].offset)) * (i < slow ? 0.12 : 1); // detrás del Safety Car casi no se nota
    const stop = X.circuit.pit_loss_ms + 2900, cur = DRY.includes(c.tyre) ? 'D' : c.tyre;
    let V = { D: 0, I: 0, W: 0 };
    for (let i = n - 1; i > 0; i--) { const run = Object.fromEntries(G.map((g) => [g, ms(g, i) + V[g]])), best = Math.min(...G.map((g) => run[g])); V = Object.fromEntries(G.map((g) => [g, Math.min(run[g], best + stop)])); }
    const at = Object.fromEntries(G.map((g) => [g, ms(g, 0) + V[g]])), to = G.filter((g) => g !== cur).sort((a, b) => at[a] - at[b])[0], best = G.reduce((a, b) => (at[b] < at[a] ? b : a));
    return { to, best, gain: at[cur] - at[to] - lossNow };
  }
  /** Puestos que pierde si para ahora: los que vienen cerca y ya tienen esa goma cuentan enteros; los que también tendrían que parar, la mitad. */
  function rainTraffic(c, to, loss) {
    const at = (x) => x.laps + PROG[x.k], me = at(c); let n = 0;
    for (const o of running()) { const gap = (me - at(o)) * X.base; if (o.id !== c.id && gap >= 0 && gap < loss && !o.pitThisLap) n += (to === 'D' ? DRY.includes(o.tyre) : o.tyre === to) ? 1 : 0.5; }
    return n;
  }
  function setRest(c, lap, stints, inc) { c.plan = [...c.plan.slice(0, c.stint), ...(inc ? [{ ...(c.plan[c.stint] ?? { tyre: c.tyre }), until: lap }] : []), ...toPlan(stints, lap)]; }

  /** Automático: ritmo según gomas, frenos y con quién pelea (se revisa al empezar cada sector). */
  function autoPace(c, cc, lap, gapA, gapB, w) {
    if (c.limp) return 'conserve';
    const until = c.plan[c.stint]?.until ?? L, need = Math.max(0, Math.min(until, L) - c.laps), rate = c.wearN ?? raceWearPerLap(c.tyre, 'race_normal', w.track_c, cc.wearF, prepF(cc, c.tyre), L, input.circuit);
    const spare = 74 - c.wear - need * rate, last = L - lap < 4, was = c.pace;
    if (c.brk > (was === 'conserve' ? 58 : 76)) return 'conserve';
    if (spare < -7 && !last) return 'conserve';
    const fight = (gapA != null && gapA < 1500) || (gapB != null && gapB < 1100), under = c.plan[c.stint + 1] && need <= 2 && need > 0;
    if (c.brk < (was === 'push' ? 74 : 62) && ((fight && spare > 3) || (under && c.wear < 74) || (last && spare > 2 && fight))) return 'push';
    return 'normal';
  }
  function autoErs(c, k, gapA, gapB, pace) {
    const st = X.isStraight[k];
    if (c.bat <= 6 || c.limp || (pace === 'conserve' && c.bat < 60)) return 'recharge';
    if (st && ((gapA != null && gapA < 1100 && c.bat > 14) || (gapB != null && gapB < 900 && c.bat > 20))) return 'attack';
    if (L - c.laps <= 2 && c.bat > 20) return 'attack';
    if (st && c.bat > 32) return 'attack'; // la energía guardada no sirve de nada en la meta
    if (!st && c.bat < 40) return 'recharge';
    return 'balanced';
  }

  // ── Empieza un tramo
  function startSeg(c, cc) {
    const lap = c.laps + 1, k = c.k, s = SEC[k], f = X.FR[k], t0 = c.a, w = wxNow(S.wx), dec = activeDecisions(decisions, c.id, t0), flag = S.flag.kind, green = flag === 'verde', p = cc.profile;
    if (k === 0 && lap > S.wxLap) { S.wxLap = lap; out.weather.push({ lap, ...w, rain_prob: wxChance(S.wx, w), flag, t: Math.round(t0) }); }
    c.pend = []; c.note = null;
    if (dec.plan && Array.isArray(dec.plan.stints)) {
      const good = dec.plan.stints.filter((x) => TYRES[x?.tyre] && Number.isFinite(Number(x.until)));
      if (good.length) c.plan = good.map((x) => ({ tyre: x.tyre, until: clamp(Math.round(Number(x.until)), 1, L), ...(x.set === 'used' ? { set: 'used' } : {}) }));
    }
    if (F.team_radios) {
      S.radioSeen ??= {};
      for (const d of (decisions ?? []).filter((x) => x.driver_id === c.id && (x.kind === 'radio' || x.kind === 'pilot_radio') && x.t <= t0 && !S.radioSeen[x.id ?? `${c.id}:${x.t}`]).sort((x, y) => x.t - y.t || (x.id ?? 0) - (y.id ?? 0))) {
        S.radioSeen[d.id ?? `${c.id}:${d.t}`] = 1;
        const txt = String(d.value?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 180);
        if (txt) ev(t0, lap, 'radio', `📻 ${cc.name}: ${txt}`, { drivers: [c.id] });
      }
    }
    if (dec.defend && dec.defend.t !== c.defT) {
      c.defT = dec.defend.t; c.defFor = dec.defend.for; c.defUntil = c.laps + k / M + 2;
      ev(t0, lap, 'radio', `📻 ${cc.name} defiende la posición con todo. Orden del jefe de equipo.`, { drivers: dec.defend.for ? [c.id, dec.defend.for] : [c.id] });
    }
    const here = c.laps + k / M, defending = c.defUntil != null && here <= c.defUntil;

    // Los autos que entraron a este tramo justo antes (el que lo termina último es el que está adelante)
    const line = (S.line[k] ?? []).filter((x) => x.id !== c.id && !S.cars[x.id].out && x.end > t0 - 6000).sort((x, y) => y.end - x.end || x.id - y.id);
    const near = line[0], gapA = near && t0 >= near.t0 && S.cars[near.id].laps >= c.laps ? t0 - near.t0 : null;
    if (gapA != null) S.cars[near.id].rear = { gap: Math.round(gapA), t: Math.round(t0) };
    const gapB = c.rear && t0 - c.rear.t < X.base * 0.4 ? c.rear.gap : null;
    const close = green && gapA != null && gapA < 1000;

    if (INN[k] === 0 || dec.pace !== c.paceDec) c.pace = dec.pace ?? (dec.manual ? 'normal' : autoPace(c, cc, lap, gapA, gapB, w));
    c.paceDec = dec.pace;
    let ers = 'balanced';
    if (ph.ers) { ers = dec.ers ?? autoErs(c, k, gapA, gapB, c.pace); if ((ers === 'attack' && c.bat <= 0.5) || (ers === 'recharge' && c.bat >= 99.5)) ers = 'balanced'; c.ers = ers; }

    // Forma del piloto: va cambiando vuelta a vuelta y siempre tiende a su nivel
    if (k === 0) c.form = Math.round((c.form * 0.88 + R.n() * X.base * 0.00055) * 10) / 10;
    const fuel = (1 - (lap - 1 + PROG[k]) / L) * (2600 - cc.car.efficiency * 6);
    let lapMs = X.base - cc.seg[k] - (p.pace - 70) * X.k.driver - c.form + fuel + TYRES[c.tyre].offset + wearMs(c.tyre, c.wear) + wetPenalty(c.tyre, w.wet) + w.wet * 6500 + c.damage + TUNE.pace[c.pace];
    if (ph.tyre) lapMs += tempMs(c.tyre, c.tt);
    if (ph.brakes) lapMs += brakeMs(c.brk);
    if (ph.evo) lapMs -= Math.min(S.rubber ?? 0, 30) * 22;
    if (green && ph.ers) lapMs += TUNE.ers[ers].ms;
    if (defending) lapMs += 180;
    let t = lapMs * f + R.n() * X.k.sigma * (1.5 - p.consistency / 100) * (lap === 1 ? 2.2 : 1) * 0.224;
    // DRS (a menos de un segundo al empezar la zona) y aire sucio
    const zone = X.drs[k];
    if (zone !== c.drsZ) { c.drsZ = zone; c.drs = !!(zone && ph.drs && close && w.wet < 0.2 && lap >= Math.max(3, S.drsFrom ?? 3)); c.drsTrain = c.drs && !!S.cars[near.id].drs && S.cars[near.id].laps === c.laps; }
    if (c.drs) { t -= (c.drsTrain ? 60 : 180) / X.zoneLen(zone); c.drsLast = here; }
    c.dirty = false;
    if (close && w.wet < 0.2 && ph.dirty) {
      const n1 = clamp((1000 - gapA) / 1000, 0, 1);
      if (X.isStraight[k]) { if (!c.drs) t -= 90 * (0.5 + 0.5 * n1) / (M - X.corners); }
      else { c.dirty = true; t += 260 * (0.4 + 0.6 * n1) * (X.circuit.kind === 'lento' ? 1.35 : X.circuit.kind === 'velocidad' ? 0.8 : 1) / X.corners; }
    }
    if (lap === 1 && k === 0) t += 2200 + (c.grid - 1) * 55 + (c.react != null ? (c.react - 0.25) * 1800 : 0) + (c.pitStart ? 7000 : 0);

    // Errores, bloqueos, fallas y pinchazos: se sortean ahora, con cómo está el auto en este momento
    if (green) {
      let mul = c.pace === 'push' ? 1.7 : c.pace === 'conserve' ? 0.6 : 1;
      if (c.press != null && here <= c.press) mul *= 1.9;
      if (c.wear > 65) mul *= 1 + (c.wear - 65) / 35;
      if (c.brk > 78) mul *= 1 + (c.brk - 78) / 25;
      if (c.tt < (TUNE.tyreOpt[c.tyre] ?? 100) - 14) mul *= 1.25;
      if (lap > L - 5) mul *= 1.25;
      if (R.chance(p.errorRate * mul * (1 + 1.5 * w.wet) * (lap === 1 ? 2.5 : 1) / M)) {
        const r = R.u();
        if (r < 0.62) { t += 900 + R.u() * 2600; c.note = 'error'; } else if (r < 0.9) { t += 5500 + R.u() * 7000; c.note = 'spin'; } else c.note = 'crash';
      } else if (R.chance((0.006 + w.wet * 0.01) / M)) c.note = 'limits';
      else if (R.chance(0.0105 * mul * (1 + 0.9 * w.wet) * (lap === 1 ? 2 : 1) * (130 - p.consistency) / 60 / M)) { t += 300 + R.u() * 700; c.note = 'lockup'; }
    }
    const pu = input.pu_wear?.[c.id], puMul = F.pu_wear_v1 ? puRiskMul(pu) : 1;
    if (!c.note && R.chance((0.018 + (100 - cc.car.reliability) * 0.0006) / L / M * puMul)) { c.note = 'failure'; if (puMul > 1 && R.chance((puMul - 1) / puMul)) c.puPart = worstPu(pu); }
    if (!c.note && ph.brakes && c.brk > 88 && R.chance((c.brk - 88) * 0.00025)) { c.note = 'failure'; c.brakeFail = true; }
    if (c.limp) t += f * X.base * 0.55;
    else if (!c.note && c.wear > 88 && R.chance(Math.min(0.3, 0.01 * (c.wear - 88)) * 3 / M)) {
      if (R.chance(0.75)) { c.limp = true; t += f * X.base * 0.9; c.pend.push(['incident', `💥 ¡Pinchazo de ${cc.name}! Vuelve despacio a boxes con la goma destrozada.`, [c.id]]); }
      else { c.note = 'failure'; c.punctOut = true; }
    }
    if (!green) {
      if (lap === S.flag.untilLap && lap < L) ending(c, cc, k, t0, lap);
      const N = S.flag, go = N.goT != null && t0 >= N.goT; // relanzada: el líder ya aceleró
      t = Math.max(t, X.base * (go ? 1.02 : flag === 'SC' ? (N.lead != null && t0 >= N.leadT ? 1.5 : 1.38) : 1.3) * f);
    }
    // Dejar pasar al compañero: levanta lo justo
    const lp = green && !c.note ? letPass(c, t0, lap) : null;
    if (lp && lp.lifts < 4) {
      const m = S.cars[lp.mate], arrive = m.laps === c.laps && m.k === (k + M - 1) % M ? m.b : m.laps === c.laps && m.k === k && m.b == null ? m.a : null;
      if (arrive != null && arrive >= t0 && arrive - t0 < 2500 && !m.pitThisLap && !running().some((o) => o.id !== c.id && o.id !== m.id && o.laps === c.laps && o.k === m.k && o.b != null && o.b < arrive && o.b >= t0)) {
        t += arrive - t0 + 350; lp.lifts += 1;
        if (lp.lifts === 1) c.pend.push(['radio', `📻 «${cc.name}, dejá pasar a ${nm(lp.mate)}». Orden de equipo.`, [c.id, lp.mate]]);
      }
    }
    // Entrada de boxes: última oportunidad de decidir. Hasta acá valen la orden, el cambio y la cancelación.
    if (k === LAST && lap < L && c.note !== 'crash' && c.note !== 'failure') pitEntry(c, cc, dec, lap, w, t0 + t, t0, (x) => { t += x; });
    if (k === 0 && c.outRest) { t += c.outRest; c.outRest = 0; c.inPit = true; } else if (!c.pitThisLap) c.inPit = false;

    let end = t0 + t;
    if (c.note === 'crash' || c.note === 'failure') end = t0 + t * 0.5;
    else end = traffic(c, cc, k, f, t0, end, line, w, lap, here, green);
    c.b = Math.round(Math.max(end, t0 + 400));
    trail(c, c.laps + PROG[k], t0, c.pitThisLap || c.inPit ? 1 : c.drs ? 2 : 0);
    c.nx = [r4(c.laps + PROG[k + 1]), c.b];
    if (!['crash', 'failure'].includes(c.note)) S.line[k] = [...(S.line[k] ?? []).filter((x) => x.id !== c.id).slice(-5), { id: c.id, t0: Math.round(t0), end: c.b, lap: c.laps }];
    // Fin de sector previsto (lo que falta, al ritmo de ahora)
    const restF = X.FR.slice(k + 1).filter((_, i) => SEC[k + 1 + i] === s).reduce((a, x) => a + x, 0);
    c.tEnd = Math.round(c.b + restF * Math.max(lapMs, green ? 0 : X.base * 1.38));
    if (c.pitThisLap) c.pitThisLap.extra = c.tEnd - Math.round(t0);
  }

  // Última vuelta de la neutralización: se avisa que termina y, con SC, el líder junta la fila y elige dónde acelerar.
  // El primer auto que llega a cada punto de esa vuelta es siempre el líder.
  function ending(c, cc, k, t0, lap) {
    const N = S.flag;
    if (N.kind === 'VSC') { if (!N.said && k >= VSC_END) { N.said = true; ev(t0, lap, 'vsc_end', '🟡 El Virtual Safety Car termina en esta vuelta.'); } return; }
    if (!N.said) { N.said = true; N.go = SC_OUT + 1 + Math.floor(R.u() * (LAST - SC_OUT)); ev(t0, lap, 'sc_end', '🟡 El Safety Car se va en esta vuelta. Apaga las luces y entra a boxes.'); }
    if (k >= SC_OUT && N.lead == null) { N.lead = c.id; N.leadT = Math.round(t0); ev(t0, lap, 'restart', `🏁 El Safety Car entra a boxes: ${cc.name} maneja el ritmo para la relanzada.`, { drivers: [c.id] }); }
    if (N.goT == null && k >= N.go) N.goT = Math.round(t0);
  }

  function traffic(c, cc, k, f, t0, end, line, w, lap, here, green) {
    const p = cc.profile, inLane = c.pitThisLap || c.inPit, kind = S.flag.kind;
    if (inLane) return end; // por la calle de boxes nadie lo frena
    if (!green) {
      const ref = line.find((x) => { const o = S.cars[x.id]; return !(o.pitThisLap || o.inPit) && (kind === 'SC' ? x.lap === c.laps : x.lap >= c.laps); });
      if (!ref) return end;
      if (S.flag.goT != null && t0 >= S.flag.goT) return Math.max(end, ref.end + 160 + R.u() * 240); // ya aceleró el líder, pero no se pasa hasta la línea
      return kind === 'SC' ? Math.max(ref.end + 120, end - X.base * 1.38 * f * 0.3) : Math.max(end, ref.end + 150); // con SC se arma la fila; con VSC se mantienen
    }
    let passed = false;
    for (const ref of line) {
      const o = S.cars[ref.id], oc = X.cars[ref.id], A = ref.end;
      const tryIt = X.pass.includes(k) && !passed; // en la frenada fuerte se intenta desde un poco más atrás
      if (end >= A + (tryIt ? TUNE.reach : 220)) break;
      if (o.pitThisLap || o.inPit) continue; // está en la calle de boxes
      const lapped = ref.lap < c.laps, order = S.lp && Object.values(S.lp).find((x) => !x.done && x.lifts > 0 && x.giver === ref.id && x.mate === c.id);
      if (ref.lap > c.laps) { end = Math.max(end, A + 200); break; } // ese auto nos lleva una vuelta: no se lo pelea
      if (order) { order.done = true; order.passedLap = lap; end = Math.min(end, A - 200); c.stuck = 0; c.held = 0; c.pend.push(['overtake', `🔄 ${nm(ref.id)} deja pasar a ${cc.name} por orden de equipo.`, [c.id, ref.id]]); continue; }
      if (lapped) {
        end = Math.min(end + 60, A - 50);
        if (c.blueId !== ref.id || c.blueLap !== o.laps) { c.blueId = ref.id; c.blueLap = o.laps; c.pend.push(['blue', `🔵 Bandera azul: ${nm(ref.id)} deja pasar a ${cc.name}.`, [c.id, ref.id]]); }
        continue;
      }
      const done = () => {
        c.pend.push(['overtake', `${cc.name} adelanta a ${nm(ref.id)} en ${corner(R, X.circuit)}.`, [c.id, ref.id]]);
        o.lost = { by: c.id, until: here + 1.3 }; c.stuck = 0; c.held = 0; passed = true; end = Math.min(end, A - 150);
      };
      if (o.limp && !c.limp) { done(); continue; }
      if (A - end > 2200 && (o.note === 'spin' || o.note === 'error')) { done(); continue; } // se fue afuera: pasa solo
      c.held += Math.max(0, A - end);
      if (tryIt) {
        if (R.chance(0.0034 * (1 + w.wet * 0.5) + (lap === 1 ? 0.006 : 0))) {
          c.pend.push(['collision', `⚠️ Toque entre ${cc.name} y ${nm(ref.id)} en ${corner(R, X.circuit)}.`, [c.id, ref.id]]);
          c.damage += 150 + Math.round(R.u() * 300); end = A + 1500 + R.u() * 2000;
          if (R.chance(0.6)) { const pen = R.chance(0.75) ? 5000 : 10000; c.penPend = (c.penPend ?? 0) + pen; c.pend.push(['penalty', `🟨 Penalización de ${pen / 1000} segundos para ${cc.name} por provocar una colisión.`, [c.id]]); }
          break;
        }
        const defT = o.defUntil != null && here <= o.defUntil && (o.defFor == null || o.defFor === c.id) ? 45 : 0;
        let pr = TUNE.pass + clamp(c.held / 1000, 0, 3) * 0.22 + (X.circuit.overtaking - 50) / 200 + (p.attack - (oc.profile.defend + defT)) / 250 + (c.stuck >= 1 ? 0.08 : 0)
          + (c.drsLast != null && here - c.drsLast <= 1.5 / M + 1e-9 ? 0.2 : 0) + (c.ers === 'attack' || c.ersWas === 'attack' ? 0.09 : 0) - (o.ers === 'attack' || o.ersWas === 'attack' ? 0.09 : 0)
          + (c.pace === 'push' ? 0.04 : 0) - (o.pace === 'push' ? 0.03 : 0) + clamp((o.wear - c.wear) / 100, -0.3, 0.5) * 0.35;
        if (S.lp && Object.values(S.lp).some((x) => x.passedLap && x.giver === c.id && x.mate === ref.id && lap <= x.passedLap + 3)) pr = 0.01;
        if (c.lost?.by === ref.id && here < c.lost.until) pr *= 0.2;
        c.held = 0;
        if (R.chance(clamp(pr, 0.02, 0.95))) { done(); continue; }
        c.stuck += 1; o.press = here + 0.5;
      }
      end = Math.max(end, A + 220 + R.u() * 260); break;
    }
    return end;
  }

  // ── Boxes: se decide en la entrada, con lo que hay en ese instante
  function pitEntry(c, cc, dec, lap, w, tArrive, t0, add) {
    let due = !!dec.box && dec.boxT !== c.usedBoxT;
    if (due && c.lastPitT != null && dec.boxT <= c.lastPitT + 8000 && !dec.box.again) { c.usedBoxT = dec.boxT; due = false; } // es la misma parada que ya hizo
    const lossIn = X.circuit.pit_loss_ms * (S.flag.kind === 'SC' ? 0.45 : S.flag.kind === 'VSC' ? 0.65 : 1), rain = w.wet > 0.05 || w.rain > 0 || !DRY.includes(c.tyre) ? rainPlan(c, lap, w, lossIn + 2900) : null;
    const need = bestTyreFor(w.wet) && (rain && rain.best !== 'D' ? rain.best : bestTyreFor(w.wet)), auto = !dec.manual, next = c.plan[c.stint + 1], kind = S.flag.kind;
    const mate = running().find((o) => o.id !== c.id && X.cars[o.id].team_id === cc.team_id), mateIn = !!mate?.pitThisLap || (S.box?.[cc.team_id] ?? 0) > tArrive;
    let want = null, brain = null, early = false;
    if (c.limp) want = (due ? dec.box.tyre : null) ?? need ?? (DRY.includes(c.tyre) ? c.tyre : 'M');
    else if (due) want = dec.box.tyre ?? need ?? (next && DRY.includes(next.tyre) ? next.tyre : DRY.find((x) => x !== c.tyre));
    else if (!auto) want = null;
    else if (need || !DRY.includes(c.tyre) || (rain && rain.to !== 'D' && w.wet > 0.05 && rain.gain > 0)) {
      const wait = mateIn ? 5000 : 0, ask = rain ? RAIN_PIT.min + wait + rainTraffic(c, rain.to, lossIn) * RAIN_PIT.place * (1.5 - X.circuit.overtaking / 100) + (c.lastPitLap != null && c.lastPitLap >= lap - 1 ? RAIN_PIT.again : 0) : 0;
      if (rain && rain.gain > ask && (rain.to !== 'D' || w.wet < 0.2)) {
        c.rainCall += 1;
        if (rain.to === 'D') want = lap > L * 0.6 ? 'S' : 'M'; else if (c.rainCall >= 2 || R.chance(0.35 + cc.car.pit_crew / 200)) want = rain.to;
      }
    }
    else if (!need) {
      if ((kind !== 'verde' || (c.wear > 70 && !next)) && c.lastPitLap !== lap - 1) {
        const cost = X.circuit.pit_loss_ms * (kind === 'SC' ? 0.45 : kind === 'VSC' ? 0.65 : 1) + 2900, floor = mateIn ? 5000 : 0;
        const sc = kind !== 'verde' && DRY.includes(c.tyre), K = SC_PIT;
        if (sc && c.wear < K.fresh) { /* gomas casi nuevas: no se para porque haya Safety Car */ }
        else {
          const ask = !sc ? 0 : K.min + (c.wear < 35 ? K.young : 0) + scTraffic(c, cost - 2900) * K.place * (1.5 - X.circuit.overtaking / 100);
          if (sc && (next || c.wear <= 70) && bossPlan(c, dec)) { if (next && earlyGain(c, cc, lap, w, cost) > Math.max(floor, ask)) { want = next.tyre; early = true; } }
          else { const b = thinkPit(c, cc, lap, w, cost); if (b && b.gain > Math.max(floor, ask)) { brain = b; want = b.stints[0].tyre; } }
        }
      }
      if (!want && next) {
        const target = c.plan[c.stint].until, under = c.stuck >= 3 && lap >= target - 2 && lap >= 3 && R.chance(0.45);
        const cover = c.rear?.stop && lap >= target - 3 && R.chance(0.5); // el que lo seguía ya paró: responde
        // Si el compañero está entrando en esta vuelta, aguanta una más (salvo que la goma ya no dé)
        if ((lap >= target || under || cover || c.wear > 72) && !(mateIn && c.wear < 80 && lap < L - 2)) want = next.tyre;
      }
      if (!want && !X.sprint && !S.wx.moj && lap >= L - 2 && c.used.length === 1 && DRY.includes(c.tyre) && w.wet < 0.08) want = DRY.find((x) => x !== c.tyre && x !== 'H') ?? 'M';
      // La nube está encima: si falta una vuelta o dos para que llueva, no estrena gomas de seco
      if (want && !due && !c.limp && c.wear < 78 && S.wx.cells.some((x) => x.at > S.wx.t && x.at - S.wx.t < X.base * 2)) { want = null; brain = null; }
    }
    if (auto && want && DRY.includes(want) && !due && !brain && !need && (c.limp || !DRY.includes(c.tyre))) { const b = thinkPit(c, cc, lap, w, 0); if (b) { brain = b; want = b.stints[0].tyre; } }
    if (brain) setRest(c, lap, brain.stints, true);
    if (!want || !TYRES[want]) return;
    const crew = cc.car.pit_crew, team = cc.team_id, loss = (kind === 'SC' ? 0.45 : kind === 'VSC' ? 0.65 : 1) * X.circuit.pit_loss_ms;
    let stop = 2200 + (100 - crew) * 14 + Math.abs(R.n()) * 300, slow = false, wait = 0;
    if (R.chance(0.035 * (1.5 - crew / 100))) { stop += 2500 + R.u() * 6000; slow = true; }
    S.box ??= {};
    const free = S.box[team] ?? 0, at = tArrive + loss * 0.25;
    if (free > at) { wait = Math.min(12000, free - at + 600); c.pend.push(['pit_wait', `⏳ Doble parada en ${cc.team}: ${cc.name} espera ${(wait / 1000).toFixed(1).replace('.', ',')} s a que salga su compañero.`, [c.id]]); }
    if (c.penMs > 0) { wait += c.penMs; c.pend.push(['penalty', `🟨 ${cc.name} cumple su sanción de ${c.penMs / 1000} segundos detenido en boxes.`, [c.id]]); c.penMs = 0; }
    S.box[team] = at + wait + stop;
    if (R.chance((0.006 + (100 - crew) * 0.00012) * (free > at ? 3 : 1))) {
      c.penPend = (c.penPend ?? 0) + 5000;
      c.pend.push(['investigation', `🔍 Investigan a ${cc.name} por una liberación insegura en boxes.`, [c.id]], ['penalty', `🟨 Penalización de 5 segundos para ${cc.name} por liberación insegura.`, [c.id]]);
    }
    const planned = next?.tyre === want;
    c.pitThisLap = { to: want, stop: Math.round(stop + wait), slow, manual: due, at: Math.round(t0), rest: Math.round(loss * 0.5), boxT: due ? dec.boxT : null, ...((brain || early) && kind !== 'verde' ? { sc: kind } : {}), ...((due ? dec.box.set === 'used' : planned && next.set === 'used') ? { used: true } : {}) };
    add(loss * 0.5 + stop + wait);
  }

  // ── Termina un tramo
  function endSeg(c, cc) {
    const lap = c.laps + 1, k = c.k, s = SEC[k], f = X.FR[k], t1 = c.b, green = S.flag.kind === 'verde', w = wxNow(S.wx);
    for (const [kind, text, drivers] of c.pend ?? []) ev(t1, lap, kind, text, { drivers });
    c.pend = [];
    if (c.penPend) { c.penMs += c.penPend; c.penPend = 0; }
    if (c.note === 'crash' || c.note === 'failure') return retire(c, cc, t1, lap);
    const mid = c.a + (t1 - c.a) / 2;
    if (c.note === 'spin') ev(mid, lap, 'spin', `🌀 Trompo de ${cc.name} en ${corner(R, X.circuit)}. Sigue en carrera.`, { drivers: [c.id] });
    else if (c.note === 'lockup') ev(mid, lap, 'lockup', `🔒 Bloqueo de ${cc.name} en la frenada de ${corner(R, X.circuit)}: plano en la goma.`, { drivers: [c.id] });
    else if (c.note === 'error') ev(mid, lap, 'error', `${cc.name} se pasa de largo en ${corner(R, X.circuit)} y pierde tiempo.`, { drivers: [c.id] });
    else if (c.note === 'limits') {
      c.warnings += 1;
      if (c.warnings === 3) ev(t1, lap, 'limits', `🏳️ Bandera blanca y negra para ${cc.name} por límites de pista.`, { drivers: [c.id] });
      if (c.warnings === 5) { c.penMs += 5000; ev(t1, lap, 'penalty', `🟨 +5 segundos para ${cc.name} por exceder los límites de pista.`, { drivers: [c.id] }); }
    }
    // Lo que cambió en este tramo
    const mode = !green || c.limp || c.inPit ? 'slow' : c.pace, over = Math.max(0, c.tt - (TUNE.tyreOpt[c.tyre] ?? 100) - 7);
    c.wearN = r2(raceWearPerLap(c.tyre, 'race_normal', w.track_c, cc.wearF, prepF(cc, c.tyre), L, input.circuit));
    const rate = c.wearN * ({ push: 1.35, conserve: 0.68, slow: 0.4 }[mode] ?? 1) * (ph.tyre ? 1 + over * 0.03 : 1) * (c.dirty ? 1.25 : 1);
    if (mode !== 'slow') c.wearRate = r2(rate);
    c.wear = r2(c.wear + rate * f + (c.note === 'lockup' ? 3 : c.note === 'spin' ? 2 : 0));
    stepTyreTemp(c, w.track_c, mode, c.dirty, w.wet); if (ph.brakes) stepBrakes(c, X.circuit.kind, mode, c.dirty);
    if (ph.ers) { c.bat = r1(clamp(c.bat + (green ? TUNE.ers[c.ers].bat : 14) * f, 0, 100)); c.ersWas = c.ers; }
    c.lastP = c.laps + PROG[k + 1];

    if (k < LAST) {
      c.k = k + 1; c.a = t1; c.b = null;
      if (SEC[k + 1] !== s) { c.secMs[s] = t1 - c.tStart; c.sec = s + 1; c.tStart = t1; }
      return;
    }
    c.secMs[2] = t1 - c.tStart;
    endLap(c, cc, t1, lap, w);
  }

  function retire(c, cc, t1, lap) {
    c.out = true; c.outLap = lap; const crash = c.note === 'crash';
    if (crash) { c.reason = 'accidente'; ev(t1, lap, 'crash', `💥 ¡Accidente de ${cc.name} en ${corner(R, X.circuit)}! Abandona.`, { drivers: [c.id] }); }
    else if (c.punctOut) { c.reason = 'pinchazo'; ev(t1, lap, 'dnf', `💥 ${cc.name} pincha y no llega a boxes: abandona.`, { drivers: [c.id] }); }
    else { c.reason = c.brakeFail ? 'frenos' : c.puPart ? PU_REASON[c.puPart] ?? 'motor' : pick(R, ['motor', 'caja de cambios', 'hidráulica', 'frenos', 'suspensión', 'MGU-K']); ev(t1, lap, 'dnf', `🔧 ${cc.name} abandona por falla de ${c.reason}.`, { drivers: [c.id] }); }
    dnfRow(c, lap, t1, null); neutralize(c, cc, t1, lap, crash ? 'crash' : 'stopped');
    c.b = null; c.tEnd = null; c.pitThisLap = null; c.nx = null;
  }
  function dnfRow(c, lap, t1, lapMs) { out.laps.push({ lap, driver_id: c.id, lap_ms: lapMs, total_ms: Math.round(t1), tyre: c.tyre, tyre_age: c.age, pits: c.pits, status: 'dnf', pen_ms: c.penMs, pos: null, gap_ms: null, int_ms: null }); }

  function fit(c, want, fresh) {
    if (c.bag) { if (!c.limp) returnSet(c.bag, c.tyre, c.age); const got = takeSet(c.bag, want, fresh); c.tyre = got.tyre; c.age = got.age; } else { c.tyre = want; c.age = 0; }
    c.wear = usedWearIn(input, c.tyre, c.age, c.id, L); c.tt = (TUNE.tyreOpt[c.tyre] ?? 100) - 20; delete c.wearRate; // salen de las mantas, no de la pista
    if (!c.used.includes(c.tyre)) c.used.push(c.tyre);
    c.stuck = 0; c.held = 0; c.rainCall = 0;
  }

  function endLap(c, cc, t1, lap, w) {
    const lapMs = t1 - c.lapStart, pit = c.pitThisLap, green = S.flag.kind === 'verde';
    c.laps = lap; c.k = 0; c.sec = 0; c.a = t1; c.b = null; c.tStart = t1; c.tEnd = null; c.lapStart = t1; c.age += 1;
    if (activeDecisions(decisions, c.id, t1).retire) {
      c.out = true; c.outLap = lap; c.reason = 'retirado por el equipo'; c.pitThisLap = null;
      ev(t1, lap, 'dnf', `🏁 ${cc.name} entra a boxes y retira el auto por decisión del equipo. Abandona la carrera.`, { drivers: [c.id] });
      return void dnfRow(c, lap, t1, lapMs);
    }
    if (pit) {
      // Mientras está detenido el jefe todavía puede cambiar el neumático de esta parada
      const now = activeDecisions(decisions, c.id, t1);
      if (now.box && !now.box.again && now.boxT > (pit.boxT ?? c.usedBoxT ?? -1)) { if (TYRES[now.box.tyre]) { pit.to = now.box.tyre; pit.used = now.box.set === 'used'; } pit.manual = true; pit.boxT = now.boxT; }
      const from = c.tyre, limp = c.limp, next = c.plan[c.stint + 1];
      fit(c, pit.to, !pit.used); c.pits += 1; c.lastPitT = t1; c.lastPitLap = lap; c.limp = false;
      if (next?.tyre === c.tyre && !(limp && lap < c.plan[c.stint].until - 3)) c.stint += 1; // era la parada del plan
      else if (limp || (c.plan[c.stint]?.until ?? L) - lap > 3) c.plan[c.stint] = { ...(c.plan[c.stint] ?? { until: L }), tyre: c.tyre }; // no estaba prevista: el plan sigue desde donde iba
      else c.stint = Math.min(c.stint + 1, c.plan.length - 1);
      c.outRest = pit.rest;
      for (const o of running()) if (o.id !== c.id && o.rear && Math.abs(o.rear.t - pit.at) < X.base * 0.2 && o.rear.gap < 2500) o.rear.stop = true;
      ev(t1, lap, 'pit', `🛞 ${cc.name} entra a boxes: ${TYRES[from].name} → ${TYRES[c.tyre].name} (${(pit.stop / 1000).toFixed(1)} s)${pit.slow ? '. Parada lenta, pierde tiempo' : ''}${pit.manual ? '. Decisión del jefe de equipo' : pit.sc ? `. Aprovecha el ${pit.sc === 'SC' ? 'Safety Car' : 'Safety Car virtual'}` : ''}.`, { drivers: [c.id] });
      if (pit.manual) c.usedBoxT = pit.boxT;
      c.pitThisLap = null;
    }
    const valid = green && !pit && lap > 1;
    if (valid && (c.best === null || lapMs < c.best)) c.best = lapMs;
    if (valid && (S.fastest.ms === null || lapMs < S.fastest.ms)) {
      const had = S.fastest.id !== null; S.fastest = { ms: lapMs, id: c.id, lap };
      if (had && lap > Math.min(5, L / 3)) ev(t1, lap, 'fastest', `⏱️ Vuelta rápida para ${cc.name}: ${fmtLap(lapMs)}.`, { drivers: [c.id] });
    }
    const cr = (S.cross[lap] ??= { first: t1, last: null, n: 0 }), pos = cr.n + 1;
    const row = { lap, driver_id: c.id, lap_ms: lapMs, total_ms: t1, tyre: c.tyre, tyre_age: c.age, pits: c.pits, status: 'run', pen_ms: c.penMs, pos, gap_ms: t1 - cr.first, int_ms: cr.last === null ? 0 : t1 - cr.last, secs: [...c.secMs] };
    cr.n += 1; cr.last = t1;
    if (lap === 1 && c.grid - pos >= 3) ev(t1, 1, 'start', `🚀 Gran largada de ${cc.name}: de P${c.grid} a P${pos}.`, { drivers: [c.id] });
    if (pos === 1) { S.leaderLap = lap; if (ph.evo) S.rubber = w.wet < 0.2 ? (S.rubber ?? 0) + 1 : Math.max(0, (S.rubber ?? 0) - 4); }
    if (S.finishT === null && lap >= L) S.finishT = t1;
    if (S.finishT !== null) { c.done = true; c.finalT = t1; row.status = 'fin'; }
    out.laps.push(row);
    if (!green && pos === 1 && lap >= S.flag.untilLap) {
      if (lap < L) ev(t1, lap, 'green', S.flag.kind === 'SC' ? `🟢 ¡Relargada! ${cc.name} lanza la carrera. Bandera verde.` : '🟢 Terminó el Virtual Safety Car. Bandera verde.', S.flag.kind === 'SC' ? { drivers: [c.id] } : undefined);
      S.flag = { kind: 'verde', untilLap: 0, since: t1 }; if (ph.drs) S.drsFrom = lap + 2;
    }
    if (ph.drs && pos === 1 && S.flag.kind === 'verde' && lap < L && lap + 1 === Math.max(3, S.drsFrom ?? 3) && S.drsSaid !== lap + 1) { S.drsSaid = lap + 1; if (w.wet < 0.2) ev(t1, lap + 1, 'drs', '🟩 DRS habilitado.'); }
  }

  function neutralize(c, cc, t, lap, kind) {
    const r = R.u(), lead = Math.max(S.leaderLap, lap);
    if (lap >= L) return void ev(t, lap, 'vsc', `🟡 Bandera amarilla en el sector del abandono de ${cc.name}.`);
    if (kind === 'crash' && r < 0.08 && !(S.rfUntil != null && t < S.rfUntil)) return void raceRed(t, lap, ` por el accidente de ${cc.name}`, 8 + R.u() * 4);
    if ((kind === 'crash' && r < 0.82) || (kind === 'stopped' && r < 0.3)) {
      if (S.flag.kind !== 'SC') ev(t, lap, 'sc', `🟡 Safety Car en pista por ${kind === 'crash' ? 'el accidente' : 'el auto detenido'} de ${cc.name}.`);
      else if (S.flag.said) ev(t, lap, 'sc', `🟡 El Safety Car sigue en pista por ${kind === 'crash' ? 'el accidente' : 'el auto detenido'} de ${cc.name}.`);
      S.flag = { kind: 'SC', untilLap: Math.max(S.flag.kind === 'SC' ? S.flag.untilLap : 0, lead + 2 + (r < 0.4 ? 1 : 0)), since: t };
    } else if (S.flag.kind !== 'SC') { ev(t, lap, 'vsc', `🟡 Virtual Safety Car: hay un auto detenido (${cc.name}).`); S.flag = { kind: 'VSC', untilLap: Math.max(S.flag.untilLap, lead + 1), since: t }; }
  }

  function raceRed(t, lap, why, minutes) {
    if (lap >= L) return;
    const dur = Math.max(60000, Math.round(minutes * 60000)), w = wxNow(S.wx);
    S.red = true; S.rfFrom = Math.round(t); S.rfUntil = Math.round(t) + dur; S.redTotal = (S.redTotal ?? 0) + dur;
    ev(t, lap, 'red', `🟥 ¡Bandera roja${why}! La carrera se detiene. Se reanuda en aproximadamente ${Math.round(dur / 60000)} minutos detrás del Safety Car.`);
    for (const c of Object.values(S.cars)) {
      if (c.out || c.done) continue;
      // El camino: hasta el instante de la bandera queda como fue; ahí se frena, y sigue cuando se reanuda
      const last = c.tr.at(-1);
      if (last && c.b !== null) { const p = r4(last[0] + (c.laps + PROG[c.k + 1] - last[0]) * clamp((t - last[1]) / Math.max(1, c.b - last[1]), 0, 1)); c.tr = [...c.tr.slice(-5), [p, Math.round(t), 0], [p, S.rfUntil]]; c.nx = [c.nx[0], c.b + dur]; }
      c.a += dur; if (c.b !== null) c.b += dur; c.tStart += dur; if (c.tEnd !== null) c.tEnd += dur; c.lapStart += dur; if (c.lastPitT != null) c.lastPitT += dur;
      const dec = activeDecisions(decisions, c.id, t), cc = X.cars[c.id], cl = Math.min(L - 1, c.laps), rain = bestTyreFor(w.wet) || !DRY.includes(c.tyre) ? rainPlan(c, cl, w, 0) : null, need = rain && rain.best !== 'D' ? rain.best : bestTyreFor(w.wet);
      let want = null;
      if (dec.box && dec.boxT !== c.usedBoxT) { want = dec.box.tyre ?? null; c.usedBoxT = dec.boxT; }
      else if (!dec.manual) { if (need) want = need === c.tyre ? null : need; else if (cl > 0) { const b = thinkPit(c, cc, cl, w, 0); if (b && b.gain > 800) { want = b.stints[0].tyre; setRest(c, cl, b.stints, false); } } }
      if (want && TYRES[want] && !c.pitThisLap) { const from = c.tyre; fit(c, want, dec.box?.set !== 'used'); c.limp = false; ev(t + 1, lap, 'pit', `🛞 ${cc.name} cambia neumáticos durante la bandera roja: ${TYRES[from].name} → ${TYRES[c.tyre].name}.`, { drivers: [c.id] }); }
      c.brk = 20; c.bat = Math.min(100, c.bat + 40); if (c.outRest) c.outRest = 0;
    }
    for (const list of Object.values(S.line)) for (const x of list) { x.t0 += dur; x.end += dur; }
    for (const cr of Object.values(S.cross)) { cr.first += dur; if (cr.last != null) cr.last += dur; }
    S.box = {}; S.wx.t += dur; for (const x of S.wx.cells) x.at += dur; // el clima también espera
    S.flag = { kind: 'SC', untilLap: Math.max(S.leaderLap, lap) + 2, since: S.rfUntil };
    ev(S.rfUntil, lap, 'sc', '🟡 Se reanuda la carrera detrás del Safety Car.');
  }

  function finish() {
    S.done = true;
    const all = Object.values(S.cars);
    if (!all.length) { S.results = []; S.finishT = S.t; return; }
    const tEnd = Math.max(...all.map((c) => c.finalT ?? c.a ?? 0));
    if (!X.sprint && !S.wx.moj) for (const c of all.filter((x) => !x.out && x.used.every((t) => DRY.includes(t)) && new Set(x.used).size < 2).sort((a, b) => a.id - b.id)) {
      c.penMs += 30000; ev(tEnd, c.laps, 'penalty', `🟨 +30 segundos para ${nm(c.id)} por no usar dos compuestos de seco.`, { drivers: [c.id] });
    }
    // Empate exacto: queda adelante el que cruzó primero la meta
    const cls = all.filter((c) => !c.out).map((c) => ({ c, laps: c.laps, time: (c.finalT ?? c.lapStart) + c.penMs })).sort((a, b) => b.laps - a.laps || a.time - b.time || a.c.finalT - b.c.finalT || a.c.grid - b.c.grid);
    const ret = all.filter((c) => c.out).sort((a, b) => b.outLap - a.outLap || (b.lastP ?? 0) - (a.lastP ?? 0) || a.grid - b.grid), lead = cls[0], base = (c) => ({ driver_id: c.id, team_id: X.cars[c.id].team_id, grid: c.grid, pen_ms: c.penMs, pits: c.pits, best_ms: c.best });
    S.results = [
      ...cls.map(({ c, laps, time }, i) => ({ ...base(c), position: i + 1, status: 'fin', laps, time_ms: time, fastest_lap: c.id === S.fastest.id,
        time_text: i === 0 ? fmtLap(time - (S.redTotal ?? 0)).replace(/^(\d+):/, (m, x) => `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}:`) : lead.laps > laps ? `+${lead.laps - laps} ${lead.laps - laps === 1 ? 'vuelta' : 'vueltas'}` : fmtGap(time - lead.time) })),
      ...ret.map((c) => ({ ...base(c), position: null, status: 'dnf', laps: c.outLap - 1, time_ms: null, time_text: `Abandono (${c.reason})`, fastest_lap: false })),
    ];
    S.finishT = S.finishT ?? tEnd;
    if (lead) {
      const [a, b, d] = cls.map((x) => x.c.id);
      ev(tEnd, lead.laps, 'finish', `🏁 ¡${nm(a)} gana el ${input.race.name}!${b ? ` Completan el podio ${nm(b)}${d ? ` y ${nm(d)}` : ''}.` : ''}`, { drivers: [a] });
      if (S.fastest.id) ev(tEnd, lead.laps, 'fastest', `⏱️ La vuelta rápida de la carrera fue de ${nm(S.fastest.id)}: ${fmtLap(S.fastest.ms)}.`, { drivers: [S.fastest.id] });
    }
    S.t = tEnd;
  }
}


// ═════════════════════════ Prácticas, tests y clasificación ═════════════════════════

function initSession(input, R) {
  const X = context(input), segs = sessionSegments(input), quali = !input.race.session.startsWith('practica');
  const wx = wxInit(input, R, segs.at(-1).flag), dry = !bestTyreFor(wx.wet), cars = {};
  for (const id of Object.keys(X.cars).map(Number).sort((a, b) => a - b)) {
    const bag = tyreBag(input, id);
    cars[id] = { id, where: 'garage', runs: !quali && dry ? brainPractice(R.hex(), id, { base: X.base, ...segs[0] }, input.race.session) : autoRuns(R.hex(), id, 0, segs[0], quali, dry), run: null, lapKind: null, pushLeft: 0, k: 0, sec: 0, a: null, b: null,
      tStart: null, tEnd: null, lapStart: null, tyre: null, age: 0, wear: 0, laps: 0, attempt: 0, best: null, bestAt: null, segBest: {}, segAt: {}, out: false, elim: false, lastGoT: -1, lastBoxT: -1, note: null, pend: [], form: 0, brk: 20, bat: 100, tr: [], n: 0, ...(bag ? { bag } : {}) };
  }
  return { v: 10, kind: 'session', t: 0, seq: 0, segs, segIdx: 0, segDone: [], cars, wx, done: false, results: null, quali: null, fastest: { ms: null, id: null }, wxLap: 0, red: 0 };
}

function advanceSession(S, input, R, decisions, horizon) {
  const X = context(input), out = { laps: [], events: [], weather: [] }, F = input.features ?? {}, ph = input.physics ?? {};
  if (S.done) return out;
  const quali = !input.race.session.startsWith('practica'), nm = (id) => X.cars[id]?.name ?? 'Un piloto';
  const ev = (t, kind, text, drivers = []) => out.events.push({ seq: S.seq++, t: Math.max(0, Math.round(t)), lap: 0, kind, text, drivers });
  if (S.seq === 0 && horizon >= 0) ev(0, 'session', quali ? `🟢 Arranca la ${S.segs[0].name}. Pista abierta.` : `🟢 Arranca la Práctica ${input.race.session.slice(-1)}. Pista abierta.`);

  for (let guard = 0; guard < 400000; guard++) {
    const seg = S.segs[S.segIdx];
    if (!seg) break;
    let next = { t: seg.flag, what: 'flag' };
    if ((S.opened ?? 0) < S.segIdx && seg.start <= next.t) next = { t: seg.start, what: 'open' };
    for (const c of Object.values(S.cars)) {
      if (c.out || c.elim) continue;
      let t, what;
      if (c.where === 'track') { what = c.b !== null ? 'end' : 'start'; t = c.b ?? c.a; } else { t = leaveTime(c, seg); what = 'leave';
        // «Lo decido yo» y sin tiempo: se avisa una vez, con margen para mandarlo
        if (quali && t === null && c.warned !== seg.name && c.segBest[seg.name] == null) { const wt = Math.max(S.now ?? 0, lastCall(c, seg)); if (wt < seg.end - X.base * 1.3) { t = wt; what = 'warn'; } }
        if (t === null || t > seg.end) continue; }
      if (t < next.t || (t === next.t && next.c && c.id < next.c.id)) next = { t, what, c };
    }
    const rd = (decisions ?? []).find((d) => d.kind === 'red' && d.t > (S.lastRedDec ?? -1));
    if (rd && rd.t <= next.t) next = { t: rd.t, what: 'red', d: rd };
    if (next.t > horizon) break;
    S.now = Math.max(S.now ?? 0, next.t); // nadie sale de boxes en un momento que ya pasó
    for (const [tw, text] of wxTo(S, input, R, next.t)) ev(tw, 'weather', text);
    const lapNo = Math.floor(next.t / X.base) + 1;
    if (lapNo > S.wxLap) { S.wxLap = lapNo; const w = wxNow(S.wx); out.weather.push({ lap: lapNo, ...w, rain_prob: wxChance(S.wx, w), flag: 'verde', t: Math.round(next.t) }); }
    if (next.what === 'red') { S.lastRedDec = next.d.t; sessionRed(next.t, ' por decisión de dirección de carrera', Number(next.d.value?.minutes) || 10, false); continue; }
    if (next.what === 'open') { S.opened = S.segIdx; ev(seg.start, 'session', `🟢 Arranca la ${seg.name}.`); continue; }
    if (next.what === 'flag') { if (!closeSegment(seg)) break; continue; }
    if (next.what === 'warn') { next.c.warned = seg.name; if (activeDecisions(decisions, next.c.id, next.t).manual) ev(next.t, 'radio', `📻 ${nm(next.c.id)} sigue en boxes sin tiempo y se termina la ${seg.name}. Decide el jefe de equipo.`, [next.c.id]); continue; }
    if (next.what === 'leave') leave(next.c, next.t, seg); else if (next.what === 'start') startSeg(next.c, seg); else endSeg(next.c, seg);
  }
  S.t = Math.max(S.t, S.done ? S.t : horizon);
  return out;

  // Cuándo sale de boxes: la orden del jefe o la próxima tanda del automático, lo que pase primero
  function leaveTime(c, seg) {
    const goes = (decisions ?? []).filter((d) => d.driver_id === c.id && d.kind === 'go' && d.t > c.lastGoT && d.t < seg.end), manual = (t) => activeDecisions(decisions, c.id, t).manual, now = S.now ?? 0;
    const open = (t) => (S.redUntil != null && t >= S.redFrom && t < S.redUntil ? S.redUntil : t); // con bandera roja, recién cuando reabre la pista
    const goT = goes.length ? open(Math.max(now, goes[0].t, seg.start, c.garageAt != null ? c.garageAt + 8000 : 0)) : null; // cambiar gomas lleva unos segundos
    const run = c.runs.find((r) => !r.done && r.at >= seg.start);
    let autoT = run ? open(Math.max(now, run.at, c.inSince ?? 0, seg.start)) : null;
    if (autoT !== null && manual(autoT)) autoT = null; // se mira cuando va a salir de verdad: durante la roja el jefe pudo pasar a «Lo decido yo»
    // En «Lo decido yo» manda el jefe: el auto no sale solo. Única excepción: el equipo no dio ni una orden en toda la sesión (no hay nadie)
    if (quali && c.segBest[seg.name] == null && c.rescued !== seg.name) {
      const rt = open(Math.max(now, lastCall(c, seg)));
      if (rt < seg.end - X.base * 1.3 && manual(rt) && !bossHere(c, rt)) autoT = rt;
    }
    const lv = goT === null ? autoT : autoT === null || goT <= autoT ? goT : autoT;
    return lv;
  }
  /** Último momento cómodo para salir y marcar un tiempo en esta tanda. */
  function lastCall(c, seg) { return Math.max(seg.end - Math.round(X.base * 2.9), c.inSince ?? 0, seg.start); }

  /** ¿Hay alguien en el muro? El equipo ya dio alguna orden en esta sesión (el modo por defecto se carga a los 0 ms y no cuenta). */
  function bossHere(c, t) { const team = X.cars[c.id].team_id; return (decisions ?? []).some((d) => d.t > 0 && d.t <= t && d.kind !== 'pilot_radio' && X.cars[d.driver_id]?.team_id === team); }

  function sessionRed(t, why, minutes, auto) {
    const seg = S.segs[S.segIdx];
    if (!seg || t >= seg.end || (S.redUntil != null && t < S.redUntil)) return;
    let dur = Math.round(minutes * 60000);
    if (auto) dur = Math.min(dur, Math.round((seg.end - seg.start) * 0.35));
    dur = Math.max(60000, dur); S.redFrom = t; S.redUntil = t + dur;
    for (let i = S.segIdx; i < S.segs.length; i++) { const g = S.segs[i]; if (i > S.segIdx) g.start += dur; g.end += dur; g.flag += dur; }
    ev(t, 'red', `🟥 Bandera roja${why}. Todos a boxes. Se reanuda en aproximadamente ${Math.round(dur / 60000)} minutos.`);
    ev(S.redUntil, 'green', '🟢 Se reanuda la sesión: pista abierta.');
  }

  function leave(c, t, seg) {
    const go = (decisions ?? []).filter((d) => d.driver_id === c.id && d.kind === 'go' && d.t > c.lastGoT && d.t <= t).pop(), w = wxNow(S.wx), need = bestTyreFor(w.wet);
    let run;
    if (go) {
      c.lastGoT = go.t; const v = go.value ?? {}, asked = Math.round(Number(v.laps) || 0);
      run = { kind: v.kind === 'long' ? 'long' : 'push', push: asked > 0 ? Math.min(60, asked) : 999, tyre: v.tyre ?? null, manual: true, ...(asked > 0 ? {} : { open: true }), ...(['new', 'used', 'keep'].includes(v.set) ? { set: v.set } : {}) };
    } else if (quali && activeDecisions(decisions, c.id, t).manual) {
      c.rescued = seg.name; run = { kind: 'push', push: 1, tyre: 'S', rescue: true, ...(c.bag?.u.S?.length || (c.tyre === 'S' && c.age > 0) ? { set: 'used' } : {}) }; // sin orden no estrena un juego si tiene usados
      ev(t, 'radio', `📻 Nadie mandó a pista a ${nm(c.id)} y se termina la ${seg.name}: el equipo lo saca para marcar un tiempo.`, [c.id]);
    } else {
      run = c.runs.find((r) => !r.done && r.at >= seg.start);
      // El automático mira el tiempo: si está lloviendo y va a parar antes de que se termine la tanda, espera
      if (!run.late && w.rain > 0 && seg.end - t > X.base * 5 && S.wx.cells.every((x) => x.at + x.len < seg.end - X.base * 4)) { run.late = true; run.at = Math.round(Math.min(seg.end - X.base * 4, Math.max(...S.wx.cells.map((x) => x.at + x.len), t + 60000))); return; }
      run.done = true;
    }
    let tyre = (run.tyre && TYRES[run.tyre] ? run.tyre : null) ?? need ?? (quali ? 'S' : 'M');
    if (need && !run.manual) tyre = need;
    if (c.bag && !run.manual && !need) {
      const p2 = brainSet(c, run, seg, tyre); if (!p2) return;
      run.set = p2.set; tyre = p2.tyre;
      if (input.auto_new?.[c.id] != null && run.set === 'new') { // el límite de juegos nuevos que puso el jefe
        c.autoNew = c.autoNew ?? 0;
        if (c.autoNew >= Math.max(0, Number(input.auto_new[c.id]) || 0)) {
          const u = (SET_ORDER[tyre] ?? [tyre]).find((x) => c.bag.u[x]?.length);
          if (c.tyre && c.age > 0) { run.set = 'keep'; tyre = c.tyre; } else if (u) { run.set = 'used'; tyre = u; } else if (!quali) return;
        }
      }
    }
    let changed = false;
    if (c.bag) {
      const fresh = run.set === 'used' ? false : run.set === 'new' ? true : run.kind === 'push';
      if (run.set === 'keep' && c.tyre) tyre = c.tyre;
      const keep = run.set === 'keep' ? !!c.tyre : run.set ? false : c.tyre === tyre && !fresh && c.age < 12;
      if (!keep) {
        returnSet(c.bag, c.tyre, c.age);
        const got = takeSet(c.bag, tyre, fresh);
        if (!run.manual && got.age === 0) c.autoNew = (c.autoNew ?? 0) + 1;
        if (got.tyre !== tyre) ev(t, 'radio', `📻 ${nm(c.id)} no tiene más juegos de ${TYRES[tyre].name}s: sale con ${TYRES[got.tyre].name}s.`, [c.id]);
        else if (fresh && got.age > 0) ev(t, 'radio', `📻 A ${nm(c.id)} no le quedan ${TYRES[tyre].name}s nuevos: sale con uno usado (${got.age} ${got.age === 1 ? 'vuelta' : 'vueltas'}).`, [c.id]);
        tyre = got.tyre; c.age = got.age; changed = true;
      }
    } else if (tyre !== c.tyre) { c.age = 0; changed = true; }
    if (changed || c.wear == null) { c.wear = usedWearIn(input, tyre, c.age, c.id); delete c.wearRate; }
    c.tt = (TUNE.tyreOpt[tyre] ?? 100) - 22; c.brk = Math.min(c.brk, 25); c.bat = 100;
    const lb = (decisions ?? []).filter((d) => d.driver_id === c.id && d.kind === 'box' && d.t <= t).pop(); // las órdenes de boxes viejas ya están cumplidas
    if (lb && lb.t > c.lastBoxT) c.lastBoxT = lb.t;
    Object.assign(c, { tyre, where: 'track', run, pushLeft: run.push, lapKind: 'out', k: 0, sec: 0, a: t, b: null, tStart: t, tEnd: null, lapStart: t, secMs: [0, 0, 0], tr: [], boxAfterLap: false, boxedByBoss: false, limp: false, flags: {} });
    if (run.manual) ev(t, 'radio', `📻 ${nm(c.id)} sale a pista con ${TYRES[tyre].name}s${c.age > 0 ? ` usados (${c.age} ${c.age === 1 ? 'vuelta' : 'vueltas'})` : ' nuevos'}${run.kind === 'long' ? ' para una tanda larga' : ''}. Orden del jefe de equipo.`, [c.id]);
  }

  /** Con qué juego sale el automático (null = no le hace falta salir). Igual criterio que el motor anterior. */
  function brainSet(c, run, seg, want) {
    const b = c.bag, life = (x, age) => usedWearIn(input, x, age, c.id, Math.max(1, Number(input.circuit.laps) || 50)), on = c.tyre && DRY.includes(c.tyre) ? c.tyre : null;
    const usedOf = (x) => [...(b.u[x] ?? []), ...(on === x && c.age > 0 ? [c.age] : [])].sort((p, q) => p - q)[0];
    const use = (x) => (on === x && c.age === usedOf(x) ? { set: 'keep', tyre: x } : { set: 'used', tyre: x }), fresh = (x) => (on === x && c.age <= 0 ? { set: 'keep', tyre: x } : { set: 'new', tyre: x }), news = (x) => b.n[x] + (on === x && c.age <= 0 ? 1 : 0);
    if (!quali) {
      const order = run.kind === 'long' ? [want, want === 'M' ? 'H' : 'M', 'S'] : ['S', 'M', 'H'];
      for (const x of order) if (usedOf(x) != null && life(x, usedOf(x) + run.push) < 68) return use(x);
      for (const x of order) if (news(x) > KEEP_NEW[x] && canNew(b, x)) return fresh(x);
      const old = order.filter((x) => usedOf(x) != null && life(x, usedOf(x)) < 72).sort((x, y) => life(x, usedOf(x)) - life(y, usedOf(y)))[0];
      if (old) { run.push = Math.min(run.push, 3); return use(old); }
      const spare = order.filter((x) => news(x) > 0).sort((x, y) => news(y) - KEEP_NEW[y] - (news(x) - KEEP_NEW[x]))[0];
      return spare && !c.laps ? fresh(spare) : null;
    }
    const later = S.segs.length - 1 - S.segIdx, key = seg.name, mine = c.segBest[key];
    if (mine != null && seg.keep) {
      const rest = Object.values(S.cars).filter((x) => x.id !== c.id && !x.elim && !x.out), cut = rest.map((x) => x.segBest[key]).filter((x) => x != null).sort((p, q) => p - q)[seg.keep - 1];
      if (!(cut == null ? rest.length >= seg.keep : cut - mine < X.base * 0.006)) return null;
    }
    const uS = usedOf('S');
    if (news('S') > 0 && canNew(b, 'S') && (news('S') > later || mine != null || uS == null || life('S', uS) > 25)) return fresh('S');
    if (uS != null && life('S', uS) < 70) return use('S');
    for (const x of ['M', 'H']) { if (news(x) > 1) return fresh(x); if (usedOf(x) != null && life(x, usedOf(x)) < 60) return use(x); }
    return news('S') > 0 ? fresh('S') : uS != null ? use('S') : fresh(want);
  }

  function lapAfter(c) { return c.run?.kind === 'long' ? 'long' : quali && c.prevKind === 'push' ? 'cool' : 'push'; }

  function startSeg(c, seg) {
    const cc = X.cars[c.id], p = cc.profile, t0 = c.a, k = c.k, s = SEC[k], f = X.FR[k], w = wxNow(S.wx), dec = activeDecisions(decisions, c.id, t0);
    c.pend = []; c.note = null;
    if (F.team_radios) {
      S.radioSeen ??= {};
      for (const d of (decisions ?? []).filter((x) => x.driver_id === c.id && (x.kind === 'radio' || x.kind === 'pilot_radio') && x.t <= t0 && !S.radioSeen[x.id ?? `${c.id}:${x.t}`])) {
        S.radioSeen[d.id ?? `${c.id}:${d.t}`] = 1; const txt = String(d.value?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 180);
        if (txt) ev(t0, 'radio', `📻 ${cc.name}: ${txt}`, [c.id]);
      }
    }
    // Orden de boxes: vale hasta la entrada (el último tramo); entra al terminar ESTA vuelta. Cancelar vale hasta el mismo punto.
    if (dec.box && dec.boxT > c.lastBoxT && c.lapKind !== 'in') { c.lastBoxT = dec.boxT; c.boxAfterLap = true; c.boxedByBoss = true; }
    if (c.boxAfterLap) {
      const cx = (decisions ?? []).filter((d) => d.driver_id === c.id && d.kind === 'cancel_box' && d.t <= t0 && d.t >= c.lastBoxT).pop();
      if (cx && cx.t > (c.lastCancelT ?? -1)) { c.lastCancelT = cx.t; c.boxAfterLap = false; c.boxedByBoss = false; ev(t0, 'radio', `📻 ${cc.name}: parada cancelada, sigue en pista.`, [c.id]); }
    }
    if (k === 0 && c.lapKind !== 'out') {
      const hold = dec.manual && !c.run?.rescue && !c.limp && (!c.run?.manual || !!c.run?.open); // «Lo decido yo» sin cantidad de vueltas: sigue hasta que lo llamen
      if (c.limp || t0 >= seg.end) c.lapKind = 'in';
      else if (c.boxAfterLap || hold || c.pushLeft > 0) c.lapKind = lapAfter(c);
      else c.lapKind = 'in';
    }
    if (S.redUntil != null && t0 >= S.redFrom && t0 < S.redUntil) c.lapKind = 'in';
    // Si se larga a llover (o se seca) con la goma equivocada, el automático vuelve a cambiarla
    if (!dec.manual && !c.run?.manual && k === 0 && c.lapKind !== 'in' && wetPenalty(c.tyre, w.wet) > 6000) c.lapKind = 'in';
    if (k === 0) c.form = r1(c.form * 0.85 + R.n() * X.base * 0.0006);

    const push = c.lapKind === 'push', fast = push || c.lapKind === 'long', mode = push ? 'push' : c.lapKind === 'long' ? 'normal' : c.lapKind === 'out' ? 'normal' : 'conserve';
    const fuel = c.run?.kind === 'long' ? 1800 : quali ? 0 : 900, evo = -Math.min(900, (t0 / 1000) * 0.25);
    const ers = push ? (X.isStraight[k] && c.bat > 1 ? 'attack' : 'balanced') : 'recharge'; if (ph.ers) c.ers = ers;
    let tow = 1;
    if (F.team_orders) {
      const K = X.circuit.kind === 'velocidad' ? 0.0045 : X.circuit.kind === 'lento' ? 0.0018 : 0.003, last = (id) => (decisions ?? []).filter((x) => x.driver_id === id && x.kind === 'tow' && x.t <= t0).pop(), mine = last(c.id);
      for (const g of Object.values(S.cars)) {
        if (g.id === c.id || g.out || g.where !== 'track' || g.lapKind === 'in' || X.cars[g.id].team_id !== cc.team_id) continue;
        const d = last(g.id); if (!d || Number(d.value?.for) !== c.id || (mine && Number(mine.value?.for) === g.id && mine.t < d.t)) continue;
        const gap = g.trk?.[k] != null ? t0 - g.trk[k] : null; // cuánto antes pasó el compañero por este mismo punto
        if (c.lapKind === 'out' && g.lapKind === 'out' && g.b != null && c.lapStart > g.lapStart) tow *= 0.995;
        if (!push || gap == null || gap < 0 || gap > 2600) continue;
        if (X.isStraight[k]) tow -= (K * M) / (M - X.corners);
        S.towSeen ??= {}; if (!S.towSeen[`${g.id}:${d.t}`]) { S.towSeen[`${g.id}:${d.t}`] = true; ev(t0, 'radio', `📻 ${nm(g.id)} le da rebufo a ${cc.name}. Orden de equipo.`, [g.id, c.id]); }
        break;
      }
    }
    (c.trk ??= Array(M).fill(null))[k] = Math.round(t0);
    const lapMs = (X.base - cc.seg[k] - (p.pace - 70) * X.k.driver - c.form + TYRES[c.tyre].offset + wetPenalty(c.tyre, w.wet) + w.wet * 6500 + wearMs(c.tyre, c.wear) + fuel + evo + (push && quali ? -1200 - (seg.seg || 0) * 140 : 0)
      + (ph.tyre && fast ? tempMs(c.tyre, c.tt) : 0) + (ph.brakes ? brakeMs(c.brk) : 0) + (push && ph.ers ? TUNE.ers[ers].ms * 0.6 + 170 : 0)) * KIND_MUL[c.lapKind];
    let t = lapMs * tow * f + R.n() * X.k.sigma * (1.5 - p.consistency / 100) * 0.16;
    if (fast) {
      const e = p.errorRate * (c.wear > 65 ? 1 + (c.wear - 65) / 35 : 1) * 3 / M;
      if (R.chance(e * 2 * (1 + 2 * w.wet))) { t += 900 + R.u() * 2500; c.note = R.chance(0.45) ? 'deleted' : 'error'; } else if (R.chance((0.03 + w.wet * 0.03) / M)) c.note = 'deleted';
      if (R.chance(e * 0.12 * (1 + 2 * w.wet))) c.note = 'crash'; else if (R.chance(0.0015 / M)) c.note = 'failure';
    }
    if (c.limp) t += lapMs * f * 0.55;
    else if (c.wear > 88 && !['crash', 'failure'].includes(c.note) && R.chance(Math.min(0.3, 0.01 * (c.wear - 88)) * 3 / M)) {
      if (R.chance(0.75)) { c.limp = true; c.lapKind = 'in'; t += lapMs * f * 0.8; ev(t0, 'incident', `💥 ¡Pinchazo de ${cc.name}! Vuelve despacio a boxes.`, [c.id]); } else { c.note = 'failure'; c.punctOut = true; }
    }
    if (c.note === 'deleted') (c.flags ??= {}).deleted = true;
    c.mode = mode;
    c.b = Math.round(Math.max(t0 + 400, t0 + (c.note === 'crash' ? t * 0.6 : c.note === 'failure' ? t * 0.5 : t)));
    trail(c, PROG[k], t0, c.lapKind === 'in' && k === LAST ? 1 : 0); c.nx = [PROG[k + 1], c.b];
    const rest = X.FR.slice(k + 1).filter((_, i) => SEC[k + 1 + i] === s).reduce((a, x) => a + x, 0);
    c.tEnd = Math.round(c.b + rest * lapMs);
  }

  function garage(c, t1) { Object.assign(c, { where: 'garage', garageAt: t1, inSince: t1 + (quali ? 20000 : 45000), a: null, b: null, tStart: null, tEnd: null, lapKind: null, boxAfterLap: false, boxedByBoss: false }); }

  function endSeg(c, seg) {
    const cc = X.cars[c.id], t1 = c.b, k = c.k, s = SEC[k], f = X.FR[k], w = wxNow(S.wx);
    if (c.note === 'crash' || c.note === 'failure') {
      const crash = c.note === 'crash';
      garage(c, t1); c.out = true;
      out.laps.push({ lap: ++c.attempt, driver_id: c.id, lap_ms: null, total_ms: Math.round(t1), tyre: c.tyre, tyre_age: c.age, pits: 0, status: seg.name, pen_ms: 0, segment: seg.name, deleted: true });
      if (c.punctOut) return ev(t1, 'dnf', `💥 ${cc.name} pincha y no llega a boxes: se le termina la sesión.`, [c.id]);
      ev(t1, crash ? 'crash' : 'dnf', crash ? `💥 ${cc.name} pierde el auto en ${corner(R, X.circuit)} y termina contra las barreras. Se le termina la sesión.` : `🔧 ${cc.name} se para en la pista con un problema técnico.`, [c.id]);
      if (crash) sessionRed(t1, ` por el accidente de ${cc.name}`, 8 + R.u() * 4, true); else ev(t1, 'incident', `🟡 Bandera amarilla: retiran el auto de ${cc.name}.`, [c.id]);
      return undefined;
    }
    if (c.note === 'error') ev(t1, 'spin', `🌀 ${cc.name} se pasa de largo en ${corner(R, X.circuit)}.`, [c.id]);
    // Desgaste: el de la duración cargada en Panel → Circuitos; la vuelta de salida y la de enfriamiento gastan menos
    const kind = c.lapKind, over = Math.max(0, (c.tt ?? 0) - (TUNE.tyreOpt[c.tyre] ?? 100) - 7);
    const rate = raceWearPerLap(c.tyre, kind, w.track_c, cc.wearF, 1, Math.max(1, Number(input.circuit.laps) || 50), input.circuit) * (ph.tyre ? 1 + over * 0.03 : 1);
    c.wear = r2(c.wear + rate * f); if (kind === 'push' || kind === 'long') c.wearRate = r2(rate);
    stepTyreTemp(c, w.track_c, c.limp ? 'slow' : c.mode === 'conserve' ? 'conserve' : c.mode, false, w.wet); if (ph.brakes) stepBrakes(c, X.circuit.kind, c.mode, false);
    if (ph.ers) c.bat = r1(clamp(c.bat + (c.ers === 'attack' ? -95 : c.ers === 'recharge' ? 60 : 6) * f, 0, 100));
    if (k < LAST) { c.k = k + 1; c.a = t1; c.b = null; if (SEC[k + 1] !== s) { c.secMs[s] = t1 - c.tStart; c.sec = s + 1; c.tStart = t1; } return undefined; }
    // Fin de vuelta
    c.secMs[2] = t1 - c.tStart; c.age += 1; c.n += 1;
    const lapMs = t1 - c.lapStart, key = seg.name;
    if (kind === 'push' || kind === 'long') {
      const deleted = !!c.flags?.deleted; c.pushLeft -= 1; c.laps += 1;
      out.laps.push({ lap: ++c.attempt, driver_id: c.id, lap_ms: lapMs, total_ms: Math.round(t1), tyre: c.tyre, tyre_age: c.age, pits: 0, status: seg.name, pen_ms: 0, segment: seg.name, deleted, secs: [...c.secMs] });
      if (deleted) ev(t1, 'limits', `🏳️ Le borran la vuelta a ${cc.name} (${fmtLap(lapMs)}) por límites de pista.`, [c.id]);
      else {
        if (c.segBest[key] == null || lapMs < c.segBest[key]) { c.segBest[key] = lapMs; c.segAt[key] = t1; }
        if (c.best === null || lapMs < c.best) { c.best = lapMs; c.bestAt = t1; }
        const top = Object.values(S.cars).reduce((m, x) => (x.id !== c.id && x.segBest[key] != null && (m === null || x.segBest[key] < m) ? x.segBest[key] : m), null);
        if (top === null || lapMs < top) ev(t1, 'fastest', quali ? `⏱️ ${cc.name} se pone primero en la ${seg.name}: ${fmtLap(lapMs)}.` : `⏱️ ${cc.name} marca el mejor tiempo: ${fmtLap(lapMs)} (${TYRES[c.tyre].name}).`, [c.id]);
      }
    }
    c.flags = {}; c.prevKind = kind;
    if (kind === 'in' || c.boxAfterLap) {
      if (c.limp) { c.limp = false; c.tyre = null; c.age = 0; } // el juego pinchado se tira
      if (c.boxedByBoss) ev(t1, 'radio', `📻 ${cc.name} entra a boxes. Orden del jefe de equipo.`, [c.id]);
      return garage(c, t1);
    }
    c.lapKind = kind === 'out' ? (c.run?.kind === 'long' ? 'long' : 'push') : kind;
    // El que sigue saliendo de una tanda corta de clasificación y no tiene más vueltas, entra
    if (kind === 'out') c.prevKind = 'out';
    Object.assign(c, { k: 0, sec: 0, a: t1, b: null, tStart: t1, tEnd: null, lapStart: t1 });
    c.tr = [...c.tr.map(([p, t]) => [r4(p - 1), t]), [0, t1]].slice(-7); c.nx = null;
    return undefined;
  }

  function order(key) { return (x, y) => (x.segBest[key] ?? 9e9) - (y.segBest[key] ?? 9e9) || (x.segAt[key] ?? 9e12) - (y.segAt[key] ?? 9e12) || x.id - y.id; } // empate: el que lo marcó primero

  function closeSegment(seg) {
    // El que empezó su vuelta antes de la bandera la termina
    const pend = Object.values(S.cars).filter((c) => !c.out && !c.elim && c.where === 'track' && c.lapKind !== 'in' && c.lapKind !== 'out' && c.lapStart < seg.end);
    if (pend.length) { seg.flag = Math.min(...pend.map((c) => c.b ?? c.a)) + 1; return true; }
    for (const c of Object.values(S.cars)) if (c.where === 'track') garage(c, seg.flag);
    S.segDone.push(seg.name);
    if (seg.keep) {
      const field = Object.values(S.cars).filter((c) => !c.elim).sort(order(seg.name)), gone = field.slice(seg.keep);
      for (const c of gone) { c.elim = true; c.elimAt = S.segIdx; } // en qué tanda quedó afuera: ahí se lo clasifica
      ev(seg.flag, 'session', gone.length ? `🏁 Termina la ${seg.name}. Eliminados: ${gone.map((c) => nm(c.id)).join(', ')}.` : `🏁 Termina la ${seg.name}. Pasan todos.`, gone.map((c) => c.id));
      S.segIdx += 1;
      const nx = S.segs[S.segIdx], dry = !bestTyreFor(S.wx.wet);
      if (nx.start < seg.flag + 20000) { const d = seg.flag + 20000 - nx.start; for (let i = S.segIdx; i < S.segs.length; i++) { S.segs[i].start += d; S.segs[i].end += d; S.segs[i].flag += d; } }
      for (const c of Object.values(S.cars)) if (!c.elim && !c.out) { c.runs = autoRuns(R.hex(), c.id, S.segIdx, nx, true, dry); c.inSince = nx.start; c.prevKind = null; }
      return true;
    }
    S.done = true;
    const all = Object.values(S.cars);
    if (quali) {
      const list = [];
      for (let i = S.segs.length - 1; i >= 0; i--) for (const c of all.filter((x) => !list.includes(x.id) && !(x.elimAt < i)).sort(order(S.segs[i].name))) list.push(c.id);
      const q = (c, n) => c.segBest['Q' + n] ?? null;
      S.quali = list.map((id, i) => { const c = S.cars[id]; return { pos: i + 1, driver_id: id, q1: q(c, 1), q2: q(c, 2), q3: q(c, 3), best: q(c, 3) ?? q(c, 2) ?? q(c, 1), laps: c.laps }; });
      const pole = S.quali[0];
      if (pole) ev(seg.flag, 'finish', `🏆 ¡${nm(pole.driver_id)} se queda con la pole position! ${fmtLap(pole.best ?? 0)}.`, [pole.driver_id]);
    } else {
      S.quali = all.sort((a, b) => (a.best ?? 9e9) - (b.best ?? 9e9) || (a.bestAt ?? 9e12) - (b.bestAt ?? 9e12) || a.id - b.id).map((c, i) => ({ pos: i + 1, driver_id: c.id, q1: null, q2: null, q3: null, best: c.best, laps: c.laps }));
      ev(seg.flag, 'finish', '🏁 Bandera a cuadros: termina la sesión.');
    }
    S.results = S.quali.map((r) => ({ driver_id: r.driver_id, team_id: X.cars[r.driver_id].team_id, position: r.pos, pos: r.pos, status: 'fin', time_ms: r.best, best_ms: r.best }));
    S.finishT = seg.flag; S.t = seg.flag;
    return false;
  }
}

// ───────────────────────── Puntos de entrada ─────────────────────────
export function initState(input, R = cryptoRnd()) { return isSession(input) ? initSession(input, R) : initRace(input, R); }
export function advance(state, input, R, decisions, horizon) { return (state.kind === 'session' ? advanceSession : advanceRace)(state, input, R ?? cryptoRnd(), decisions, horizon); }
/** Corre todo de una (pruebas y laboratorio). */
export function runAll(input, R = makeRnd(), decisions = []) { const s = initState(input, R); return toOutput(s, advance(s, input, R, decisions, Number.MAX_SAFE_INTEGER)); }
export function toOutput(state, all = { laps: [], events: [], weather: [] }) {
  const cars = Object.values(state.cars);
  return { engine: ENGINE_VERSION, laps: [...all.laps].sort((a, b) => a.lap - b.lap || a.total_ms - b.total_ms || a.driver_id - b.driver_id), events: all.events, weather: all.weather, results: state.results ?? [], quali: state.quali ?? [],
    fastest: state.fastest?.id ? { driver_id: state.fastest.id, lap: state.fastest.lap, ms: state.fastest.ms } : null, laps_total: state.kind === 'session' ? 0 : state.L,
    ...(cars.some((c) => c.bag) ? { tyres: cars.filter((c) => c.bag).map(bagLeft).sort((a, b) => a.driver_id - b.driver_id) } : {}) };
}
/** Camino reciente de un auto con el final del tramo en curso (lo que se publica para dibujarlo). */
export function pathOf(state, c) {
  if (!c.tr?.length || c.out || c.done || (state.kind === 'session' && c.where !== 'track')) return null;
  return c.b == null || !c.nx ? c.tr : [...c.tr, c.nx];
}
