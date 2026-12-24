// Herramientas de la previa 3D: tiempos, textos y piezas que se repiten. Todo se dibuja en un lienzo lógico de 1920 × 1080
// (1080 × 1920 en el celular parado) que después se escala.
import '@fontsource/mr-dafoe';

export const WIDE = "'F1 Display'", BLACK = "'F1 Display'", REG = "'F1'", SCRIPT = "'Mr Dafoe'";
export const RED = '#ff0a00', NAVY = '#0a0a18', LIME = '#f8ff46';
export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
/** 0 → 1 entre a y b, arrancando y frenando suave */
export const sm = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
/** 0 → 1 entre a y b, entra rápido y frena */
export const out = (a, b, x) => 1 - (1 - clamp((x - a) / (b - a))) ** 3;
export const lerp = (a, b, k) => a + (b - a) * k;
/** Ventana: entra en a, sale en b, con `f` segundos para cada cosa */
export const win = (a, b, x, f = 0.4) => sm(a, a + f, x) * (1 - sm(b - f, b, x));

let fonts = null;
export const loadFonts = () => (fonts ??= (async () => {
  await Promise.all([`900 60px ${BLACK}`, `400 40px ${REG}`, `700 40px ${REG}`, `40px ${SCRIPT}`].map((x) => document.fonts.load(x).catch(() => {})));
})());

