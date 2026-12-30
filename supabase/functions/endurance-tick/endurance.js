// COPIA GENERADA de web/src/sim/endurance.js — no editar acá (npm run sync:engine).
// Motor de las carreras de resistencia (24 h reales). Sin dependencias: lo usan la Edge Function `endurance-tick`, el Panel y las pruebas.
// Avanza de a 1 segundo. Todo el estado es JSON y lleva adentro su azar (`r`): si el servidor se corta y retoma desde lo guardado, da exactamente lo mismo.
// Tiempo en segundos desde la largada. `p` de cada auto = vueltas dadas (con decimales).
export const ENDURO_VERSION = 'enduro/1';
export const DT = 1;

/** Categorías: tiempos de servicio en boxes (s), gomas que tienen y cuánto se rompen. */
export const CLASSES = {
  HYP: { name: 'Hypercar', short: 'HYP', color: '#e10600', slicks: ['B', 'M', 'D'], fuel: 34, tyres: 15, brakes: 70, brakeH: 34, rel: 1.1 },
  LMP2: { name: 'LMP2', short: 'LMP2', color: '#1f7ae0', slicks: ['M'], fuel: 32, tyres: 17, brakes: 75, brakeH: 26, rel: 1 },
  GT3: { name: 'GT3', short: 'GT3', color: '#0c8a4d', slicks: ['M'], fuel: 38, tyres: 18, brakes: 95, brakeH: 13, rel: 0.95 },
  CUP: { name: 'Porsche Cup', short: 'CUP', color: '#b86e00', slicks: ['M'], fuel: 42, tyres: 24, brakes: 110, brakeH: 12, rel: 0.95 },
  GT4: { name: 'GT4', short: 'GT4', color: '#8a4fd0', slicks: ['M'], fuel: 46, tyres: 26, brakes: 110, brakeH: 13, rel: 0.9 },
};
export const TYRES = { B: 'Blando', M: 'Medio', D: 'Duro', L: 'Lluvia' };
export const MODES = { cuidar: 'Cuidar', normal: 'Normal', atacar: 'Atacar' };

/**
 * Circuitos. lap: ritmo de carrera limpio (s) · tank: vueltas por tanque · lane: lo que se pierde por pasar por la calle de boxes ·
 * tyre: tanques que dura un juego de gomas medias · rules: `fcy` (Daytona), `sc` (Le Mans: Safety Car y zonas lentas), `code60` (Nürburgring).
 * Los ritmos de categorías que no corren de verdad en ese circuito son estimados. Se pueden cambiar por carrera desde el Panel.
 */
export const CIRCUITS = {
  daytona: {
    name: 'Daytona', full: 'Daytona International Speedway', race: '24 Horas de Daytona', country: 'Estados Unidos', km: 5.729, turns: 12, zones: 1, rules: 'fcy', parallel: true, minStop: 0,
    lap: { HYP: 97.4, LMP2: 101.6, GT3: 107.4, CUP: 111, GT4: 115.5 }, tank: { HYP: 32, LMP2: 26, GT3: 33, CUP: 32, GT4: 35 },
    lane: 27, tyre: 1.7, over: 1, danger: 1, start: 13.67, sunset: 17.97, sunrise: 7.25, temp: [11, 21], rain: 30, stints: 3, maxRun: 4,
  },
  'le-mans': {
    name: 'Le Mans', full: 'Circuit de la Sarthe', race: '24 Horas de Le Mans', country: 'Francia', km: 13.626, turns: 38, zones: 9, rules: 'sc', parallel: false, minStop: 0,
    lap: { HYP: 209, LMP2: 221.5, GT3: 239.5, CUP: 248, GT4: 262 }, tank: { HYP: 12, LMP2: 10, GT3: 12, CUP: 12, GT4: 13 },
    lane: 36, tyre: 3.3, over: 1.2, danger: 0.9, start: 16, sunset: 21.95, sunrise: 6.07, temp: [13, 24], rain: 45, stints: 3, maxRun: 4,
  },
  nurburgring: {
    name: 'Nürburgring', full: 'Nürburgring Nordschleife + Grand Prix', race: '24 Horas de Nürburgring', country: 'Alemania', km: 25.378, turns: 170, zones: 12, rules: 'code60', parallel: true, minStop: 125,
    lap: { HYP: 442, LMP2: 466, GT3: 502, CUP: 530, GT4: 570 }, tank: { HYP: 8, LMP2: 7, GT3: 8, CUP: 8, GT4: 9 },
    lane: 55, tyre: 1.15, over: 0.7, danger: 1.35, start: 16, sunset: 21.6, sunrise: 5.4, temp: [7, 18], rain: 60, stints: 2, maxRun: 3,
  },
};
export const RULES = {
  fcy: 'Con una bandera amarilla sale el Safety Car para todo el circuito. Los boxes se cierran hasta que se arma la fila; después se puede parar y los que tienen vuelta perdida la recuperan.',
  sc: 'Los incidentes chicos se resuelven con una zona lenta a 80 km/h en ese sector. Si es grave sale el Safety Car y los que tienen vuelta perdida la recuperan.',
  code60: 'No hay Safety Car: en el sector del incidente todos van a 60 km/h (Code 60) y no se puede pasar. Las paradas tienen un tiempo mínimo.',
};

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const r3 = (x) => Math.round(x * 1000) / 1000;
export const clock = (s) => { const x = Math.max(0, Math.floor(s)); return `${Math.floor(x / 3600)}:${String(Math.floor(x / 60) % 60).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
export const lapText = (s) => { if (s == null) return '—'; const ms = Math.round(s * 1000), m = Math.floor(ms / 60000); return `${m}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`; };
const dur = (s) => (s < 100 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`);

// ── Azar (xorshift128, el estado viaja en st.r) ──
function seedOf(str) { let h = 2166136261; const o = []; for (let k = 0; k < 4; k++) { for (const c of `${str}:${k}`) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } o.push((h >>> 0) || 1); } return o; }
function rng(r) {
  const u = () => { let t = r[3]; const s = r[0]; r[3] = r[2]; r[2] = r[1]; r[1] = s; t ^= t << 11; t ^= t >>> 8; r[0] = (t ^ s ^ (s >>> 19)) >>> 0; return r[0] / 4294967296; };
  const R = { u, in: (a, b) => a + (b - a) * u(), hit: (p) => u() < p, pick: (l) => l[Math.floor(u() * l.length)], n: () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(6.283185307 * u()) };
  return R;
}

