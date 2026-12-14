import * as THREE from 'three';
import { solveLap, lapTime, decOf, VMAX } from './telemetry';

/**
 * Manejo en el mapa 3D.
 *  · Trazada: la línea de menor curvatura dentro del ancho de la pista (abre antes de la curva, toca el vértice y sale abierto).
 *  · Velocidad física sobre esa trazada (curvas, frenadas, aceleraciones), con el mismo modelo que la telemetría.
 *  · Reparto del tiempo: el motor de la simulación dice cuánto tarda cada sector; dentro del sector, el auto va más lento
 *    en las curvas y más rápido en las rectas según esa velocidad. Los tiempos de vuelta y de sector no cambian.
 * P: puntos del eje de la pista (THREE.Vector3, cerrados, a igual distancia), Lm: largo en metros.
 */
export function buildDrive(P, Lm, halfRoad, baseLapMs) {
  const N = P.length, ds = Lm / N;
  const T = P.map((_, i) => P[(i + 1) % N].clone().sub(P[(i - 1 + N) % N]).setY(0).normalize());
  const nx = T.map((t) => -t.z), nz = T.map((t) => t.x);
  const limAt = (i) => (Array.isArray(halfRoad) ? halfRoad[i] : halfRoad) - 1.4;
  const o = new Float64Array(N);
  // Suavizado por escalas: primero curvas largas (abre mucho antes de la curva), después el detalle
  for (const h of [24, 12, 6, 3, 2, 1]) {
    for (let it = 0; it < 120; it++) {
      for (let i = 0; i < N; i++) {
        const a = (i - h + N) % N, b = (i + h) % N;
        const mx = (P[a].x + nx[a] * o[a] + P[b].x + nx[b] * o[b]) / 2, mz = (P[a].z + nz[a] * o[a] + P[b].z + nz[b] * o[b]) / 2;
        const want = (mx - P[i].x) * nx[i] + (mz - P[i].z) * nz[i];
        const lim = limAt(i);
        o[i] = Math.max(-lim, Math.min(lim, o[i] + 0.6 * (want - o[i])));
      }
    }
  }
  // Suavizado final (dos pasadas) para que el volante no dé tirones; se re-acota al asfalto
  let off = Array.from(o);
  for (let pass = 0; pass < 2; pass++) {
    const src = off;
    off = src.map((_, i) => { let x = 0; for (let j = -4; j <= 4; j++) x += src[(i + j + N) % N]; const lim = limAt(i); return Math.max(-lim, Math.min(lim, x / 9)); });
  }
  // Curvatura de la trazada
  const Q = P.map((p, i) => new THREE.Vector3(p.x + nx[i] * off[i], p.y, p.z + nz[i] * off[i]));
  const k = Math.max(1, Math.round(12 / ds));
  const curv = Q.map((_, i) => {
    const a = Q[(i - k + N) % N], b = Q[i], c = Q[(i + k) % N];
    const ab = a.distanceTo(b), bc = b.distanceTo(c), ca = c.distanceTo(a);
    const area2 = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
    return ab * bc * ca > 0 ? (2 * area2) / (ab * bc * ca) : 0;
  });
  const w = Math.max(1, Math.round(15 / ds));
  const kap = curv.map((_, i) => { let x = 0; for (let j = -w; j <= w; j++) x += curv[(i + j + N) % N]; return x / (2 * w + 1); });
  let grip = 1.6;
  const lapS = Number(baseLapMs) > 0 ? Number(baseLapMs) / 1000 : 0;
  if (lapS) { let lo = 0.5, hi = 3; for (let it = 0; it < 18; it++) { grip = (lo + hi) / 2; if (lapTime(solveLap(kap, ds, grip), ds) > lapS) lo = grip; else hi = grip; } }
  const v = solveLap(kap, ds, grip);
  // Pedales: frenada (rojo), acelerador a fondo (verde), parcial (amarillo)
  const phase = new Int8Array(N); // -1 freno, 0 parcial, 1 a fondo
  for (let i = 0; i < N; i++) {
    const a = v[i], b = v[(i + 1) % N], dv2 = (b * b - a * a) / (2 * ds);
    phase[i] = dv2 < -0.8 && (-dv2 / decOf(a, grip)) > 0.25 ? -1 : (dv2 > 0.3 || a >= VMAX - 0.5) ? 1 : 0;
  }
  // Tiempo acumulado (normalizado) por tercio y por vuelta, para pasar de "fracción de tiempo" a distancia
  const cum = (from, to) => { const c = [0]; for (let i = from; i < to; i++) c.push(c[c.length - 1] + 1 / v[i % N]); const tot = c[c.length - 1]; return c.map((x) => x / tot); };
  const thirds = [0, 1, 2].map((s) => { const a = Math.round((s * N) / 3), b = Math.round(((s + 1) * N) / 3); return { a, b, c: cum(a, b) }; });
  const whole = { a: 0, b: N, c: cum(0, N) };
  const inv = (seg, u) => {
    const c = seg.c; u = Math.max(0, Math.min(1, u));
    let lo = 0, hi = c.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= u) lo = m; else hi = m; }
    const f = c[hi] > c[lo] ? (u - c[lo]) / (c[hi] - c[lo]) : 0;
    return (seg.a + lo + f) / N;
  };
  /** Fracción de la vuelta (lineal en el tiempo) → fracción de distancia real. mode: 'sector' (lineal por tercio) o 'lap'. */
  const warp = (frac, mode = 'sector') => {
    const n = Math.floor(frac), f = frac - n;
    if (mode === 'lap') return n + inv(whole, f);
    const s = Math.min(2, Math.floor(f * 3));
    return n + inv(thirds[s], f * 3 - s);
  };
  const speedAt = (f) => { const x = ((((f % 1) + 1) % 1) * N), i = Math.floor(x) % N; return v[i] + (v[(i + 1) % N] - v[i]) * (x - Math.floor(x)); };
  return { off, Q, v, phase, warp, speedAt, nx, nz, grip };
}

/** Marchas y vueltas de motor a partir de la velocidad (km/h). */
const GEARS = [0, 85, 120, 155, 190, 228, 265, 300];
export const GEAR_LO = GEARS;
export function gearRpm(kmh) {
  let gear = 1;
  for (let g = 0; g < GEARS.length; g++) if (kmh >= GEARS[g]) gear = g + 1;
  gear = Math.min(8, gear);
  const lo = GEARS[gear - 1], hi = GEARS[gear] ?? 345;
  return { gear, rpm: Math.min(12500, 8200 + ((kmh - lo) / Math.max(1, hi - lo)) * 4100) };
}
