// Sectores, microsectores y telemetría de cada piloto.
//
// El motor guarda el tiempo de cada vuelta, no los parciales. Acá los parciales se reconstruyen de forma
// determinista (siempre dan lo mismo para la misma vuelta) y SIEMPRE suman exactamente el tiempo de la vuelta:
//   · la pista se parte en 24 microsectores de igual distancia; los 3 sectores son 8 microsectores cada uno
//   · cada microsector pesa según lo lenta que es esa parte del trazado (curvas) y varía un poco por piloto y vuelta
// La telemetría (velocidad, marcha, RPM, acelerador y freno) sale del mismo perfil de curvatura del trazado.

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
  const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  el.setAttribute('d', d);
  const len = el.getTotalLength();
  const pts = [];
  for (let i = 0; i < n; i++) { const p = el.getPointAtLength((i / n) * len); pts.push({ x: p.x, y: p.y }); }
  return { pts, len };
}

/**
 * Perfil del trazado: velocidad relativa (0.28–1) en cada punto y qué parte de la vuelta (en tiempo) cae en cada microsector.
 */
export function trackProfile(track) {
  const key = track.d;
  if (geoCache.has(key)) return geoCache.get(key);
  const { pts, len } = samplePath(track.d);
  const n = pts.length;
  const turn = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 3 + n) % n], b = pts[i], c = pts[(i + 3) % n];
    const a1 = Math.atan2(b.y - a.y, b.x - a.x), a2 = Math.atan2(c.y - b.y, c.x - b.x);
    let da = a2 - a1; while (da > Math.PI) da -= 2 * Math.PI; while (da < -Math.PI) da += 2 * Math.PI;
    turn[i] = Math.abs(da);
  }
  // Suavizado y velocidad en curva
  const sm = turn.map((_, i) => { let s = 0; for (let k = -4; k <= 4; k++) s += turn[(i + k + n) % n]; return s / 9; });
  const maxT = Math.max(...sm, 0.001);
  let v = sm.map((t) => Math.max(0.28, 1 - 1.15 * Math.pow(t / maxT, 0.7)));
  // Frenado y aceleración: la velocidad no cambia de golpe
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n * 2 - 1; i >= 0; i--) { const j = i % n, k = (j + 1) % n; v[j] = Math.min(v[j], v[k] + 0.012); }
    for (let i = 0; i < n * 2; i++) { const j = i % n, k = (j + 1) % n; v[k] = Math.min(v[k], v[j] + 0.007); }
  }
  // Tiempo que se tarda en cada punto = 1 / velocidad
  const inv = v.map((x) => 1 / x);
  const tot = inv.reduce((a, b) => a + b, 0);
  const share = new Array(MICRO).fill(0);
  inv.forEach((x, i) => { share[Math.min(MICRO - 1, Math.floor((i / n) * MICRO))] += x / tot; });
  const out = { pts, len, v, share };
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
const GEARS = [0, 70, 105, 145, 185, 225, 265, 300];

/** Datos del auto en un punto de la vuelta (progress 0–1). */
export function telemetryAt(prof, driverId, progress, ratingBoost = 0) {
  const n = prof.v.length;
  const p = ((progress % 1) + 1) % 1;
  const i = Math.floor(p * n), f = p * n - i;
  const v = prof.v[i] * (1 - f) + prof.v[(i + 1) % n] * f;
  const vNext = prof.v[(i + 6) % n];
  const k = 0.985 + (hash('v' + driverId) % 300) / 10000 + ratingBoost;
  const speed = Math.round((72 + 258 * Math.pow(v, 1.15)) * k);
  const dv = vNext - v;
  const brake = dv < -0.05 ? Math.min(100, Math.round(-dv * 700)) : 0;
  const throttle = brake ? 0 : dv > 0.02 ? 100 : Math.round(Math.min(100, 45 + v * 60));
  let gear = 1;
  for (let g = 0; g < GEARS.length; g++) if (speed >= GEARS[g]) gear = g + 1;
  gear = Math.min(8, gear);
  const lo = GEARS[gear - 1], hi = GEARS[gear] ?? 340;
  const rpm = Math.round(7200 + ((speed - lo) / Math.max(1, hi - lo)) * 4800);
  return { speed, gear, rpm, throttle, brake, drs: speed > 290 && !brake };
}

/** Curva de velocidad de una vuelta (para el gráfico). */
export function speedTrace(prof, driverId, n = 120) {
  return Array.from({ length: n }, (_, i) => telemetryAt(prof, driverId, i / n));
}