/** Datos fijos de la carrera: circuito + lo que cambió el admin. */
export function context(cfg) {
  if (cfg._x) return cfg._x;
  const C = CIRCUITS[cfg.circuit], o = cfg.over ?? {};
  const cls = {};
  for (const k of Object.keys(CLASSES)) cls[k] = { ...CLASSES[k], key: k, lap: Number(o[k]?.lap) || C.lap[k], tank: Number(o[k]?.tank) || C.tank[k] };
  const cars = Object.fromEntries(cfg.entries.map((e) => [e.id, { ...e, k: cls[e.cls], pace: Number(e.pace) || 0, rel: Number(e.rel) || 1, drivers: e.drivers?.length ? e.drivers : [{ n: 'Piloto 1', r: 80 }] }]));
  const x = { C, cls, cars, dur: cfg.dur, start: cfg.start ?? C.start, rain: cfg.rain ?? C.rain };
  Object.defineProperty(cfg, '_x', { value: x, enumerable: false, configurable: true });
  return x;
}

export const localHour = (X, t) => (X.start + t / 3600) % 24;
/** 0 = pleno día, 1 = noche cerrada */
export function night(X, t) {
  const h = localHour(X, t), { sunset, sunrise } = X.C, up = (a) => clamp(a / 0.8 + 0.5, 0, 1);
  return h > 12 ? up(h - sunset) : 1 - up(h - sunrise);
}
function airTemp(X, t) { const h = localHour(X, t), [a, b] = X.C.temp; return a + (b - a) * (0.5 + 0.5 * Math.cos(((h - 15.5) / 24) * 2 * Math.PI)); }

/** Lluvia sobre una zona en un momento (0 a 1) */
function rainAt(st, X, z, t) {
  let x = 0; const Z = X.C.zones;
  for (const s of st.showers) {
    if (t < s.a || t > s.b) continue;
    const d = Math.abs(((z - s.z + Z * 1.5) % Z) - Z / 2), near = Z === 1 ? 1 : clamp(1.6 - d / Math.max(0.5, s.w), 0, 1);
    x = Math.max(x, s.i * near * clamp(Math.min(t - s.a, s.b - t) / 420, 0, 1));
  }
  return x;
}
/** Pronóstico público: próximas 3 horas cada 20 min. Cuanto más lejos, menos seguro. */
export function forecast(st, cfg) {
  const X = context(cfg), Z = X.C.zones, out = [];
  for (let k = 0; k < 9; k++) {
    const a = st.t + k * 1200; let m = 0;
    for (let q = 0; q < 4; q++) for (let z = 0; z < Z; z += Math.max(1, Math.floor(Z / 4))) m = Math.max(m, rainAt(st, X, z, a + q * 300));
    const fog = st.fogs[(Math.floor(a / 1200)) % st.fogs.length], sure = 1 - k * 0.085, p = m > 0.05 ? 0.55 + 0.45 * Math.min(1, m * 1.6) : 0.04 + fog * 0.25;
    out.push(Math.round(clamp(0.28 + (p - 0.28) * sure + (fog - 0.5) * 0.24 * (1 - sure), 0, 1) * 20) * 5);
  }
  return out;
}

const defPlan = (X) => ({ stints: X.C.stints, tyres: 0, sc: true, rain: true, repair: true, brakes: true });

/** Arma la carrera: clima, clasificación y grilla. */
export function init(cfg, seed) {
  const X = context(cfg), st = { v: ENDURO_VERSION, t: 0, r: seedOf(seed), seq: 0, done: false, flag: null, zones: [], lead: null, best: {}, cars: {}, ord: {}, wet: Array(X.C.zones).fill(0), showers: [], fogs: [], hour: 0, lastOrder: 0 };
  const R = rng(st.r);
  st.fogs = [...Array(80)].map(() => r3(R.u()));
  if (R.hit(clamp(X.rain / 100, 0, 1))) {
    const n = 1 + Math.floor(R.u() * (1 + X.rain / 22));
    for (let i = 0; i < n; i++) { const a = R.in(-0.02, 0.97) * X.dur, L = Math.min(X.dur * 0.3, 60 * (12 + 70 * R.u() * R.u() * (0.6 + X.rain / 100))); st.showers.push({ a: Math.round(a), b: Math.round(a + L), i: r3(R.in(0.25, 1)), z: r3(R.u() * X.C.zones), w: r3(R.in(0.12, 0.6) * X.C.zones) }); }
  }
  if (X.dur > 6 * 3600 && R.hit(0.07)) st.fog = { a: Math.round(((24 + 4.5 - X.start) % 24) * 3600 + R.in(-5400, 3600)), L: Math.round(R.in(1500, 4200)) }; // niebla de madrugada
  const q = cfg.entries.map((e) => { const c = X.cars[e.id], top = Math.max(...c.drivers.map((d) => Number(d.r) || 80)); return { id: e.id, lap: c.k.lap * 0.972 * (1 - c.pace / 100 + (85 - top) * 0.0003 + R.n() * 0.0016) }; });
  const slow = (id) => X.cars[id].k.lap; // adelante la categoría más rápida, como en la largada de verdad
  q.sort((a, b) => slow(a.id) - slow(b.id) || a.lap - b.lap);
  st.grid = q.map((x) => [x.id, r3(x.lap)]);
  q.forEach((x, i) => {
    const c = X.cars[x.id], wet = rainAt(st, X, 0, 0) > 0.3;
    const gap = X.C.km > 10 ? 0.0011 : 0.0024, firstOfClass = [...new Set(q.map((y) => X.cars[y.id].k.key))].indexOf(c.k.key);
    st.cars[x.id] = { p: -r3((i * gap + firstOfClass * gap * 6) * 1e3) / 1e3 - gap, s: 'run', fuel: 1, ty: wet ? 'L' : 'M', wear: 0, heat: 0.7, brk: 0, d: 0, mode: 'normal', man: false, plan: defPlan(X), dr: c.drivers.map(() => ({ t: 0, w: [] })),
      from: 0, sl: 0, dl: 0, pits: 0, last: null, best: null, t0: null, form: r3(R.n()), noise: 0, sets: 0, fix: null, dmg: 0, pen: 0, box: null, pitT: 0, gar: 0, h: [], log: [], hist: [] };
  });
  st.grid.forEach(([id]) => { const c = st.cars[id]; c.from = 0; });
  return st;
}

const PARTS = [['el alternador', 5, 14], ['la caja de cambios', 14, 55], ['la suspensión', 8, 30], ['un radiador', 9, 28], ['el embrague', 15, 60], ['la dirección asistida', 6, 22], ['la bomba de nafta', 6, 20], ['un sensor del motor', 1.5, 5], ['el sistema eléctrico', 3, 15], ['el escape', 4, 14], ['un rulemán de rueda', 6, 18], ['el sistema de frenos', 5, 16]];
const FATAL = ['rotura de motor', 'rotura de la caja', 'incendio en el motor', 'rotura del turbo', 'falla eléctrica sin arreglo'];

