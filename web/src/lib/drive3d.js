import * as THREE from 'three';
import { solveLap, lapTime, decOf, VMAX } from './telemetry';

/** Reparto de la vuelta en sectores del motor (igual que SECTOR_SPLIT en src/sim/live.js). */
export const SECTOR_SPLIT = [0.33, 0.35, 0.32];

/**
 * Manejo en el mapa 3D.
 *  · Trazada: la línea de menor curvatura dentro del ancho de la pista (abre antes de la curva, toca el vértice y sale abierto).
 *  · Velocidad física sobre esa trazada (curvas, frenadas, aceleraciones), con el mismo modelo que la telemetría.
 *  · Reparto del tiempo: el motor de la simulación dice cuánto tarda cada sector; dentro del sector, el auto va más lento
 *    en las curvas y más rápido en las rectas según esa velocidad. Los tiempos de vuelta y de sector no cambian.
 * P: puntos del eje de la pista (THREE.Vector3, cerrados, a igual distancia), Lm: largo en metros.
 */
export function buildDrive(P, Lm, halfRoad, baseLapMs, opts = {}) {
  const N = P.length, ds = Lm / N;
  const T = P.map((_, i) => P[(i + 1) % N].clone().sub(P[(i - 1 + N) % N]).setY(0).normalize());
  const nx = T.map((t) => -t.z), nz = T.map((t) => t.x);
  // Trazada de mínima curvatura: descenso de gradiente proyectado sobre la energía de curvatura (segunda diferencia de
  // la posición), en varias escalas, dentro del asfalto con 1 m de margen (medio auto). Abre antes de la curva, toca el
  // vértice y sale abierto; en Montreal es ~3 s por vuelta más rápida que la versión anterior (que casi seguía el eje).
  // opts.margin: metros entre la trazada y el borde (ajustable desde el Laboratorio 3D); opts.bias: corrimiento a mano
  // de la trazada por punto (tramos ajustados por un admin), se suma después de calcularla y se re-acota al asfalto.
  const margin = Number.isFinite(opts.margin) ? Math.max(0, opts.margin) : 2.0; // 2 m del borde: trazada menos abierta
  const limAt = (i) => Math.max(0, (Array.isArray(halfRoad) ? halfRoad[i] : halfRoad) - margin);
  const o = new Float64Array(N);
  const ax = new Float64Array(N), az = new Float64Array(N);
  for (const h of [16, 8, 4, 2, 1]) {
    for (let it = 0; it < 400; it++) {
      for (let i = 0; i < N; i++) {
        const a0 = (i - h + N) % N, b0 = (i + h) % N;
        ax[i] = (P[a0].x + nx[a0] * o[a0]) - 2 * (P[i].x + nx[i] * o[i]) + (P[b0].x + nx[b0] * o[b0]);
        az[i] = (P[a0].z + nz[a0] * o[a0]) - 2 * (P[i].z + nz[i] * o[i]) + (P[b0].z + nz[b0] * o[b0]);
      }
      for (let i = 0; i < N; i++) {
        const a0 = (i - h + N) % N, b0 = (i + h) % N;
        const g = (ax[a0] - 2 * ax[i] + ax[b0]) * nx[i] + (az[a0] - 2 * az[i] + az[b0]) * nz[i];
        const lim = limAt(i);
        o[i] = Math.max(-lim, Math.min(lim, o[i] - 0.12 * g));
      }
    }
  }
  // Suavizado final (para que el volante no dé tirones); se re-acota al asfalto
  let off = Array.from(o);
  for (let pass = 0; pass < 2; pass++) {
    const src = off;
    off = src.map((_, i) => { let x = 0; for (let j = -2; j <= 2; j++) x += src[(i + j + N) % N]; const lim = limAt(i); return Math.max(-lim, Math.min(lim, x / 5)); });
  }
  if (opts.bias) off = off.map((x, i) => { const lim = limAt(i); return Math.max(-lim, Math.min(lim, x + (opts.bias[i] || 0))); });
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
  let v = solveLap(kap, ds, grip);
  // Velocidad real medida (opts.speedProfile, km/h a lo largo de la vuelta, p. ej. Sepang con la onboard de Verstappen):
  // reemplaza a la física estimada. Se escala para que la vuelta dure lo mismo que la base del circuito.
  if (Array.isArray(opts.speedProfile) && opts.speedProfile.length > 20) {
    const sp = opts.speedProfile, M = sp.length;
    const real = v.map((_, i) => { const x = (i / N) * M, a = Math.floor(x) % M, b = (a + 1) % M, f = x - Math.floor(x); return Math.max(5, (sp[a] * (1 - f) + sp[b] * f) / 3.6); });
    if (lapS) { const tReal = real.reduce((acc, x) => acc + ds / x, 0), k = tReal / lapS; v = real.map((x) => x * k); } else v = real;
  }
  // Pedales: frenada (rojo), acelerador a fondo (verde), parcial (amarillo)
  const phase = new Int8Array(N); // -1 freno, 0 parcial, 1 a fondo
  for (let i = 0; i < N; i++) {
    const a = v[i], b = v[(i + 1) % N], dv2 = (b * b - a * a) / (2 * ds);
    phase[i] = dv2 < -0.8 && (-dv2 / decOf(a, grip)) > 0.25 ? -1 : (dv2 > 0.3 || a >= VMAX - 0.5) ? 1 : 0;
  }
  // Tiempo acumulado (normalizado) por tercio y por vuelta, para pasar de "fracción de tiempo" a distancia
  // Qué tan marcadas se ven las frenadas: 0 = física pura, más alto = ritmo más parejo (opts.soften, 0–0,6)
  const soften = Math.max(0, Math.min(0.6, Number(opts.soften ?? 0.3)));
  const vMean = v.reduce((a, x) => a + x, 0) / N;
  const vw = v.map((x) => x * (1 - soften) + vMean * soften);
  const cum = (from, to) => { const c = [0]; for (let i = from; i < to; i++) c.push(c[c.length - 1] + 1 / vw[i % N]); const tot = c[c.length - 1]; return c.map((x) => x / tot); };
  const whole = { a: 0, b: N, c: cum(0, N) };
  // Cada sector del motor dura SECTOR_SPLIT de la vuelta. Si el sector k se dibujara sobre el tercio k de la distancia,
  // donde la física del circuito no reparte igual (Sepang: 35,7 / 33,5 / 30,9 %) el auto cambiaría de golpe de ritmo
  // al cruzar la línea (hasta 12 %). En cambio, el sector k va de donde la física acumula ese mismo % del tiempo:
  // la velocidad queda continua en toda la vuelta.
  const cut = (q) => { const c = whole.c; let i = 0; while (i < N && c[i + 1] < q) i++; return Math.max(1, Math.min(N - 1, i)); };
  const sp = opts.split ?? SECTOR_SPLIT, b1 = cut(sp[0]), b2 = Math.max(b1 + 1, cut(sp[0] + sp[1]));
  const thirds = [[0, b1], [b1, b2], [b2, N]].map(([a, b]) => ({ a, b, c: cum(a, b) }));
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
