import { TRACK_LAYOUTS } from './trackLayouts';
import { GENERIC_TRACK } from './sim';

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

/**
 * Trazado a dibujar de un circuito: el SVG cargado en la base (Panel → Circuitos) si existe;
 * si no, el trazado de referencia del circuito; y si tampoco hay, el provisorio de siempre.
 */
export function trackFor(circuit) {
  if (circuit?.layout_path) return { d: circuit.layout_path, viewBox: circuit.layout_viewbox || '0 0 1000 600', own: true };
  const ref = circuit?.slug ? TRACK_LAYOUTS[circuit.slug] : null;
  if (ref) {
    if (!cache.has(circuit.slug)) {
      const pts = ref.pts.split(' ').map((p) => p.split(',').map(Number));
      cache.set(circuit.slug, { d: smoothClosed(pts), viewBox: ref.vb, own: false, reference: true });
    }
    return cache.get(circuit.slug);
  }
  return { ...GENERIC_TRACK, own: false, reference: false };
}

/**
 * Punto del trazado en la fracción `frac` de la vuelta. Con `off` se corre hacia un costado (la calle de boxes
 * se dibuja al lado de la recta principal).
 */
export function trackPoint(path, len, frac, off = 0) {
  const f = ((frac % 1) + 1) % 1;
  const p = path.getPointAtLength(f * len);
  if (!off) return { x: p.x, y: p.y };
  const q = path.getPointAtLength(Math.min(len, f * len + 2)), r = path.getPointAtLength(Math.max(0, f * len - 2));
  const dx = q.x - r.x, dy = q.y - r.y, n = Math.hypot(dx, dy) || 1;
  return { x: p.x - (dy / n) * off, y: p.y + (dx / n) * off };
}

/** Calle de boxes: el tramo de la recta antes y después de la línea de meta, corrido hacia un costado. */
export function pitLanePath(path, len, off, from = 0.95, to = 0.05, steps = 24) {
  const pts = [];
  const span = (to + 1 - from) % 1;
  for (let i = 0; i <= steps; i++) { const pt = trackPoint(path, len, from + (span * i) / steps, off); pts.push(`${pt.x.toFixed(1)},${pt.y.toFixed(1)}`); }
  return pts.join(' ');
}
