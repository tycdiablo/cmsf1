// Plantilla de diseño: la tela desplegada (UV) de cada prenda, para pintar arriba y subir el diseño completo.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import sharp from 'sharp';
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
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${N}" height="${N}"><rect width="100%" height="100%" fill="#c9ccd2"/>
<path d="${paths}" fill="#ffffff" stroke="#ffffff" stroke-width="1.2"/>
<text x="24" y="${N - 24}" font-family="sans-serif" font-size="34" fill="#6b7280">CM'S F1 · plantilla ${label} · pintá sobre las piezas blancas y subí la imagen (2048 × 2048)</text></svg>`;
await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: true, colors: 4, dither: 0 }).toFile(out);
console.log(out.split('/').pop(), 'uv', minU.toFixed(2), maxU.toFixed(2), minV.toFixed(2), maxV.toFixed(2));
