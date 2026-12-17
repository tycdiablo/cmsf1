// Normales suaves (promedio de las caras que tocan cada punto, sin cortar en las costuras de la tela)
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [src, out, soft = '0'] = process.argv.slice(2);
const doc = await io.read(src);
for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
  const pos = p.getAttribute('POSITION'), idx = p.getIndices(), n = pos.getCount();
  const key = new Map(), grp = new Int32Array(n), P = [0, 0, 0];
  for (let i = 0; i < n; i++) { pos.getElement(i, P); const k = P.map((v) => Math.round(v * 1e5)).join(','); if (!key.has(k)) key.set(k, key.size); grp[i] = key.get(k); }
  const acc = new Float64Array(key.size * 3), A = [0, 0, 0], B = [0, 0, 0], C = [0, 0, 0];
  for (let i = 0; i < idx.getCount(); i += 3) {
    const a = idx.getScalar(i), b = idx.getScalar(i + 1), c = idx.getScalar(i + 2);
    pos.getElement(a, A); pos.getElement(b, B); pos.getElement(c, C);
    const e1 = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], e2 = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    for (const v of [a, b, c]) { const g = grp[v] * 3; acc[g] += f[0]; acc[g + 1] += f[1]; acc[g + 2] += f[2]; }
  }
  // soft > 0: promedia las normales con las de los vecinos (la luz marca menos los pliegues; la forma no cambia)
  if (Number(soft) > 0) {
    const nb = Array.from({ length: key.size }, () => new Set());
    for (let i = 0; i < idx.getCount(); i += 3) { const t = [grp[idx.getScalar(i)], grp[idx.getScalar(i + 1)], grp[idx.getScalar(i + 2)]]; for (let a = 0; a < 3; a++) { nb[t[a]].add(t[(a + 1) % 3]); nb[t[(a + 1) % 3]].add(t[a]); } }
    for (let g = 0; g < key.size; g++) { const l = Math.hypot(acc[g * 3], acc[g * 3 + 1], acc[g * 3 + 2]) || 1; acc[g * 3] /= l; acc[g * 3 + 1] /= l; acc[g * 3 + 2] /= l; }
    for (let it = 0; it < Number(soft); it++) {
      const nx = new Float64Array(acc);
      for (let g = 0; g < key.size; g++) { for (const o of nb[g]) { nx[g * 3] += acc[o * 3]; nx[g * 3 + 1] += acc[o * 3 + 1]; nx[g * 3 + 2] += acc[o * 3 + 2]; } }
      for (let g = 0; g < key.size; g++) { const l = Math.hypot(nx[g * 3], nx[g * 3 + 1], nx[g * 3 + 2]) || 1; acc[g * 3] = nx[g * 3] / l; acc[g * 3 + 1] = nx[g * 3 + 1] / l; acc[g * 3 + 2] = nx[g * 3 + 2] / l; }
    }
  }
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const g = grp[i] * 3, l = Math.hypot(acc[g], acc[g + 1], acc[g + 2]) || 1; arr[i * 3] = acc[g] / l; arr[i * 3 + 1] = acc[g + 1] / l; arr[i * 3 + 2] = acc[g + 2] / l; }
  p.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(arr).setBuffer(pos.getBuffer()));
}
await io.write(out, doc);
console.log(out.split('/').pop(), 'con normales');
