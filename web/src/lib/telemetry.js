import { cleanLoop, hasKinks, sampleD } from './glide';
// Sectores, microsectores y telemetría de cada piloto.
//
// El motor guarda el tiempo de cada vuelta, no los parciales. Acá los parciales se reconstruyen de forma
// determinista (siempre dan lo mismo para la misma vuelta) y SIEMPRE suman exactamente el tiempo de la vuelta:
//   · la pista se parte en 24 microsectores de igual distancia; los 3 sectores son 8 microsectores cada uno
//   · cada microsector pesa según lo lenta que es esa parte del trazado (curvas) y varía un poco por piloto y vuelta
// La telemetría (velocidad, marcha, RPM, acelerador y freno) sale de una simulación física sobre el trazado:
// radio de cada curva, agarre, frenada, potencia y arrastre de un F1, ajustada al tiempo de vuelta del circuito.

export const MICRO = 24;
const SAMPLES = 240;

export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
/** Número parejo entre -1 y 1 a partir de un texto. */
export const noise = (str) => (hash(str) % 20001) / 10000 - 1;

const geoCache = new Map();

/** Puntos del trazado (en coordenadas del SVG) a distancias iguales. */
export function samplePath(d, n = SAMPLES) {
  const fast = sampleD(d, 2 * n);
  if (fast) {
    const pts = fast.pts.filter((_, i) => i % 2 === 0);
    return hasKinks(pts, fast.len) ? cleanLoop(fast.pts, n) : { pts, len: fast.len };
  }
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  el.setAttribute('d', d);
  const len = el.getTotalLength();
  const pts = [];
  for (let i = 0; i < n; i++) { const p = el.getPointAtLength((i / n) * len); pts.push({ x: p.x, y: p.y }); }
  if (hasKinks(pts, len)) { // el dibujo retrocede en algunos puntos: se limpia (los circuitos con modelo 3D no lo necesitan)
    const fine = [];
    for (let i = 0; i < n; i++) { const p = el.getPointAtLength(((i + 0.5) / n) * len); fine.push(pts[i], { x: p.x, y: p.y }); }
    return cleanLoop(fine, n);
  }
  return { pts, len };
}

// ───────────── Física de la vuelta
// Valores de un F1 actual: velocidad máxima, agarre lateral (mecánico + aerodinámico, crece con la velocidad),
// frenada (hasta ~5,5 g a fondo), potencia (~750 kW para ~800 kg) y arrastre.
export const G = 9.81, VMAX = 94.5, VMIN = 14;
const LAT0 = 1.8, LATAERO = 0.00067;           // g lateral = LAT0 + LATAERO·v²
const BRK0 = 1.3, BRKAERO = 0.00053;           // g de frenada = BRK0 + BRKAERO·v²
const PW = 937, TRAC = 11, DRAG = 0.00111;     // aceleración = min(TRAC, PW/v) − DRAG·v²
export const accOf = (v) => Math.min(TRAC, PW / Math.max(v, 5)) - DRAG * v * v;
export const decOf = (v, g = 1) => G * (BRK0 + BRKAERO * v * v) * g + DRAG * v * v;
/** Velocidad máxima en una curva de radio r (m): v² = r·g·m·(LAT0 + LATAERO·v²), con m = agarre relativo. */
const cornerV = (r, m = 1) => { const den = 1 - r * G * LATAERO * m; return den <= 0 ? VMAX : Math.min(VMAX, Math.sqrt((r * G * LAT0 * m) / den)); };

/** Velocidades a lo largo de la vuelta para un agarre dado (curvas, frenadas y aceleraciones). */
export function solveLap(kap, ds, grip) {
  const N = kap.length;
  const v = kap.map((k) => Math.max(VMIN, k > 1e-5 ? cornerV(1 / k, grip) : VMAX));
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 2 * N - 1; i >= 0; i--) { const j = i % N, n2 = (j + 1) % N; v[j] = Math.min(v[j], Math.sqrt(v[n2] * v[n2] + 2 * decOf(v[n2], grip) * ds)); }
    for (let i = 0; i < 2 * N; i++) { const j = i % N, n2 = (j + 1) % N; v[n2] = Math.min(v[n2], Math.sqrt(Math.max(0, v[j] * v[j] + 2 * accOf(v[j]) * ds))); }
  }
  return v;
}
export const lapTime = (v, ds) => v.reduce((t, x) => t + ds / x, 0);

/**
 * Perfil de la vuelta calculado con física sobre el trazado real (el mismo SVG del mapa):
 * radio de cada curva → velocidad máxima en curva → frenadas hacia atrás y aceleraciones hacia adelante.
 * Así el auto frena justo antes de cada curva (más lejos cuanto más rápido llega), va a fondo en las rectas
 * y la velocidad cuadra con el tiempo de vuelta del circuito.
 * opts: { lengthKm, baseLapMs } del circuito.
 */
