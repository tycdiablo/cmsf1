import { TRACK_LAYOUTS } from './trackLayouts';
import { GENERIC_TRACK } from './sim';
import { sampleD, hasKinks, cleanLoop, respace } from './glide';

/** Curva cerrada que pasa por todos los puntos (Catmull-Rom → Bézier). */
function smoothClosed(points) {
  const n = points.length;
  const f = (v) => Math.round(v * 10) / 10;
  let d = `M${f(points[0][0])} ${f(points[0][1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = points[(i - 1 + n) % n], p1 = points[i], p2 = points[(i + 1) % n], p3 = points[(i + 2) % n];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`;
  }
  return `${d}Z`;
}

const cache = new Map();
// Los dibujos con piquitos (la línea retrocede unos metros en una curva: pasaba en 24 circuitos) hacían que el puntito se frenara
// un instante y siguiera. Se rehace la línea (la usan el 2D y el 3D).
const clean = new Map();
function cleanPath(d) {
  if (!clean.has(d)) {
    const n = 1000, kinks = (f) => f && hasKinks(f.pts.filter((_, i) => i % 2 === 0), f.len);
    let out = d;
    if (kinks(sampleD(d, 2 * n))) {
      out = respace(d);
      const f = sampleD(out, 2 * n);
      if (kinks(f)) out = `M${cleanLoop(f.pts, n).pts.map((p) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join('L')}Z`;
    }
    clean.set(d, out);
  }
  return clean.get(d);
}

/**
 * Trazado a dibujar de un circuito: el SVG cargado en la base (Panel → Circuitos) si existe;
 * si no, el trazado de referencia del circuito; y si tampoco hay, el provisorio de siempre.
 */
export function trackFor(circuit) {
  if (circuit?.layout_path) return { d: cleanPath(circuit.layout_path), viewBox: circuit.layout_viewbox || '0 0 1000 600', own: true };
  const ref = circuit?.slug ? TRACK_LAYOUTS[circuit.slug] : null;
  if (ref) {
    if (!cache.has(circuit.slug)) {
      const pts = ref.pts.split(' ').map((p) => p.split(',').map(Number));
      cache.set(circuit.slug, { d: cleanPath(smoothClosed(pts)), viewBox: ref.vb, own: false, reference: true });
    }
    return cache.get(circuit.slug);
  }
  return { ...GENERIC_TRACK, own: false, reference: false };
}

// Tabla de puntos del trazado (se arma una vez por <path>): getPointAtLength es lentísimo y llamarlo por cada auto en
// cada cuadro trababa la página (el 80 % del tiempo de la transmisión se iba ahí).
const SAMPLES = 2000;
const tables = new WeakMap();
function tableFor(path, len) {
  const d = path.getAttribute('d');
  let tb = tables.get(path);
  if (!tb || tb.d !== d || tb.len !== len) {
    const xs = new Float64Array(SAMPLES + 1), ys = new Float64Array(SAMPLES + 1);
    const fast = sampleD(d, SAMPLES, true);
    for (let i = 0; i <= SAMPLES; i++) { const p = fast ? fast.pts[i] : path.getPointAtLength((len * i) / SAMPLES); xs[i] = p.x; ys[i] = p.y; }
    tb = { d, len, xs, ys };
    tables.set(path, tb);
  }
  return tb;
}
function pointAt(tb, f) {
  const u = Math.max(0, Math.min(1, f)) * SAMPLES, i = Math.min(SAMPLES - 1, Math.floor(u)), k = u - i;
  return { x: tb.xs[i] + (tb.xs[i + 1] - tb.xs[i]) * k, y: tb.ys[i] + (tb.ys[i + 1] - tb.ys[i]) * k };
}

/**
 * Punto del trazado en la fracción `frac` de la vuelta. Con `off` se corre hacia un costado (la calle de boxes
 * se dibuja al lado de la recta principal).
 */
export function trackPoint(path, len, frac, off = 0) {
  const f = ((frac % 1) + 1) % 1;
  const tb = tableFor(path, len);
  const p = pointAt(tb, f);
  if (!off) return p;
  const e = 2 / Math.max(1, len);
  const q = pointAt(tb, Math.min(1, f + e)), r = pointAt(tb, Math.max(0, f - e));
  const dx = q.x - r.x, dy = q.y - r.y, n = Math.hypot(dx, dy) || 1;
  return { x: p.x - (dy / n) * off, y: p.y + (dx / n) * off };
}

/**
 * El motor cuenta cada sector como un tercio de la vuelta. Con los sectores reales del circuito (`split`, parte del tiempo de
 * cada uno) devuelve en qué parte del dibujo va, para que no cambie de ritmo al cruzar la línea. Sin `split`, lo deja igual.
 */
export function lapFrac(p, split) {
  if (!split) return p;
  const n = Math.floor(p), f = (p - n) * 3, k = Math.min(2, Math.floor(f));
  return n + split.slice(0, k).reduce((a, x) => a + x, 0) + split[k] * (f - k);
}

/** Calle de boxes: el tramo de la recta antes y después de la línea de meta, corrido hacia un costado. */
export function pitLanePath(path, len, off, from = 0.95, to = 0.05, steps = 24) {
  const pts = [];
  const span = (to + 1 - from) % 1;
  for (let i = 0; i <= steps; i++) { const pt = trackPoint(path, len, from + (span * i) / steps, off); pts.push(`${pt.x.toFixed(1)},${pt.y.toFixed(1)}`); }
  return pts.join(' ');
}
