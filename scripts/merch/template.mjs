// Plantilla de diseño: la tela desplegada (UV) de cada prenda, para pintar arriba y subir el diseño completo.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';
import { islands } from './islands.mjs';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [src, out, label] = process.argv.slice(2);
const doc = await io.read(src);
const N = 2048; let paths = '';
let minU = 1, maxU = 0, minV = 1, maxV = 0;
for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
  const uv = p.getAttribute('TEXCOORD_0'), idx = p.getIndices(); if (!uv || !idx) continue;
  const a = [0, 0], b = [0, 0], c = [0, 0];
  for (let i = 0; i < idx.getCount(); i += 3) {
    uv.getElement(idx.getScalar(i), a); uv.getElement(idx.getScalar(i + 1), b); uv.getElement(idx.getScalar(i + 2), c);
    for (const q of [a, b, c]) { minU = Math.min(minU, q[0]); maxU = Math.max(maxU, q[0]); minV = Math.min(minV, q[1]); maxV = Math.max(maxV, q[1]); }
    const P = (q) => `${(q[0] * N).toFixed(1)},${(q[1] * N).toFixed(1)}`;
    paths += `M${P(a)}L${P(b)}L${P(c)}Z`;
  }
}
// Nombre de cada pieza según dónde queda en la prenda (mira hacia +Z; "derecha" es la de quien la lleva puesta)
const NAME = {
  remera: (s) => (s.y > 0.66 ? (s.n < 100 ? 'Etiqueta' : 'Cuello') : s.y > 0.45 ? 'Mangas' : s.z > 0 ? 'FRENTE' : 'ESPALDA'),
  buzo: (s) => (s.area < 0.0065 ? (Math.abs(s.x) > 0.25 ? 'Puño' : s.y < 0.15 ? (s.z > 0 ? 'Cintura (frente)' : 'Cintura (atrás)') : '') : s.y > 0.55 ? `Capucha (${s.x > 0 ? 'izquierda' : 'derecha'})`
    : Math.abs(s.x) > 0.15 ? `Manga ${s.x > 0 ? 'izquierda' : 'derecha'}` : s.z > 0.12 ? 'Bolsillo' : s.y > 0.32 ? (s.z > 0 ? 'FRENTE' : 'ESPALDA') : (s.z > 0 ? 'Frente (abajo)' : 'Espalda (abajo)')),
  gorra: (s) => {
    const inside = s.x * s.nx + (s.y - 0.05) * s.ny + s.z * s.nz < 0; // la normal apunta hacia el centro de la gorra
    if (s.y > 0.11) return 'Botón';
    if (s.z < -0.09) return 'Tira de atrás';
    if (s.y < 0.035 && s.z > 0.03) return s.ny >= 0 ? 'Visera (arriba)' : 'Visera (abajo)';
    const b = s.z > 0.03 ? 'Copa (frente)' : s.z < -0.03 ? 'Copa (atrás)' : 'Copa (arriba)';
    return inside ? b.replace(')', ', adentro)') : b;
  },
};
const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
let labels = '';
for (const [i, s] of (await islands(src)).entries()) {
  const t = NAME[label]?.(s, i); if (!t) continue;
  const w = (s.u1 - s.u0) * N, h = (s.v1 - s.v0) * N;
  const fs = Math.max(16, Math.min(72, (w * 1.7) / Math.max(4, t.length), h * 0.3));
  const cx = (s.u0 + s.u1) / 2 * N, cy = (s.v0 + s.v1) / 2 * N;
  labels += `<text x="${cx.toFixed(0)}" y="${cy.toFixed(0)}" font-family="sans-serif" font-weight="700" font-size="${fs.toFixed(0)}" fill="#8a909c" text-anchor="middle" dominant-baseline="middle">${esc(t)}</text>`;
  // flecha "arriba" (en las prendas que se ponen; la gorra no) en piezas grandes
  const ul = Math.hypot(s.up[0], s.up[1]);
  if (label !== 'gorra' && ul > 0.05 && Math.min(w, h) > 160) {
    const ang = Math.atan2(s.up[1], s.up[0]) * 180 / Math.PI + 90; // 0° = flecha hacia arriba en la imagen
    const ay = cy + fs * 1.4, as = Math.max(22, fs * 0.8);
    labels += `<g transform="translate(${cx.toFixed(0)} ${ay.toFixed(0)}) rotate(${ang.toFixed(0)})" fill="#8a909c"><path d="M0 ${-as} L${as * 0.6} ${-as * 0.2} L${as * 0.22} ${-as * 0.2} L${as * 0.22} ${as} L${-as * 0.22} ${as} L${-as * 0.22} ${-as * 0.2} L${-as * 0.6} ${-as * 0.2} Z"/><text y="${(as * 1.9).toFixed(0)}" font-family="sans-serif" font-size="${(as * 0.7).toFixed(0)}" font-weight="700" text-anchor="middle">arriba</text></g>`;
  }
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${N}" height="${N}"><rect width="100%" height="100%" fill="#c9ccd2"/>
<path d="${paths}" fill="#ffffff" stroke="#ffffff" stroke-width="2.4" stroke-linejoin="round"/>
${labels}<text x="24" y="${N - 24}" font-family="sans-serif" font-size="34" fill="#6b7280">CM'S F1 · plantilla ${label} · pintá sobre las piezas blancas (borrá los nombres) · izquierda/derecha = de quien la lleva puesta</text></svg>`;
await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: true, colors: 4, dither: 0 }).toFile(out);
console.log(out.split('/').pop(), 'uv', minU.toFixed(2), maxU.toFixed(2), minV.toFixed(2), maxV.toFixed(2));