const rate = (perHour) => perHour / 3600;
/** Segundos que manejó ese piloto dentro de una ventana hacia atrás */
export function driven(c, i, t, win) {
  let s = 0; for (const [a, b] of c.dr[i].w) s += Math.max(0, Math.min(b, t) - Math.max(a, t - win));
  if (c.d === i && c.from != null && (c.s === 'run')) s += Math.max(0, t - Math.max(c.from, t - win));
  return s;
}
/** Cuánto puede seguir manejando (s): 4 h cada 6 (3 en Nürburgring) y 14 h en total */
export function canDrive(X, c, i, t) {
  const cap = X.dur >= 20 * 3600 ? 14 * 3600 : X.dur > 7200 ? X.dur * 0.6 : 1e9;
  if (c.dr.length === 1) return 1e9;
  const run = c.dr.length === 2 ? Math.max(3.6, X.C.maxRun) : X.C.maxRun; // con dos pilotos no se puede descansar más
  return Math.min(run * 3600 - driven(c, i, t, 6 * 3600), Math.max(0, cap - c.dr[i].t - (c.d === i && c.s === 'run' ? t - c.from : 0)));
}
const lapUse = (k) => 1 / k.tank;

export function advance(st, cfg, orders, to) {
  const X = context(cfg), { C } = X, R = rng(st.r), Z = C.zones, out = { events: [], laps: [] };
  const ids = st.grid.map((g) => g[0]).filter((id) => st.cars[id]);
  const nm = (id) => `#${X.cars[id].num} ${X.cars[id].team}`, drv = (id, i = st.cars[id].d) => X.cars[id].drivers[i]?.n ?? 'el piloto';
  const ev = (kind, text, cars = [], lvl = 2) => out.events.push({ seq: ++st.seq, t: Math.round(st.t), kind, text, cars, lvl });
  const say = (id, text) => { const c = st.cars[id]; c.log = [...c.log.slice(-11), [Math.round(st.t), text]]; };
  const zoneOf = (p) => Math.floor((((p % 1) + 1) % 1) * Z);
  const kmh = (v) => v / 3600 / C.km; // vueltas por segundo
  const meanWet = () => st.wet.reduce((a, b) => a + b, 0) / Z;
  const next = { list: [...orders].filter((o) => o.id > st.lastOrder).sort((a, b) => a.id - b.id) };

  const rank = () => {
    const l = ids.slice().sort((a, b) => { const x = st.cars[a], y = st.cars[b]; if (x.s === 'fin' && y.s === 'fin' && Math.floor(x.p) === Math.floor(y.p)) return x.fin - y.fin; return y.p - x.p || (x.t0 ?? 0) - (y.t0 ?? 0); });
    return l;
  };
  const classOf = (l, id) => { let n = 0; for (const x of l) if (X.cars[x].cls === X.cars[id].cls) { n++; if (x === id) return n; } return n; };

  /** Pone una zona lenta o el Safety Car, según las reglas de cada circuito */
  function neutral(p, grave, why) {
    if (st.over) return;
    if (C.rules !== 'fcy' && !(C.rules === 'sc' && grave)) {
      const z = zoneOf(p), L = C.rules === 'code60' ? R.in(420, grave ? 2100 : 1000) : R.in(300, 960), had = st.zones.find((x) => x.z === z);
      if (had) had.b = Math.max(had.b, st.t + L); else { st.zones.push({ z, b: Math.round(st.t + L) }); ev('slow', C.rules === 'code60' ? `🟣 Code 60 en el sector ${z + 1} ${why}.` : `🐢 Zona lenta en el sector ${z + 1} ${why}.`); }
      return;
    }
    if (st.flag) { st.flag.L = Math.min(st.flag.L + R.in(120, 420), 3600); return; }
    const lead = ids.filter((i) => st.cars[i].s === 'run').sort((a, b) => st.cars[b].p - st.cars[a].p)[0];
    if (!lead) return;
    st.zones = [];
    st.flag = { kind: 'SC', a: Math.round(st.t), p: st.cars[lead].p + 0.012, L: grave ? R.in(900, 1900) : R.in(560, 1050), open: C.rules !== 'fcy', wave: false, end: false };
    ev('sc', `🟡 ${C.rules === 'fcy' ? 'Amarilla en todo el circuito' : 'Sale el Safety Car'} ${why}.${C.rules === 'fcy' ? ' Boxes cerrados.' : ''}`, [], 3);
  }

  /** Quién sube en la próxima parada */
  function pickDriver(id, wanted) {
    const c = st.cars[id], k = X.cars[id].k, stint = k.lap * k.tank * 1.04, left = X.dur - st.t, n = c.dr.length;
    const ok = (i) => canDrive(X, c, i, st.t) >= Math.min(stint * 0.92, left + k.lap);
    if (wanted != null && wanted < n && ok(wanted)) return wanted;
    if (wanted != null && wanted < n && wanted !== c.d) say(id, `${drv(id, wanted)} no puede subir: llegó al máximo de manejo permitido. Sube otro.`);
    const rest = (i) => { const w = c.dr[i].w.at(-1); return i === c.d ? 0 : w ? st.t - w[1] : 1e6; };
    const order = c.plan.order?.length ? c.plan.order.filter((i) => i < n) : null;
    if (c.dl < (c.plan.stints || C.stints) && ok(c.d) && wanted == null) return c.d;
    if (order?.length > 1) { const at = order.indexOf(c.d); for (let q = 1; q <= order.length; q++) { const i = order[(at + q) % order.length]; if (i !== c.d && ok(i)) return i; } }
    const cand = c.dr.map((_, i) => i).filter((i) => i !== c.d && ok(i));
    if (!cand.length) return c.dr.map((_, i) => i).sort((a, b) => canDrive(X, c, b, st.t) - canDrive(X, c, a, st.t))[0]; // nadie llega a un turno entero: el que más puede
    if (left < 2.4 * 3600 && X.dur > 6 * 3600) return cand.sort((a, b) => X.cars[id].drivers[b].r - X.cars[id].drivers[a].r)[0]; // el mejor para el final
    return cand.sort((a, b) => (rest(b) > 5400 ? 1 : 0) - (rest(a) > 5400 ? 1 : 0) || c.dr[a].t - c.dr[b].t || a - b)[0];
  }

  const bestTyre = (id) => { const c = st.cars[id], k = X.cars[id].k; if (wantWet(false)) return 'L'; if (c.plan.slick && k.slicks.includes(c.plan.slick)) return c.plan.slick; if (k.slicks.length === 1) return k.slicks[0]; const cold = trackT < 17; return cold ? 'B' : trackT > 32 ? 'D' : 'M'; };
  let wetSoon = st.wetSoon ?? 0, trackT = st.trackT ?? 20;
  const wantWet = (on) => (on ? wetSoon > 0.2 : wetSoon > 0.33);

  /** Entra a boxes al cruzar la línea */
  function enter(id, why) {
    const c = st.cars[id], e = X.cars[id], k = e.k, o = c.box ?? {}, left = X.dur - st.t, lapsLeft = Math.max(1, left / (k.lap * 1.03) + 1.3);
    const seg = [c.from, st.t]; c.dr[c.d].w.push([Math.round(seg[0]), Math.round(seg[1])]); c.dr[c.d].w = c.dr[c.d].w.slice(-14); c.dr[c.d].t += st.t - seg[0];
    c.hist.push([c.d, c.sl, c.ty, Math.round(st.t)]); c.hist = c.hist.slice(-60);
    const full = clamp(lapsLeft * lapUse(k) * 1.03 + 0.03, 0.12, 1), target = o.fuel != null ? clamp(o.fuel, 0.05, 1) : full, add = Math.max(0, target - c.fuel);
    const stintWear = 1 / C.tyre, nextT = o.tyre ?? null, was = c.d;
    // Gomas: el jefe manda; si no, las cambia cuando no llegan al final del próximo tanque
    let ty = null;
    if (nextT === 'no') ty = null; else if (nextT) ty = nextT;
    else { const b = bestTyre(id), cat = (b === 'L') !== (c.ty === 'L'), want = c.plan.tyres > 0 ? c.sets + 1 >= c.plan.tyres : c.wear + stintWear * Math.min(1, lapsLeft / k.tank) * 0.96 > 1.02; if (cat || want || c.flat) ty = b; }
    if (ty && ty !== 'L' && !k.slicks.includes(ty)) ty = k.slicks[0];
    const d = pickDriver(id, o.driver ?? null), swap = d !== was;
    let brakes = !!o.brakes || (c.plan.brakes && !c.man && c.brk > 0.78 && (left / 3600) / k.brakeH > 0.97 - c.brk) || c.brk > 0.97;
    if (brakes && left < 1200 && !o.brakes) brakes = false;
    let work = 0; const what = [];
    const fuelT = add > 0.02 ? 4 + k.fuel * (C.minStop ? 2.6 : 1) * add : 0, tyT = ty ? k.tyres + Math.abs(R.n()) * 1.6 : 0, swT = swap ? 21 + Math.abs(R.n()) * 2.5 : 0;
    work = C.parallel ? Math.max(fuelT, tyT, swT) : Math.max(fuelT, swT) + tyT; // en Le Mans no se tocan las gomas mientras se carga nafta
    if (add > 0.02) what.push(target > 0.97 ? 'tanque lleno' : 'nafta'); if (ty) what.push(ty === 'L' ? 'gomas de lluvia' : k.slicks.length > 1 ? `gomas ${{ B: 'blandas', M: 'medias', D: 'duras' }[ty]}` : 'gomas nuevas'); if (swap) what.push(`sube ${drv(id, d)}`);
    let slow = null;
    if (work > 4 && R.hit(0.035)) { const x = R.in(7, 28); work += x; slow = x; }
    if (brakes) { work += k.brakes * R.in(0.9, 1.25); what.push('frenos nuevos'); }
    if (C.minStop && work > 1) work = Math.max(work, C.minStop);
    if (c.pen) { work += c.pen; what.push(`cumple ${c.pen} s de penalización`); c.pen = 0; }
    let gar = 0;
    if (c.fix && (c.fix.must || o.repair || (c.plan.repair && !c.man && worth(id)))) { gar = c.fix.s * R.in(0.8, 1.3); what.push(`${gar > 150 ? 'al garaje: arregla' : 'arregla'} ${c.fix.n}`); }
    c.pitX = { fuel: Math.min(1, c.fuel + add), ty, d, brakes, fix: gar > 0 };
    c.s = gar > 150 ? 'gar' : 'pit'; c.pitA = Math.round(st.t); c.pitB = st.t + C.lane + work + gar; c.pits++; c.box = null; c.flat = false; c.gar += gar;
    if (gar > 0) c.why = c.fix.n;
    if (gar > 150) ev('garage', `🔧 ${nm(id)} va al garaje: ${c.fix.n}. Calculan ${dur(gar)}.`, [id], 3);
    else if (slow || brakes || gar || swap) ev('pit', `🛞 ${nm(id)} para${why ? ` ${why}` : ''}: ${what.join(', ') || 'pasa por boxes'}.${slow ? ` Parada lenta: pierde ${Math.round(slow)} s.` : ''}`, [id], 1);
    say(id, `Parada ${c.pits}: ${what.join(', ') || 'sin servicio'}. ${Math.round(work + gar)} s detenido.`);
  }
  /** ¿Conviene arreglar el daño? Lo que se pierde por vuelta contra lo que tarda */
  function worth(id) { const c = st.cars[id], k = X.cars[id].k; return c.fix.loss * (X.dur - st.t) > c.fix.s * 1.15 || c.fix.s < 12; }
  function leave(id) {
    const c = st.cars[id], x = c.pitX; c.s = 'run'; c.fuel = x.fuel; c.from = st.t; c.pitT += st.t - c.pitA;
    if (x.ty) { c.ty = x.ty; c.wear = 0; c.heat = 0; c.sets = 0; } else { c.sets = (c.sets ?? 0) + 1; c.heat = Math.min(c.heat, 0.45); }
    if (x.brakes) c.brk = 0;
    if (x.fix) { if (c.s === 'run' && c.pitB - c.pitA > 200) ev('back', `✅ ${nm(id)} vuelve a pista después de ${dur(c.pitB - c.pitA)}.`, [id]); c.fix = null; c.why = null; c.limp = false; }
    if (x.d !== c.d) { c.d = x.d; c.dl = 0; c.form = r3(R.n()); }
    c.dl++; c.sl = 0; c.flat = false; c.pitX = null; c.t0 = c.pitA; // la vuelta de salida incluye la parada
    if (!c.fix) c.limp = false;
  }
  function out_(id, why, p) { const c = st.cars[id]; if (c.s === 'run') { c.dr[c.d].w.push([Math.round(c.from), Math.round(st.t)]); c.dr[c.d].t += st.t - c.from; } c.s = 'out'; c.why = why; c.outT = Math.round(st.t); c.box = null; ev('out', `❌ ${nm(id)} abandona: ${why}.`, [id], 3); }

  while (st.t < to && !st.done) {
    st.t += DT; const t = st.t;
    const nt = night(X, t);
    // ── Clima y sectores, cada 10 s ──
    if (t % 10 < DT) {
      trackT = airTemp(X, t) + 9 * (1 - nt);
      for (let z = 0; z < Z; z++) { const r = rainAt(st, X, z, t), w = st.wet[z]; st.wet[z] = r3(clamp(w + (r > 0.02 ? (r * 1.15 - w) * 0.022 : -(0.0016 + 0.00006 * trackT) * (0.35 + w)), 0, 1)); }
      const m = meanWet();
      let soon = 0; for (let z = 0; z < Z; z++) soon += clamp(st.wet[z] + (rainAt(st, X, z, t + 420) - st.wet[z]) * 0.45, 0, 1); wetSoon = soon / Z;
      trackT = st.trackT = r3(trackT); wetSoon = st.wetSoon = r3(wetSoon);
      const wetNow = m > 0.12; if (wetNow !== !!st.isWet) { st.isWet = wetNow; ev('weather', wetNow ? (Z > 1 ? '🌧️ Llueve en parte del circuito: la pista se moja.' : '🌧️ Llueve: la pista se moja.') : '🌤️ La pista se seca.', [], 3); }
      for (const z of st.zones) if (z.b <= t) ev('green', `🟢 Sector ${z.z + 1} libre otra vez.`, [], 1);
      st.zones = st.zones.filter((z) => z.b > t);
      const dk = nt > 0.5; if (st.dark !== undefined && dk !== st.dark) ev('sun', dk ? '🌙 Cae la noche: los autos corren con luces.' : '🌅 Amanece en el circuito.', [], 3); st.dark = dk;
      if (st.fog && t > st.fog.a && !st.fog.on) { st.fog.on = true; if (C.rules === 'code60') { for (let z = 0; z < Z; z++) st.zones.push({ z, b: Math.round(t + st.fog.L * 0.6) }); ev('fog', '🌫️ Niebla cerrada: Code 60 en todo el circuito.', [], 3); } else { neutral(0, true, 'por niebla'); if (st.flag) st.flag.L = st.fog.L; } }
      const h = Math.floor(t / 3600);
      if (h > st.hour && t < X.dur) { st.hour = h; const l = rank(), by = []; for (const id of l) if (!by.some((b) => X.cars[b].cls === X.cars[id].cls) && st.cars[id].s !== 'out') by.push(id); const g = l[1] && st.cars[l[0]].p - st.cars[l[1]].p; ev('hour', `⏱️ ${h === 1 ? 'Se cumple la primera hora' : `Van ${h} horas`}. Lidera ${nm(l[0])}${g != null ? (g >= 1 ? `, con ${Math.floor(g)} ${Math.floor(g) === 1 ? 'vuelta' : 'vueltas'} de ventaja` : `, a ${Math.round(g * X.cars[l[0]].k.lap)} s del segundo`) : ''}.${by.length > 1 ? ` ${by.slice(1).map((id) => `${X.cars[id].k.name}: ${nm(id)}`).join(' · ')}.` : ''}`, [l[0]], 3); }
    }
    // ── Órdenes de los jefes ──
    while (next.list.length && next.list[0].t <= t) {
      const o = next.list.shift(), c = st.cars[o.car]; st.lastOrder = Math.max(st.lastOrder, o.id);
      if (!c || c.s === 'out' || c.s === 'fin') continue;
      const v = o.value ?? {};
      if (o.kind === 'box') { c.box = { tyre: v.tyre || null, driver: Number.isInteger(v.driver) ? v.driver : null, fuel: v.fuel != null ? Number(v.fuel) : null, repair: !!v.repair, brakes: !!v.brakes, boss: true, when: v.when === 'fuel' ? 'fuel' : 'now' }; say(o.car, c.box.when === 'fuel' ? 'Anotado para la próxima parada.' : 'Box, box: entra al terminar esta vuelta.'); }
      else if (o.kind === 'cancel') { if (c.box) { c.box = null; say(o.car, 'Parada cancelada: sigue en pista.'); } }
      else if (o.kind === 'mode' && MODES[v.mode]) { c.mode = v.mode; say(o.car, `Ritmo: ${MODES[v.mode].toLowerCase()}.`); }
      else if (o.kind === 'manual') { c.man = !!v.on; say(o.car, c.man ? 'Decidís vos: sólo entra solo si se queda sin nafta o se rompe.' : 'El automático vuelve a manejar la estrategia.'); }
      else if (o.kind === 'plan') { const q = {}; for (const k of ['sc', 'rain', 'repair', 'brakes']) if (typeof v[k] === 'boolean') q[k] = v[k]; for (const k of ['stints', 'tyres']) if (Number.isInteger(v[k])) q[k] = clamp(v[k], 0, 6); if (Array.isArray(v.order)) q.order = v.order.filter((i) => Number.isInteger(i) && i >= 0 && i < c.dr.length).slice(0, 12); if ('slick' in v) q.slick = X.cars[o.car].k.slicks.includes(v.slick) ? v.slick : null; Object.assign(c.plan, q); if (Number.isInteger(v.first) && v.first < c.dr.length && t < 3) c.d = v.first; say(o.car, 'Plan actualizado.'); }
      else if (o.kind === 'retire') { out_(o.car, 'lo retira el equipo', c.p); }
    }
    if (st.fresh !== 0) { st.fresh = 0; ev('start', `🟢 ¡Arrancan las ${cfg.name ?? C.race}! ${ids.length} autos en pista.`, [], 3); }

    // ── Safety Car ──
    const F = st.flag, run = [];
    for (const id of ids) { const c = st.cars[id]; if (c.s === 'run') run.push(id); else if ((c.s === 'pit' || c.s === 'gar') && c.pitB <= t && !(st.over && c.s === 'gar' && t > X.dur + 60)) { leave(id); run.push(id); } }
    const scV = 1 / (X.cls.HYP.lap * (C.km > 10 ? 1.95 : 1.85));
    if (F) {
      F.p += scV * DT; const age = t - F.a, pack = C.km > 10 ? 520 : 290;
      if (!F.open && age > pack) { F.open = true; ev('sc', '🟡 La fila está armada: boxes abiertos.', [], 2); }
      if (!F.wave && age > pack + 230) { // los que tienen vuelta perdida y quedaron adelante de su líder la recuperan
        F.wave = true; const back = (id) => (((F.p - st.cars[id].p) % 1) + 1) % 1, l = rank().filter((i) => run.includes(i)), who = [];
        for (const id of run) { const lead = l.find((x) => X.cars[x].cls === X.cars[id].cls); if (lead !== id && st.cars[lead].p - st.cars[id].p > 0.9 && back(id) < back(lead)) { st.cars[id].wv = r3(back(id)); who.push(id); } }
        if (who.length) ev('wave', `↩️ ${who.length === 1 ? `${nm(who[0])} recupera una vuelta` : `${who.length} autos recuperan una vuelta`} detrás del Safety Car.`, who, 2);
      }
      if (!F.end && age > pack + F.L && !run.some((i) => st.cars[i].wv != null)) { F.end = true; F.lap = Math.floor(Math.max(...run.map((i) => st.cars[i].p))) + 1; ev('sc_end', '🟡 El Safety Car se va en esta vuelta.', [], 3); }
      if (F.end && (!run.length || Math.max(...run.map((i) => st.cars[i].p)) >= F.lap || t - F.a > 9000)) { st.flag = null; for (const i of ids) delete st.cars[i].wv; ev('restart', '🟢 ¡Bandera verde! Se relanza la carrera.', [], 3); }
    }

    // ── Movimiento ──
    const frac = new Map(run.map((id) => [id, ((st.cars[id].p % 1) + 1) % 1])), line = run.slice().sort((a, b) => frac.get(b) - frac.get(a)), N = line.length;
    const slowV = kmh(C.rules === 'code60' ? 60 : 80), want = new Map(), inSlow = new Map();
    for (const id of line) {
      const c = st.cars[id], e = X.cars[id], k = e.k, D = e.drivers[c.d] ?? e.drivers[0], z = Math.floor(frac.get(id) * Z) % Z, w = st.wet[z], run_h = (t - c.from) / 3600;
      const tired = Math.max(0, run_h - 1.4) * 0.0016 + Math.max(0, c.dr[c.d].t / 3600 - 7) * 0.0004;
      let q = 1 - e.pace / 100 + (85 - (Number(D.r) || 80)) * 0.00026 + tired + c.form * 0.0009 + c.noise * 0.0012 + (c.fuel - 0.5) * 0.007;
      q += c.ty === 'L' ? 0.045 + w * 0.085 : w * 0.24 + ({ B: -0.003, M: 0, D: 0.0025 }[c.ty] ?? 0);
      q += 0.012 * c.wear * c.wear + (c.wear > 1 ? (c.wear - 1) * 0.12 : 0) + (1 - c.heat) * 0.045 + (c.brk > 0.9 ? (c.brk - 0.9) * 0.08 : 0);
      q += { cuidar: 0.006, normal: 0, atacar: -0.0035 }[c.mode] + nt * 0.004 + (c.fix ? c.fix.loss : 0);
      let v = 1 / (k.lap * q);
      if (c.limp) v *= 0.42; if (c.lost > 0) { v *= 0.12; c.lost -= DT; }
      const sz = st.zones.length && st.zones.some((s) => s.z === z); inSlow.set(id, sz);
      if (sz) v = Math.min(v, slowV);
      if (F) v = Math.min(v, 1 / (k.lap * (c.wv != null ? 1.12 : 1.3)));
      want.set(id, v); c.v0 = v;
    }
    const sp = (C.km > 10 ? 0.0009 : 0.0021), got = new Map();
    for (let i = 0; i < N; i++) {
      const id = line[i], c = st.cars[id], v = want.get(id); let a = null, g = 9;
      if (N > 1) { a = line[(i - 1 + N) % N]; g = (((frac.get(a) - frac.get(id)) % 1) + 1) % 1; }
      let nv = v;
      if (F) {
        const back = (((F.p - c.p) % 1) + 1) % 1;
        if (c.wv != null) { if (back > 0.5) delete c.wv; } // ya pasó al Safety Car: da la vuelta y se pone al final de la fila
        else {
          if (back < sp * 2.2) nv = Math.min(nv, scV * (back < sp ? 0.7 : 1));
          if (a && st.cars[a].wv == null && g < sp) nv = Math.min(nv, (got.get(a) ?? want.get(a)) * (g < sp * 0.6 ? 0.75 : 1));
        }
      } else if (a) {
        const o = st.cars[a], gs = g * X.cars[id].k.lap, va = got.get(a) ?? want.get(a);
        if (gs < 0.9 && v > va) {
          if (c.pas !== a) {
            const adv = v / va - 1, same = X.cars[a].cls === X.cars[id].cls;
            if (inSlow.get(id)) nv = va;
            else if (R.hit((same ? 0.006 + adv * 7 : 0.22 + adv * 4) * C.over)) {
              c.pas = a;
              if (R.hit((same ? 0.0016 : 0.00011) * C.danger * (1 + 2 * st.wet[zoneOf(c.p)] + nt * 0.4))) touch(id, a, same);
            } else nv = va;
          }
        } else if (c.pas != null && c.pas !== a) c.pas = null;
        void o;
      }
      got.set(id, nv);
    }
    let order = null;
    for (const id of line) {
      const c = st.cars[id], e = X.cars[id], k = e.k; if (c.s !== 'run') continue;
      const p0 = c.p, dp = got.get(id) * DT; c.p = p0 + dp;
      const eff = clamp((dp * k.lap) / DT, 0.1, 1.05), m = c.mode;
      const f0 = c.fuel; c.fuel = Math.max(0, f0 - dp * lapUse(k) * (F || inSlow.get(id) ? 0.5 : 1) * { cuidar: 0.94, normal: 1, atacar: 1.035 }[m]); void f0;
      const wetz = st.wet[zoneOf(p0)];
      c.wear += (dp * eff / (C.tyre * k.tank)) * { B: 1.45, M: 1, D: 0.74, L: wetz > 0.2 ? 0.95 : 3 }[c.ty] * { cuidar: 0.85, normal: 1, atacar: 1.18 }[m];
      c.heat = clamp(c.heat + (F ? -0.0012 * (c.heat - 0.45) * 8 : eff * (0.006 + 0.00028 * trackT)), 0, 1);
      c.brk += (DT / 3600 / k.brakeH) * eff * (m === 'atacar' ? 1.12 : m === 'cuidar' ? 0.88 : 1);
      // Problemas: tasa por hora × cansancio, noche, lluvia, ritmo
      if (!F && c.t0 != null) {
        const tired = Math.max(0, (t - c.from) / 3600 - 1.5), D = e.drivers[c.d] ?? {}, slick = c.ty !== 'L' && wetz > 0.25;
        const err = C.danger * (1 + nt * 0.35 + tired * 0.35 + wetz * 1.3 + (slick ? 3.5 : 0) + (c.heat < 0.4 ? 0.8 : 0)) * { cuidar: 0.7, normal: 1, atacar: 1.45 }[m] * (1 + (84 - (Number(D.r) || 80)) * 0.022) * (c.brk > 0.92 ? 1.6 : 1) * (inSlow.get(id) ? 0.1 : 1);
        const mec = { cuidar: 0.85, normal: 1, atacar: 1.2 }[m] * k.rel / e.rel * (0.75 + 0.5 * (t / X.dur));
        const x = R.u(), cut = [0.05 * err, 0.016 * err, 0.0085 * err, 0.015 * (1 + 4 * Math.max(0, c.wear - 0.9)), 0.03 * mec, 0.0052 * mec, 0.007].map(rate);
        let i = 0, sum = 0; while (i < cut.length && x >= (sum += cut[i])) i++;
        if (i === 0) { c.lost = R.in(8, 34); ev('spin', `🌀 ${nm(id)} (${drv(id)}) ${R.pick(['hace un trompo', 'se va largo y pierde tiempo', 'pisa el pasto y sigue'])}.`, [id], 1); }
        else if (i === 1) hurt(id, `golpea la barrera`, 0.35);
        else if (i === 2) { const dead = R.hit(0.62); if (dead) out_(id, 'choque fuerte', c.p); else { c.fix = { n: 'el auto después del golpe', s: R.in(1200, 6600), loss: 0.02, must: true }; c.limp = true; c.box = { ...(c.box ?? {}) }; ev('crash', `💥 ${nm(id)} (${drv(id)}) choca fuerte y vuelve como puede a boxes.`, [id], 3); } neutral(c.p, dead, `por el choque de ${nm(id)}`); }
        else if (i === 3) { c.limp = true; c.flat = true; c.box = { ...(c.box ?? {}) }; if (R.hit(0.15)) c.fix = c.fix ?? { n: 'el guardabarros que rompió la goma', s: R.in(40, 260), loss: 0.01, must: true }; ev('puncture', `🛞 Pinchazo de ${nm(id)}: vuelve despacio a boxes.`, [id], 2); }
        else if (i === 4) { const [n, a, b] = R.pick(PARTS), s = 60 * (a + (b - a) * R.u() * R.u()), must = R.hit(0.55); if (!c.fix) { c.fix = { n, s, loss: must ? 0.03 : R.in(0.004, 0.016), must }; if (must) c.box = { ...(c.box ?? {}) }; ev('mech', `⚠️ ${nm(id)} tiene un problema con ${n}${must ? ' y va a boxes' : '. Sigue en pista, más lento'}.`, [id], 2); say(id, `Problema con ${n}: arreglarlo lleva unos ${dur(s)}. ${must ? 'Hay que entrar.' : `Perdemos unos ${(c.fix.loss * k.lap).toFixed(1).replace('.', ',')} s por vuelta si seguimos así.`}`); } }
        else if (i === 5) { const w = R.pick(FATAL), track = R.hit(0.5); out_(id, w, c.p); if (track) neutral(c.p, C.rules === 'fcy' && R.hit(0.4), `para sacar a ${nm(id)}`); }
        else if (i === 6) { c.pen += 0 + (C.rules === 'sc' ? 10 : 15); ev('penalty', `🟨 Penalización para ${nm(id)}: ${C.rules === 'sc' ? 10 : 15} s por ${R.pick(['exceder los límites de pista', 'velocidad en la calle de boxes', 'no respetar una bandera azul', 'un toque evitable'])}. La cumple en la próxima parada.`, [id], 2); }
        if (c.s !== 'run') continue;
      }
      // Cruza la línea
      const L = Math.floor(c.p);
      if (L > Math.floor(p0) && c.p >= 0) {
        const at = t - DT + ((L - p0) / dp) * DT;
        if (c.t0 != null && L > 0) {
          const lap = at - c.t0; c.last = r3(lap); c.sl++;
          const clean = !F && !st.zones.length && c.sl > 1;
          if (clean && (c.best == null || lap < c.best)) { c.best = r3(lap); const b = st.best[e.cls]; if (!b || lap < b[1]) { if (b && t > 1800 && b[1] - lap > 0.05) ev('fastest', `🟣 Vuelta rápida en ${k.name}: ${nm(id)} (${drv(id)}), ${lapText(lap)}.`, [id], 1); st.best[e.cls] = [id, r3(lap), c.d]; } }
          out.laps.push([id, L, Math.round(lap * 1000), Math.round(at * 10) / 10, c.d, c.ty]);
        }
        c.t0 = at; c.noise = r3(clamp((c.noise ?? 0) * 0.5 + R.n() * 0.8, -2.5, 2.5));
        if (st.over) { c.s = 'fin'; c.fin = at; c.p = L; c.dr[c.d].w.push([Math.round(c.from), Math.round(t)]); c.dr[c.d].t += t - c.from; continue; }
        if (t >= X.dur) {
          order = order ?? rank().filter((i) => st.cars[i].s !== 'out');
          if (order[0] === id || t > X.dur + X.cls.HYP.lap * 2.5) { st.over = Math.round(t); st.flag = null; st.zones = []; c.s = 'fin'; c.fin = at; c.p = L; c.dr[c.d].w.push([Math.round(c.from), Math.round(t)]); c.dr[c.d].t += t - c.from; ev('finish', `🏁 ¡Bandera a cuadros! ${nm(id)} gana las ${cfg.name ?? C.race} con ${L} vueltas.`, [id], 3); continue; }
        }
        // ¿Para?
        const use = lapUse(k) * { cuidar: 0.94, normal: 1, atacar: 1.035 }[m], left = X.dur - t, dry = c.fuel < use * 1.12, reach = c.fuel >= (left / k.lap + 1.15) * use;
        let why = null;
        if (c.box && (c.box.when !== 'fuel' || dry)) why = c.flat ? 'por el pinchazo' : '';
        else if (dry && !(reach && left < k.lap * 3)) why = '';
        else if (c.d != null && canDrive(X, c, c.d, t) < k.lap * 1.2 && left > k.lap * 2 && c.dr.some((_, i) => i !== c.d && canDrive(X, c, i, t) > k.lap * 2.5)) { why = 'por el límite de manejo'; c.box = { ...(c.box ?? {}), driver: null }; c.dl = 99; }
        else if (!c.man && F && F.open && !F.end && c.plan.sc && !reach && c.fuel < 0.72 && c.wv == null) why = 'con el Safety Car';
        else if (!c.man && c.plan.rain && !F && left > k.lap * 4 && c.sl > 1 && ((c.ty !== 'L' && wantWet(false)) || (c.ty === 'L' && !wantWet(true)))) why = c.ty === 'L' ? 'para poner gomas de seco' : 'para poner gomas de lluvia';
        else if (!c.man && c.wear > 1.12 && left > k.lap * 5) why = 'por las gomas gastadas';
        if (why != null && F && !F.open && !dry && !c.flat && !c.limp) { say(id, 'Boxes cerrados: espera a que se abran.'); why = null; }
        if (why != null) { c.p = L; enter(id, why); }
        else if (c.brk > 0.85 && !c.wb) { c.wb = 1; say(id, `Frenos al ${Math.round(c.brk * 100)} %: hay que cambiarlos pronto.`); }
        if (c.brk < 0.2) c.wb = 0;
      }
    }
    // Pasadas entre los de adelante de cada categoría (cada 5 s, en pista)
    if (t % 5 < DT && !F) {
      const l = rank(), pos = {}, seen = {};
      for (const id of l) { const k = X.cars[id].cls; seen[k] = (seen[k] ?? 0) + 1; pos[id] = seen[k]; }
      for (const id of l) { const n = pos[id], o = st.ord[id]; if (o && n < o && n <= 3 && st.cars[id].s === 'run' && t > 60 && !st.over) { const v = l.find((x) => X.cars[x].cls === X.cars[id].cls && pos[x] === n + 1); if (v && st.cars[v].s === 'run' && st.ord[v] <= n && st.cars[id].p - st.cars[v].p < 0.02) ev('pass', `⚔️ ${nm(id)} (${drv(id)}) pasa a ${nm(v)} y es ${n === 1 ? 'líder' : `${n}.º`} en ${X.cars[id].k.name}.`, [id, v], n === 1 ? 2 : 1); } }
      st.ord = pos;
    }
    if (st.over && (t > st.over + X.cls.GT4.lap * 1.7 || ids.every((i) => ['fin', 'out'].includes(st.cars[i].s)))) { st.done = true; const res = results(st, cfg), top = []; for (const r of res) if (r.st === 'fin' && r.pc === 1) top.push(`${X.cls[r.cls].name}: ${nm(r.id)}`); if (top.length > 1) ev('results', `🏆 Ganadores: ${top.join(' · ')}.`, [], 3); }
  }

  function hurt(id, what, pit) {
    const c = st.cars[id], big = R.hit(pit), k = X.cars[id].k, old = c.fix?.must;
    c.lost = R.in(6, 20); c.fix = { n: big ? 'la suspensión golpeada' : R.pick(['la trompa', 'el paragolpes trasero', 'el difusor', 'el alerón']), s: big ? R.in(420, 2100) : R.in(12, 95), loss: big ? 0.03 : R.in(0.002, 0.012), must: big || !!old };
    if (big) { c.limp = true; c.box = { ...(c.box ?? {}) }; }
    ev('damage', `💥 ${nm(id)} (${drv(id)}) ${what}${big ? ' y va a boxes con la suspensión rota' : ' y sigue con daños'}.`, [id], 2);
    say(id, `Daño en ${c.fix.n}: ${dur(c.fix.s)} de arreglo, ${(c.fix.loss * k.lap).toFixed(1).replace('.', ',')} s por vuelta.`);
    if (big && R.hit(0.35)) neutral(c.p, false, 'para limpiar la pista');
  }
  function touch(id, a, same) { ev('touch', `💢 Toque entre ${nm(id)} y ${nm(a)}${same ? '' : ' al doblarlo'}.`, [id, a], 2); if (R.hit(0.6)) hurt(R.hit(0.5) ? id : a, 'queda golpeado', 0.25); }
  return out;
}

