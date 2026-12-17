// Tela "para estampar" con visibilidad: cada triángulo va al panel (frente, espalda, costado izq./der.) desde donde
// realmente se ve (un rayo hacia ese lado no choca con la prenda). Si se ve de varios, el más de frente.
import { NodeIO, getBounds } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { unweld, weld } from '@gltf-transform/functions';
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [src, out, sleeveX = '0'] = process.argv.slice(2);
const SLEEVE_X = Number(sleeveX); // |x| a partir del cual es manga (0 = no separar mangas)
const doc = await io.read(src);
await doc.transform(unweld());
const b = getBounds(doc.getRoot().listScenes()[0]);
const [x0, y0, z0] = b.min, [x1, y1, z1] = b.max, W = x1 - x0, H = y1 - y0, D = z1 - z0, s = 0.47 / Math.max(W, H, D);
const cell = (k) => [0.015 + (k % 2) * 0.5 + (0.47 - (k < 2 ? W : D) * s) / 2, 0.015 + Math.floor(k / 2) * 0.5 + (0.47 - H * s) / 2];
// una sola malla con todo para los rayos
const all = [];
for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) { const a = p.getAttribute('POSITION').getArray(); all.push(a); }
const merged = new Float32Array(all.reduce((t, a) => t + a.length, 0)); let off = 0; for (const a of all) { merged.set(a, off); off += a.length; }
const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(merged, 3));
const bvh = new MeshBVH(geo);
const DIRS = [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0)];
const ray = new THREE.Ray(), A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), G = new THREE.Vector3(), N = new THREE.Vector3();
const count = [0, 0, 0, 0, 0];
for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
  const pos = p.getAttribute('POSITION'), n = pos.getCount();
  const uv = doc.createAccessor().setType('VEC2').setArray(new Float32Array(n * 2)).setBuffer(pos.getBuffer());
  const t = [0, 0, 0], panel = new Uint8Array(n / 3), sleeve = new Uint8Array(n / 3);
  for (let i = 0; i < n; i += 3) {
    pos.getElement(i, t); A.fromArray(t); pos.getElement(i + 1, t); B.fromArray(t); pos.getElement(i + 2, t); C.fromArray(t);
    G.copy(A).add(B).add(C).multiplyScalar(1 / 3);
    N.subVectors(B, A).cross(new THREE.Vector3().subVectors(C, A)).normalize();
    let best = -1, bestScore = -Infinity;
    const isSleeve = SLEEVE_X > 0 && Math.abs(G.x) > SLEEVE_X;
    // con mangas aparte, el torso va sólo a frente o espalda
    for (let k = 0; k < (SLEEVE_X > 0 && !isSleeve ? 2 : 4); k++) {
      // ¿se ve desde ese lado? el rayo sale un poquito despegado de la tela y no tiene que chocar con nada
      ray.origin.copy(G).addScaledVector(DIRS[k], 0.002); ray.direction.copy(DIRS[k]);
      const hit = bvh.raycastFirst(ray, THREE.DoubleSide);
      // otra capa de la misma tela o un pliegue (a menos de 1,5 cm) no tapa: sólo tapa algo de verdad (manga, capucha)
      if (hit && hit.distance > 0.015) continue;
      const score = Math.abs(N.dot(DIRS[k])) + (k < 2 ? 0.45 : 0); // al costado sólo lo que mira claramente al costado
      if (score > bestScore) { bestScore = score; best = k; }
    }
    // no se ve de ningún lado (adentro de la capucha, la cara interna): por posición, frente o espalda
    let k = best >= 0 ? best : (G.z >= (z0 + z1) / 2 ? 0 : 1);
    // mangas (afuera del torso): enteras al costado de su lado, así no quedan a rayas entre vistas
    if (SLEEVE_X > 0 && Math.abs(G.x) > SLEEVE_X) k = G.x > 0 ? 2 : 3;
    count[best >= 0 ? k : 4]++;
    panel[i / 3] = k; sleeve[i / 3] = SLEEVE_X > 0 && Math.abs(G.x) > SLEEVE_X ? 1 : 0;
  }
  // sin rayas: cada cara toma el panel de la mayoría de sus vecinas (las que comparten un punto), dos pasadas
  const key = new Map(), vid = new Int32Array(n);
  for (let i = 0; i < n; i++) { pos.getElement(i, t); const q = t.map((v) => Math.round(v * 1e4)).join(','); if (!key.has(q)) key.set(q, key.size); vid[i] = key.get(q); }
  const byV = Array.from({ length: key.size }, () => []);
  for (let f = 0; f < n / 3; f++) for (let c = 0; c < 3; c++) byV[vid[f * 3 + c]].push(f);
  for (let pass = 0; pass < 14; pass++) {
    const next = panel.slice();
    for (let f = 0; f < n / 3; f++) {
      const votes = [0, 0, 0, 0];
      for (let c = 0; c < 3; c++) for (const g of byV[vid[f * 3 + c]]) votes[panel[g]]++;
      const m = votes.indexOf(Math.max(...votes));
      if (votes[m] > votes[panel[f]] && !sleeve[f]) next[f] = m;
    }
    panel.set(next);
  }
  for (let i = 0; i < n; i += 3) {
    const k = panel[i / 3]; const [ox, oy] = cell(k);
    for (let j = i; j < i + 3; j++) {
      pos.getElement(j, t);
      const u = k === 0 ? (t[0] - x0) : k === 1 ? (x1 - t[0]) : k === 2 ? (z1 - t[2]) : (t[2] - z0);
      uv.setElement(j, [ox + u * s, oy + (y1 - t[1]) * s]);
    }
  }
  p.setAttribute('TEXCOORD_0', uv);
}
await doc.transform(weld({ tolerance: 0.0001 }));
await io.write(out, doc);
console.log(out.split('/').pop(), 'frente', count[0], 'espalda', count[1], 'izq', count[2], 'der', count[3], 'adentro', count[4]);
