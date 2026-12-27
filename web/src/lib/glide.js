// Movimiento exacto y fluido para el mapa 3D (sin dependencias, se prueba con Node).
//
// La transmisión va unos segundos atrás del motor, así que la página ya conoce el camino de cada auto (puntos
// [avance, ms] cada ~4,5 s). En vez de adivinar entre dibujos de React, el mapa lee ese camino en cada cuadro:
//  1. smoothTrail(): curva monótona (Fritsch-Carlson) por esos puntos: la velocidad no cambia de golpe y pasa justo por cada uno.
//  2. makeClock()/tick(): el reloj de la transmisión, sin el temblor de Date.now() ni saltos cuando cambia el atraso.
//  3. glide(): si llega un dato que corrige el camino, la diferencia se absorbe de a poco en vez de saltar.

const slope = (a, b) => (b[0] - a[0]) / Math.max(1, b[1] - a[1]);
// Pendiente en un punto interior: media armónica con pesos (nunca se pasa de largo ni va para atrás)
function tangent(tr, i) {
  const n = tr.length;
  if (n < 2) return 0;
  if (i <= 0) return slope(tr[0], tr[1]);
  if (i >= n - 1) return slope(tr[n - 2], tr[n - 1]);
  const d0 = slope(tr[i - 1], tr[i]), d1 = slope(tr[i], tr[i + 1]);
  if (d0 <= 0 || d1 <= 0) return 0;
  const h0 = Math.max(1, tr[i][1] - tr[i - 1][1]), h1 = Math.max(1, tr[i + 1][1] - tr[i][1]);
  const w1 = 2 * h1 + h0, w2 = h1 + 2 * h0;
  return (w1 + w2) / (w1 / d0 + w2 / d1);
}

/** Avance en el instante t según el camino publicado; null si todavía no empezó. */
export function smoothTrail(tr, t) {
  if (!Array.isArray(tr) || !tr.length || t < tr[0][1]) return null;
  let i = tr.length - 1;
  while (i > 0 && tr[i][1] > t) i -= 1;
  const a = tr[i], b = tr[i + 1];
  if (!b) return a[0] + Math.max(0, Math.min(0.03, (tr.length > 1 ? slope(tr[tr.length - 2], a) : 0) * (t - a[1])));
  const h = b[1] - a[1];
  if (h <= 0) return b[0];
  const u = (t - a[1]) / h, u2 = u * u, u3 = u2 * u;
  return a[0] * (2 * u3 - 3 * u2 + 1) + tangent(tr, i) * h * (u3 - 2 * u2 + u) + b[0] * (3 * u2 - 2 * u3) + tangent(tr, i + 1) * h * (u3 - u2);
}

export function makeClock() { return { t: null, e: 0, jump: false }; }
/**
 * Reloj para dibujar: avanza con el tiempo real del cuadro y persigue suave al reloj de la página (`src`, ms de sesión).
 * `rate`: velocidad (1 en vivo; 4, 16… en la repetición; 0 en pausa). Un salto grande (adelantar, volver) se sigue enseguida.
 */
export function tick(ck, src, rate, dt) {
  if (ck.t == null || Math.abs(src - ck.t) > 1200 * Math.max(1, rate) || rate === 0) { ck.t = src; ck.e = 0; ck.jump = true; return ck.t; }
  ck.jump = false;
  const step = dt * 1000 * rate, err = src - (ck.t + step);
  ck.e += (err - ck.e) * (1 - Math.exp(-dt * 1.5)); // el error se filtra: el ruido de milisegundos no llega al dibujo
  ck.t += Math.max(0, step + Math.max(-0.12 * step, Math.min(0.12 * step, ck.e * Math.min(1, dt * 0.6))));
  return ck.t;
}

export const turn = (d) => d - Math.round(d); // diferencia de avance sin contar vueltas enteras

/**
 * Lugar a dibujar: camino exacto + un resto que se va borrando. `at(t)` es el camino que se conoce ahora; si cambió
 * respecto del cuadro anterior, el auto sigue desde donde estaba y se acomoda (como mucho ±15 % de velocidad).
 */