/** Clasificación final (o la del momento). El que no llega al 70 % de las vueltas del ganador de su categoría o no ve la bandera queda sin clasificar. */
export function results(st, cfg) {
  const X = context(cfg), ids = Object.keys(st.cars).map(Number);
  const l = ids.sort((a, b) => { const x = st.cars[a], y = st.cars[b], w = (c) => (st.done && c.s !== 'fin' ? 1 : 0); return w(x) - w(y) || (x.s === 'fin' && y.s === 'fin' && x.p === y.p ? x.fin - y.fin : y.p - x.p); });
  const n = {}, top = {}; let pos = 0;
  return l.map((id) => {
    const c = st.cars[id], cls = X.cars[id].cls, laps = Math.max(0, Math.floor(c.p)); top[cls] = top[cls] ?? laps;
    const stt = !st.done ? c.s : c.s === 'fin' ? (laps >= top[cls] * 0.7 ? 'fin' : 'nc') : c.s === 'out' ? 'out' : 'nc';
    const ok = !st.done || stt === 'fin'; if (ok) { pos++; n[cls] = (n[cls] ?? 0) + 1; }
    return { id, cls, pos: ok ? pos : null, pc: ok ? n[cls] : null, laps, st: stt, why: c.why ?? null, best: c.best, pits: c.pits, gar: Math.round(c.gar), pitT: Math.round(c.pitT), fin: c.fin ? r3(c.fin) : null, dr: c.dr.map((d) => Math.round(d.t)) };
  });
}