export function trackProfile(track, opts = {}) {
  const key = `${track.d}|${opts.lengthKm ?? ''}|${opts.baseLapMs ?? ''}`;
  if (geoCache.has(key)) return geoCache.get(key);
  const N = 720;
  const { pts, len } = samplePath(track.d, N);
  const lapS = Number(opts.baseLapMs) > 0 ? Number(opts.baseLapMs) / 1000 : 85;
  const L = Number(opts.lengthKm) > 0 ? Number(opts.lengthKm) * 1000 : lapS * 58; // si no hay longitud: ~210 km/h de promedio
  const sc = L / len, ds = L / N;
  // Radio por puntos (círculo que pasa por tres puntos separados ~15 m), suavizado en ~40 m
  const k = Math.max(1, Math.round(15 / ds));
  const curv = new Array(N);
  for (let i = 0; i < N; i++) {
    const a = pts[(i - k + N) % N], b = pts[i], c = pts[(i + k) % N];
    const ab = Math.hypot(b.x - a.x, b.y - a.y) * sc, bc = Math.hypot(c.x - b.x, c.y - b.y) * sc, ca = Math.hypot(a.x - c.x, a.y - c.y) * sc;
    const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * sc * sc;
    curv[i] = ab * bc * ca > 0 ? (2 * area2) / (ab * bc * ca) : 0;
  }
  const w = Math.max(1, Math.round(20 / ds));
  const kap = curv.map((_, i) => { let x = 0; for (let j = -w; j <= w; j++) x += curv[(i + j + N) % N]; return x / (2 * w + 1); });
  // Agarre relativo que hace que la vuelta dure lo que dura en el juego (el trazado y la velocidad máxima no cambian)
  let lo = 0.5, hi = 3, grip = 1;
  if (Number(opts.baseLapMs) > 0 && Number(opts.lengthKm) > 0) {
    for (let it = 0; it < 18; it++) { grip = (lo + hi) / 2; if (lapTime(solveLap(kap, ds, grip), ds) > lapS) lo = grip; else hi = grip; }
  }
  const v = solveLap(kap, ds, grip);
  // Pedales: frena donde la física obliga a bajar, acelerador a fondo donde sube, parcial en el vértice
  const thr = new Array(N), brk = new Array(N);
  for (let i = 0; i < N; i++) {
    const a = v[i], b = v[(i + 1) % N];
    const dv2 = (b * b - a * a) / (2 * ds);
    if (dv2 < -0.8) { brk[i] = Math.min(100, Math.round((-dv2 / decOf(a, grip)) * 100)); thr[i] = 0; }
    else if (dv2 > 0.3 || a >= VMAX - 0.5) { brk[i] = 0; thr[i] = 100; }
    else { brk[i] = 0; thr[i] = Math.round(Math.min(100, 35 + 60 * (a / VMAX))); }
  }
  // Si con el agarre al límite igual no cuadra (trazado raro o longitud mal cargada), un ajuste chico y parejo
  const q = Math.max(0.93, Math.min(1.07, lapTime(v, ds) / lapS));
  const vs = v.map((x) => x * q);
  const inv = vs.map((x) => 1 / x);
  const tot = inv.reduce((x, y) => x + y, 0);
  const share = new Array(MICRO).fill(0);
  inv.forEach((x, i) => { share[Math.min(MICRO - 1, Math.floor((i / N) * MICRO))] += x / tot; });
  const out = { pts, len, v: vs, thr, brk, share, lengthM: L };
  geoCache.set(key, out);
  return out;
}

/** 24 tiempos parciales (ms) de una vuelta. Suman exactamente lap_ms. */
export function lapMicro(row, prof, driverId) {
  const lapMs = row.lap_ms;
  if (!lapMs) return null;
  const w = prof.share.map((s, m) => s * (1 + noise(`${driverId}:${row.lap}:${m}`) * 0.014));
  // Con los parciales reales del motor (motor en vivo): cada sector suma exacto lo que dio el motor
  if (Array.isArray(row.secs) && row.secs.length === 3) {
    const per = MICRO / 3, out = [];
    for (let k = 0; k < 3; k++) {
      const part = w.slice(k * per, (k + 1) * per), sum = part.reduce((a, b) => a + b, 0);
      const ms = part.map((x) => Math.round((x / sum) * row.secs[k]));
      ms[per - 1] += row.secs[k] - ms.reduce((a, b) => a + b, 0);
      out.push(...ms);
    }
    return out;
  }
  const sum = w.reduce((a, b) => a + b, 0);
  const out = w.map((x) => Math.round((x / sum) * lapMs));
  out[MICRO - 1] += lapMs - out.reduce((a, b) => a + b, 0);
  return out;
}

export const sectorsOf = (micro) => {
  const per = MICRO / 3;
  return [0, 1, 2].map((s) => micro.slice(s * per, (s + 1) * per).reduce((a, b) => a + b, 0));
};

/**
 * Todas las vueltas de un piloto con sus parciales + los mejores de toda la sesión.
 * Devuelve { rows: [{ lap, lap_ms, secs, micro, deleted, tyre }], bestSec: [3], pbSec: [3] por piloto, bestMicro: [24] }
 */