export function glide(g, at, t, dt, lapMs, jump = false) {
  const raw = at(t);
  if (raw == null || !Number.isFinite(raw)) { g.s = null; return null; }
  if (g.s == null || jump) { g.off = 0; } else {
    const before = at(g.t);
    g.off = before == null ? 0 : turn(g.s - before);
    if (Math.abs(g.off) > 0.04) g.off = 0;
    const max = (0.15 * dt * 1000) / Math.max(1, lapMs), want = g.off * (1 - Math.exp(-dt * 1.2));
    g.off -= Math.max(-max, Math.min(max, want));
  }
  const s = raw + g.off;
  if (dt > 0 && g.s != null && !jump) { const r = turn(s - g.s) / dt; g.rate += (r - g.rate) * (1 - Math.exp(-dt * 2)); } else g.rate = 1000 / Math.max(1, lapMs);
  g.s = s; g.t = t;
  return s;
}
export function makeGlide() { return { s: null, off: 0, t: 0, rate: 0 }; }

/** Repetición de una carrera: función instante → avance (vueltas), en línea con carStates. null fuera de lo que se sabe. */
export function lapPath(rows) {
  const k = [[0, 0]];
  for (const r of rows) {
    if (r.status === 'dnf') { k.push([r.lap - 0.5, r.total_ms]); break; }
    k.push([r.lap, r.total_ms]);
    if (r.status === 'fin') break;
  }
  let i = 0;
  return (t) => {
    if (k.length < 2 || t < 0 || t > k[k.length - 1][1]) return null;
    if (t < k[i][1]) i = 0;
    while (i < k.length - 2 && t >= k[i + 1][1]) i += 1;
    const a = k[i], b = k[i + 1];
    return a[0] + (b[0] - a[0]) * Math.max(0, Math.min(1, (t - a[1]) / Math.max(1, b[1] - a[1])));
  };
}

/**
 * Trazado sin "marchas atrás": casi todos los dibujos de circuitos tienen piquitos donde la línea retrocede unos metros
 * (en Portimão, 25) y ahí cada auto pegaba un salto. pts: puntos {x, y} de la vuelta cerrada, más seguidos que los n que se
 * piden. Se redondea la línea (sigma: fracción de la vuelta) y se vuelve a repartir a distancias iguales.
 */
export function cleanLoop(pts, n, sigma = 0.0019) {
  // Dobleces: si la línea vuelve a pasar por donde ya estaba a los pocos metros, se corta lo del medio
  {
    let L = 0; for (let i = 0; i < pts.length; i++) L += Math.hypot(pts[(i + 1) % pts.length].x - pts[i].x, pts[(i + 1) % pts.length].y - pts[i].y);
    const m = L / pts.length, win = Math.round(pts.length * 0.018), near = Math.max(1.6 * m, L * 0.0005), keep = [];
    for (let i = 0; i < pts.length; i++) {
      keep.push(pts[i]);
      for (let j = Math.min(pts.length - 1, i + win); j > i + (3 * near) / m; j--) if (Math.hypot(pts[j].x - pts[i].x, pts[j].y - pts[i].y) < near) { i = j; break; }
    }
    pts = keep;
  }
  const M = pts.length;
  let q = pts;
  const w = Math.max(1, Math.round(sigma * M * 0.9));
  for (let pass = 0; pass < 4; pass++) { // cuatro promedios seguidos ≈ una campana de Gauss
    const src = q; let sx = 0, sy = 0; q = new Array(M);
    for (let j = -w; j <= w; j++) { const p = src[(j + M) % M]; sx += p.x; sy += p.y; }
    for (let i = 0; i < M; i++) {
      q[i] = { x: sx / (2 * w + 1), y: sy / (2 * w + 1) };
      const a = src[(i + w + 1) % M], b = src[(i - w + M) % M]; sx += a.x - b.x; sy += a.y - b.y;
    }
  }
  const cum = [0];
  for (let i = 0; i < M; i++) cum.push(cum[i] + Math.hypot(q[(i + 1) % M].x - q[i].x, q[(i + 1) % M].y - q[i].y));
  const len = cum[M], out = [];
  for (let i = 0, j = 0; i < n; i++) {
    const s = (i / n) * len;
    while (cum[j + 1] < s) j += 1;
    const f = (s - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]), a = q[j], b = q[(j + 1) % M];
    out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
  }
  return { pts: out, len };
}
/** ¿La línea retrocede en algún lado? (dos puntos seguidos mucho más cerca que el paso) */
export function hasKinks(pts, len) {
  const n = pts.length, m = len / n;
  return pts.some((p, i) => { const b = pts[(i + 1) % n]; return Math.hypot(b.x - p.x, b.y - p.y) < 0.7 * m; });
}