/** Lo que ve todo el mundo: sin nafta, desgaste ni plan. */
export function snapshot(st, cfg) {
  const X = context(cfg), F = st.flag, res = results(st, cfg);
  return { h: st.t, v: st.seq, done: st.done, over: st.over ?? null, flag: F ? { p: r3(F.p % 1), open: F.open, end: F.end } : null, zones: st.zones.map((z) => z.z), nt: r3(night(X, st.t)), hour: r3(localHour(X, st.t)), air: Math.round(airTemp(X, st.t)), track: Math.round(st.trackT ?? 20), wet: st.wet.map((w) => Math.round(w * 100) / 100), rain: st.wet.map((_, z) => Math.round(rainAt(st, X, z, st.t) * 10) / 10), fc: forecast(st, cfg), best: st.best,
    cars: res.map((r) => { const c = st.cars[r.id]; return { id: r.id, p: Math.round(c.p * 1e5) / 1e5, s: r.st === 'nc' ? 'nc' : c.s, d: c.d, ty: c.ty, sl: c.sl, n: c.pits, l: c.last, b: c.best, ...(c.limp ? { lm: 1 } : {}), ...(c.why ? { w: c.why } : {}), ...(c.fin ? { f: r3(c.fin) } : {}), ...(c.s === 'pit' || c.s === 'gar' ? { pa: c.pitA } : {}) }; }) };
}

/** El muro: sólo para quien maneja ese auto. */
export function wall(st, cfg, id) {
  const X = context(cfg), c = st.cars[id], e = X.cars[id]; if (!c) return null;
  const k = e.k;
  return { id, t: st.t, s: c.s, fuel: Math.round(c.fuel * 100), fuelLaps: Math.max(0, Math.floor(c.fuel * k.tank)), wear: Math.round(c.wear * 100), heat: Math.round(c.heat * 100), brk: Math.round(c.brk * 100), ty: c.ty, d: c.d, dl: c.dl, mode: c.mode, man: c.man, plan: c.plan, box: c.box, pen: c.pen,
    fix: c.fix ? { n: c.fix.n, s: Math.round(c.fix.s), loss: Math.round(c.fix.loss * k.lap * 10) / 10, must: c.fix.must } : null, back: c.s === 'pit' || c.s === 'gar' ? Math.round(c.pitB) : null, slicks: k.slicks, log: c.log,
    dr: c.dr.map((d, i) => ({ t: Math.round(d.t + (c.d === i && c.s === 'run' ? st.t - c.from : 0)), left: Math.round(clamp(canDrive(X, c, i, st.t), 0, 1e6)) })), hist: c.hist };
}
