// Prepara los modelos de merchandising para la web: sin diseño original, un solo material "tela", tamaño real en metros.
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, simplify, prune, dedup, flatten, join, transformMesh, resample } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { mat4 } from 'gl-matrix';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [src, out, height, ratio, keepNormal, title, author, url, rotY = '0'] = process.argv.slice(2);
const doc = await io.read(src);
const root = doc.getRoot();
// costuras del buzo: 1,2 M de triángulos → afuera
for (const n of root.listNodes()) if (/stitch/i.test(n.getName())) n.dispose();
await doc.transform(prune({ keepAttributes: true }), flatten());
// el giro y la escala de cada nodo pasan a los vértices (si no, el ajuste de abajo se aplica en otros ejes)
for (const n of root.listNodes()) {
  let m = n.getMesh(); if (!m) continue;
  // Si dos piezas comparten la misma malla, cada una con su copia (si no, se le aplicaban los dos giros a la misma)
  if (root.listNodes().some((o) => o !== n && o.getMesh() === m)) { m = m.clone(); n.setMesh(m); }
  transformMesh(m, n.getWorldMatrix());
  n.setTranslation([0, 0, 0]).setRotation([0, 0, 0, 1]).setScale([1, 1, 1]);
}
const tela = doc.createMaterial('tela').setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(0.92).setMetallicFactor(0).setDoubleSided(true);
let normalTex = null;
for (const m of root.listMaterials()) { if (keepNormal === '1' && m.getNormalTexture()) normalTex = m.getNormalTexture(); }
if (normalTex) {
  const sharp = (await import('sharp')).default;
  const img = await sharp(Buffer.from(normalTex.getImage())).resize(1024, 1024).png({ compressionLevel: 9 }).toBuffer(); // sin pérdida: el JPEG ensucia el relieve
  normalTex.setImage(new Uint8Array(img)).setMimeType('image/png');
  tela.setNormalTexture(normalTex);
}
// Piezas que usaban texturas distintas: cada una a su cuadrante de la plantilla (si no, se pisan al unirlas)
const prims = root.listMeshes().flatMap((m) => m.listPrimitives());
if (process.env.REPACK === '1' && prims.length > 1) {
  const cols = Math.ceil(Math.sqrt(prims.length)), cell = 1 / cols, pad = 0.02;
  prims.forEach((p, k) => {
    const uv = p.getAttribute('TEXCOORD_0'); if (!uv) return;
    // cada primitiva con su propio accesor (para no mover dos veces uno compartido)
    const own = uv.clone(); p.setAttribute('TEXCOORD_0', own);
    let mu = Infinity, Mu = -Infinity, mv = Infinity, Mv = -Infinity; const e = [0, 0];
    for (let i = 0; i < own.getCount(); i++) { own.getElement(i, e); mu = Math.min(mu, e[0]); Mu = Math.max(Mu, e[0]); mv = Math.min(mv, e[1]); Mv = Math.max(Mv, e[1]); }
    const sc = (cell - 2 * pad) / Math.max(Mu - mu, Mv - mv), ox = (k % cols) * cell + pad, oy = Math.floor(k / cols) * cell + pad;
    for (let i = 0; i < own.getCount(); i++) { own.getElement(i, e); own.setElement(i, [ox + (e[0] - mu) * sc, oy + (e[1] - mv) * sc]); }
  });
}
for (const p of prims) p.setMaterial(tela);
for (const m of root.listMaterials()) if (m !== tela) m.dispose();
await doc.transform(prune({ keepAttributes: true }), dedup(), join(), weld({ tolerance: 0.0001 }));
await MeshoptSimplifier.ready;
if (Number(ratio) < 1) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: Number(ratio), error: 0.002 }));
// centrar, apoyar y escalar a la altura real (m)
const b = getBounds(root.listScenes()[0]);
const h = b.max[1] - b.min[1], s = Number(height) / h;
const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2;
const M = mat4.create(); mat4.rotateY(M, M, Number(rotY) * Math.PI / 180); mat4.scale(M, M, [s, s, s]); mat4.translate(M, M, [-cx, -b.min[1], -cz]);
for (const mesh of root.listMeshes()) transformMesh(mesh, M);
await doc.transform(prune({ keepAttributes: true }));
root.getAsset().extras = { title, author, license: 'CC-BY-4.0', source: url, note: 'Adaptado para CM\'S F1: sin el diseño original; colores y logos los pone cada equipo.' };
await io.write(out, doc);
let tris = 0; for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) tris += p.getIndices().getCount() / 3;
const nb = getBounds(root.listScenes()[0]);
console.log(out.split('/').pop(), 'tris', tris, 'size', nb.max.map((v, i) => (v - nb.min[i]).toFixed(3)).join(' x '));