export const loadImg = (src) => new Promise((res) => { if (!src) { res(null); return; } const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
export const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
export function tint(img, color) {
  const c = canvas(img.width, img.height), q = c.getContext('2d');
  q.drawImage(img, 0, 0); q.globalCompositeOperation = 'source-in'; q.fillStyle = color; q.fillRect(0, 0, c.width, c.height); return c;
}
/** Un renglón. `w` es el máximo (achica); `k` es el ancho relativo de las letras; devuelve lo que ocupó. */
export function text(c, t, x, y, size, o = {}) {
  const { font = BLACK, weight = 900, color = '#fff', align = 'left', w = 1e4, sp = 0, up = true, a = 1, shadow = 0 } = o;
  const s = up ? String(t ?? '').toUpperCase() : String(t ?? ''); if (!s || a <= 0) return 0;
  if (shadow) { // la sombra difusa es cara: se dibuja una vez y después se estampa
    const m = c.getTransform(), K = Math.max(0.1, Math.hypot(m.a, m.b)), key = [s, size, font, weight, color, w, sp, shadow, K].join('|'); let q = shad.get(key);
    if (!q) {
      if (shad.size > 60) shad.clear();
      const M = canvas(1, 1).getContext('2d'), L0 = text(M, s, 0, 0, size, { ...o, shadow: 0, up: false, align: 'left', a: 1 }), pad = 34 + size * 0.25, cv = canvas((L0 + pad * 2) * K, (size * 1.5 + pad * 2) * K), z = cv.getContext('2d');
      z.scale(K, K); z.shadowColor = `rgba(0,0,0,${shadow})`; z.shadowBlur = 24; z.shadowOffsetY = 6; text(z, s, pad, pad + size * 1.1, size, { ...o, shadow: 0, up: false, align: 'left', a: 1 });
      shad.set(key, (q = { cv, L: L0, pad }));
    }
    c.save(); c.globalAlpha *= a; paste(c, q.cv, (align === 'center' ? x - q.L / 2 : align === 'right' ? x - q.L : x) - q.pad, y - q.pad - size * 1.1, m); c.restore(); return q.L;
  }
  let z = size; const set = () => { c.font = `${weight} ${z}px ${font}`; }, len = () => c.measureText(s).width + sp * z * (s.length - 1);
  c.save(); set(); let L = len(); if (L > w) { z *= w / L; set(); L = len(); }
  c.globalAlpha *= a; c.fillStyle = color; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
  let q = align === 'center' ? x - L / 2 : align === 'right' ? x - L : x;
  if (sp) for (const ch of s) { c.fillText(ch, q, y); q += c.measureText(ch).width + sp * z; } else c.fillText(s, q, y);
  c.restore(); return L;
}
const shad = new Map();
/** Estampa un lienzo ya dibujado al tamaño exacto de la pantalla, en píxeles enteros: sin reescalar es mucho más barato */
function paste(c, cv, x, y, m) { c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(cv, Math.round(m.a * x + m.c * y + m.e), Math.round(m.b * x + m.d * y + m.f)); c.setTransform(m); }
/** Letra de cartel luminoso (puntitos): se escribe chiquita y se agranda sin suavizar. Devuelve un canvas. */
const pix = new Map();
export function pixel(t, color = '#fff', px = 5, h = 15) {
  const key = [t, color, px, h].join('|'); if (pix.has(key)) return pix.get(key);
  const m = canvas(8, 8).getContext('2d'), f = `700 ${h}px ${REG}`; m.font = f; m.letterSpacing = '1px';
  const s = String(t).toUpperCase(), w = Math.ceil(m.measureText(s).width) + 2, H = Math.ceil(h * 1.25), a = canvas(w, H), q = a.getContext('2d', { willReadFrequently: true });
  q.font = f; q.letterSpacing = '1px'; q.fillStyle = '#fff'; q.textBaseline = 'alphabetic'; q.fillText(s, 1, Math.round(h * 1.02));
  const d = q.getImageData(0, 0, w, H).data, o = canvas(w * px, H * px), z = o.getContext('2d'); z.fillStyle = color;
  for (let y = 0; y < H; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 105) z.fillRect(x * px, y * px, px * 0.93, px * 0.93);
  pix.set(key, o); return o;
}
/** Las dos barras rojas con punta en diagonal. `y`: hasta dónde llega la punta; `top`: baja desde arriba o sube desde abajo */
export function bars(c, x, y, top, H, color = RED, w = 76) {
  const g = 6, b = (w - g) / 2, k = 0.92; c.fillStyle = color;
  for (const i of [0, 1]) {
    const x0 = x - w / 2 + i * (b + g), x1 = x0 + b, a = y + (x0 - x + w / 2) * k, e = y + (x1 - x + w / 2) * k;
    c.beginPath(); if (top) { c.moveTo(x0, -5); c.lineTo(x1, -5); c.lineTo(x1, e); c.lineTo(x0, a); } else { c.moveTo(x0, a); c.lineTo(x1, e); c.lineTo(x1, H + 5); c.lineTo(x0, H + 5); }
    c.closePath(); c.fill();
  }
}
/** Franjas diagonales que se mueven despacio sobre el azul oscuro */
const ST = Array.from({ length: 34 }, (_, i) => { const r = (k) => { const v = Math.sin(i * 91.7 + k * 47.3) * 43758.5; return v - Math.floor(v); }; return [r(1), r(2), 40 + r(3) * 120, 90 + r(4) * 330, 0.025 + r(5) * 0.05, 0.4 + r(6)]; });
let stamps = [], stampK = 0; // cada franja se dibuja una vez y después se estampa
const stamp = (i, K) => (stamps[i] ??= (() => { const [, , w, h, o] = ST[i], cv = canvas((h * 0.75 + w + 4) * K, (h + 4) * K), c = cv.getContext('2d'); c.scale(K, K); c.translate(2, 2); const q = c.createLinearGradient(0, 0, 0, h); q.addColorStop(0, `rgba(150,160,215,${o})`); q.addColorStop(1, `rgba(150,160,215,${o * 0.25})`); c.fillStyle = q; c.beginPath(); c.moveTo(h * 0.75, 0); c.lineTo(h * 0.75 + w, 0); c.lineTo(w, h); c.lineTo(0, h); c.closePath(); c.fill(); return cv; })());
export function stripes(c, W, H, t, a = 1) {
  const m = c.getTransform(), K = m.a; if (K !== stampK) { stamps = []; stampK = K; }
  const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#12122a'); g.addColorStop(0.45, '#101024'); g.addColorStop(1, '#030308');
  c.fillStyle = g; c.fillRect(0, 0, W, H); c.save(); c.globalAlpha = a;
  ST.forEach(([x, y, w, h, , v], i) => { const X = ((x * (W + 700) + t * 26 * v) % (W + 700)) - 350, Y = y * (H * 0.92) - 80 - t * 9 * v; if (X < W && X + h * 0.75 + w > 0) paste(c, stamp(i, K), X - 2, Y - 2, m); });
  c.restore();
}
/** Trama de puntos cuadrados que tapa (k = 1) o descubre (k = 0) una zona, como la transición de la tele */
const tramas = new Map(), LV = 30; // una tira de cuadraditos por tamaño: se estampan columnas en vez de miles de cuadrados
function trama(color, step) {
  const key = `${color}|${step}`; if (tramas.has(key)) return tramas.get(key); if (tramas.size > 40) tramas.clear();
  const n = 40, cv = canvas(LV * step, n * step), c = cv.getContext('2d'); c.fillStyle = color;
  for (let l = 0; l < LV; l++) { const s = ((l + 1) / LV) * step; for (let j = 0; j < n; j++) c.fillRect(l * step + (step - s) / 2, j * step + (step - s) / 2, s, s); }
  tramas.set(key, cv); return cv;
}
export function halftone(c, x, y, w, h, k, color, dir = 1, step = 15) {
  if (k <= 0) return; c.fillStyle = color;
  if (k >= 1) { c.fillRect(x, y, w, h); return; }
  const nx = Math.ceil(w / step), cv = trama(color, step), full = Math.ceil(h / step) * step;
  for (let i = 0; i < nx; i++) {
    const u = dir > 0 ? i / nx : 1 - i / nx, v = clamp(k * 2.2 - u * 1.2); if (v < 0.05) continue;
    if (v >= 1) { c.fillRect(x + i * step, y, step + 0.3, full); continue; }
    const l = Math.max(0, Math.round(v * LV) - 1) * step; for (let q = 0; q < full; q += cv.height) { const z = Math.min(cv.height, full - q); c.drawImage(cv, l, 0, step, z, x + i * step, y + q, step, z); }
  }
}
/** Bloques sueltos de color que entran desde un costado */
export function blocks(c, W, H, k, color, side, seed = 1) {
  if (k <= 0 || k >= 1) return;
  for (let i = 0; i < 9; i++) {
    const r = (n) => { const v = Math.sin((i + 1) * 57.1 * seed + n * 23.7) * 9157.3; return v - Math.floor(v); };
    const p = clamp(k * 1.7 - r(1) * 0.7); if (p <= 0) continue;
    const w = (120 + r(2) * 420) * p, h = 60 + r(3) * 190, y = r(4) * (H - h);
    c.save(); c.globalAlpha = 0.85; halftone(c, side < 0 ? 0 : W - w, y, w, h, 0.55 + 0.4 * p, color, side < 0 ? 1 : -1, 12); c.restore();
  }
}
export const lum = (hex) => { const n = parseInt(String(hex).replace('#', '').padEnd(6, '0').slice(0, 6), 16) || 0; return 0.3 * (n >> 16) + 0.59 * ((n >> 8) & 255) + 0.11 * (n & 255); };
/** Color de equipo que se lee sobre fondo oscuro */
export function vivid(hex) {
  const n = parseInt(String(hex ?? '#888888').replace('#', '').slice(0, 6), 16) || 0x888888, c = [n >> 16, (n >> 8) & 255, n & 255]; let k = 0;
  while (lum('#' + c.map((v) => Math.round(v + (255 - v) * k).toString(16).padStart(2, '0')).join('')) < 112 && k < 1) k += 0.05;
  return '#' + c.map((v) => Math.round(v + (255 - v) * k).toString(16).padStart(2, '0')).join('');
}