/**
 * Puntos a distancias iguales de un dibujo SVG, sin pedírselos al navegador (getPointAtLength tarda cientos de ms por circuito).
 * Sólo M, L, C y Z absolutas y de un solo trazo (así son los de los circuitos); con otra cosa devuelve null. extra: + el último punto.
 */
export function sampleD(d, n, extra = false) {
  const tk = String(d).match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [], F = [];
  let i = 0, cmd = '', x = 0, y = 0, x0 = 0, y0 = 0;
  const put = (a, b) => { F.push([a, b]); x = a; y = b; };
  while (i < tk.length) {
    if (/^[a-zA-Z]$/.test(tk[i])) { cmd = tk[i]; i += 1; if (cmd === 'Z' || cmd === 'z') { put(x0, y0); if (i < tk.length) return null; break; } }
    const k = { M: 2, L: 2, C: 6 }[cmd]; if (!k) return null;
    const a = tk.slice(i, i + k).map(Number); if (a.length < k || a.some((v) => !Number.isFinite(v))) return null;
    i += k;
    if (cmd === 'M') { if (F.length) return null; [x0, y0] = a; put(...a); cmd = 'L'; } else if (cmd === 'L') put(...a);
    else { const px = x, py = y; for (let j = 1; j <= 32; j++) { const t = j / 32, u = 1 - t, A = u * u * u, B = 3 * u * u * t, C = 3 * u * t * t, D = t * t * t; put(A * px + B * a[0] + C * a[2] + D * a[4], A * py + B * a[1] + C * a[3] + D * a[5]); } }
  }
  if (F.length < 3) return null;
  const cum = [0]; for (let j = 1; j < F.length; j++) cum.push(cum[j - 1] + Math.hypot(F[j][0] - F[j - 1][0], F[j][1] - F[j - 1][1]));
  const len = cum[cum.length - 1], pts = [];
  if (!(len > 0)) return null;
  for (let q = 0, j = 0; q < n + (extra ? 1 : 0); q++) {
    const s = Math.min(len, (q / n) * len);
    while (j < F.length - 2 && cum[j + 1] < s) j += 1;
    const f = (s - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]);
    pts.push({ x: F[j][0] + (F[j + 1][0] - F[j][0]) * f, y: F[j][1] + (F[j + 1][1] - F[j][1]) * f });
  }
  return { pts, len };
}

/**
 * Rehace un trazado hecho de curvas (M + C… + Z) pasando por los mismos puntos, con las manijas a la medida de cada tramo (y cortas en las rectas, para que no se arqueen). El dibujo
 * original usaba la misma para tramos cortos y largos, y antes de cada recta larga la línea se pasaba de la curva y volvía.
 */
export function respace(d) {
  if (!/^\s*M[^a-zA-Z]+(C[^a-zA-Z]+)+Z\s*$/.test(String(d))) return d;
  const f = d.match(/-?\d*\.?\d+(?:e-?\d+)?/g).map(Number), P = [[f[0], f[1]]];
  for (let i = 2; i + 5 < f.length; i += 6) P.push([f[i + 4], f[i + 5]]);
  const Q = P.filter((p, i) => Math.hypot(p[0] - P[(i + 1) % P.length][0], p[1] - P[(i + 1) % P.length][1]) > 0.05), n = Q.length;
  if (n < 6 || Math.hypot(Q[0][0] - P[0][0], Q[0][1] - P[0][1]) > 0.05) { if (n < 6) return d; Q.unshift(Q.pop()); }
  const h = Q.map((p, i) => Math.hypot(Q[(i + 1) % n][0] - p[0], Q[(i + 1) % n][1] - p[1]));
  const m = Q.map((p, i) => { const j = (i - 1 + n) % n, q = Q[(i + 1) % n], r = Q[j], a = h[j], b = h[i]; return [0, 1].map((k) => (((p[k] - r[k]) / a) * b + ((q[k] - p[k]) / b) * a) / (a + b)); });
  const z = (v) => v.toFixed(2);
  return `M${z(Q[0][0])} ${z(Q[0][1])}${Q.map((p, i) => { const j = (i + 1) % n, q = Q[j], w = Math.min(h[i] / 3, h[(i - 1 + n) % n] * 0.5), w2 = Math.min(h[i] / 3, h[j] * 0.5); return `C${z(p[0] + m[i][0] * w)} ${z(p[1] + m[i][1] * w)} ${z(q[0] - m[j][0] * w2)} ${z(q[1] - m[j][1] * w2)} ${z(q[0])} ${z(q[1])}`; }).join('')}Z`;
}