export function sessionSectors(laps, prof) {
  const bestSec = [Infinity, Infinity, Infinity];
  const bestMicro = new Array(MICRO).fill(Infinity);
  const byDriver = new Map();
  for (const r of laps.values()) {
    const micro = lapMicro(r, prof, r.driver_id);
    if (!micro || r.deleted) { if (!byDriver.has(r.driver_id)) byDriver.set(r.driver_id, []); byDriver.get(r.driver_id).push({ ...r, micro: null, secs: null }); continue; }
    const secs = sectorsOf(micro);
    secs.forEach((s, i) => { if (s < bestSec[i]) bestSec[i] = s; });
    micro.forEach((s, i) => { if (s < bestMicro[i]) bestMicro[i] = s; });
    if (!byDriver.has(r.driver_id)) byDriver.set(r.driver_id, []);
    byDriver.get(r.driver_id).push({ ...r, micro, secs });
  }
  for (const rows of byDriver.values()) rows.sort((a, b) => a.total_ms - b.total_ms);
  return { byDriver, bestSec, bestMicro };
}

/** Color de un parcial: violeta (el mejor de la sesión), verde (mejor del piloto) o amarillo. */
export function sectorClass(value, sessionBest, personalBest) {
  if (value == null) return '';
  if (value <= sessionBest) return 'purple';
  if (value <= personalBest) return 'green';
  return 'yellow';
}

// ───────────── Telemetría
const GEARS = [0, 85, 120, 155, 190, 228, 265, 300]; // km/h desde los que entra cada marcha (8 marchas)

/** Datos del auto en un punto de la vuelta (progress 0–1), sacados del perfil físico del trazado. */
export function telemetryAt(prof, driverId, progress, ratingBoost = 0) {
  const n = prof.v.length;
  const p = ((progress % 1) + 1) % 1;
  const i = Math.floor(p * n) % n, f = p * n - Math.floor(p * n);
  const v = prof.v[i] * (1 - f) + prof.v[(i + 1) % n] * f; // m/s
  const k = 0.99 + (hash('v' + driverId) % 200) / 10000 + ratingBoost;
  const speed = Math.round(v * 3.6 * k);
  const brake = prof.brk?.[i] ?? 0;
  const throttle = prof.thr?.[i] ?? 100;
  let gear = 1;
  for (let g = 0; g < GEARS.length; g++) if (speed >= GEARS[g]) gear = g + 1;
  gear = Math.min(8, gear);
  const lo = GEARS[gear - 1], hi = GEARS[gear] ?? 345;
  const rpm = Math.round(Math.min(12500, 8200 + ((speed - lo) / Math.max(1, hi - lo)) * 4100));
  return { speed, gear, rpm, throttle, brake, drs: speed > 285 && throttle === 100 };
}

/**
 * De fracción de vuelta EN TIEMPO (lo que da la transmisión: lineal dentro de cada sector) a fracción de DISTANCIA
 * (donde está el auto en el trazado): dentro de cada tercio, el auto pasa más tiempo en las curvas que en las rectas.
 * Sin esto la frenada y el acelerador se ven corridos respecto de las curvas.
 */
export function timeToDist(prof, frac) {
  if (!prof?.v?.length) return frac;
  if (!prof._thirds) {
    const n = prof.v.length;
    // Igual que el mapa 3D (drive3d.js): cada sector del motor (33/35/32 % de la vuelta) va de donde la física
    // acumula ese mismo % del tiempo, así acelerador/freno no saltan en el cambio de sector.
    const all = [0]; for (let i = 0; i < n; i++) all.push(all[i] + 1 / prof.v[i]);
    const cut = (q) => { let i = 0; while (i < n && all[i + 1] / all[n] < q) i++; return Math.max(1, Math.min(n - 1, i)); };
    const b1 = cut(0.33), b2 = Math.max(b1 + 1, cut(0.68)), bounds = [0, b1, b2, n];
    prof._thirds = [0, 1, 2].map((k) => {
      const a = bounds[k], b = bounds[k + 1], c = [0];
      for (let i = a; i < b; i++) c.push(c[c.length - 1] + 1 / prof.v[i % n]);
      const tot = c[c.length - 1];
      return { a, b, c: c.map((x) => x / tot), n };
    });
  }
  const whole = Math.floor(frac), f = frac - whole, k = Math.min(2, Math.floor(f * 3)), seg = prof._thirds[k], u = f * 3 - k;
  let lo = 0, hi = seg.c.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (seg.c[m] <= u) lo = m; else hi = m; }
  const g = seg.c[hi] > seg.c[lo] ? (u - seg.c[lo]) / (seg.c[hi] - seg.c[lo]) : 0;
  return whole + (seg.a + lo + g) / seg.n;
}

/** Curva de velocidad de una vuelta (para el gráfico). */
export function speedTrace(prof, driverId, n = 120) {
  return Array.from({ length: n }, (_, i) => telemetryAt(prof, driverId, i / n));
}
