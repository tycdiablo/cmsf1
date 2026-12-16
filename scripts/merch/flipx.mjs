// Espeja horizontalmente (dentro de su lugar) las piezas cuyo centro 3D cumple el filtro: mangas y puños del buzo.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [src, which] = process.argv.slice(2);
const pick = { sleeves: (c) => Math.abs(c[0]) > 0.15 && c[1] < 0.5 };
const doc = await io.read(src);
for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
  const uv = p.getAttribute('TEXCOORD_0'), pos = p.getAttribute('POSITION'), idx = p.getIndices();
  const n = uv.getCount(), par = Int32Array.from({ length: n }, (_, i) => i), e = [0, 0], q = [0, 0, 0];
  const f = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  const un = (a, b) => { a = f(a); b = f(b); if (a !== b) par[a] = b; };
  const key = new Map();
  for (let i = 0; i < n; i++) { uv.getElement(i, e); const k = Math.round(e[0] * 4096) + ':' + Math.round(e[1] * 4096); if (key.has(k)) un(i, key.get(k)); else key.set(k, i); }
  for (let i = 0; i < idx.getCount(); i += 3) { un(idx.getScalar(i), idx.getScalar(i + 1)); un(idx.getScalar(i + 1), idx.getScalar(i + 2)); }
  const g = new Map();
  for (let i = 0; i < n; i++) { const r = f(i); let s = g.get(r); if (!s) g.set(r, (s = { ids: [], c: [0, 0, 0], u0: 1, u1: 0 })); uv.getElement(i, e); pos.getElement(i, q); s.ids.push(i); s.c[0] += q[0]; s.c[1] += q[1]; s.c[2] += q[2]; s.u0 = Math.min(s.u0, e[0]); s.u1 = Math.max(s.u1, e[0]); }
  let k = 0;
  for (const s of g.values()) {
    if (s.ids.length < 12) continue; const c = s.c.map((v) => v / s.ids.length);
    if (!pick[which](c)) continue;
    for (const i of s.ids) { uv.getElement(i, e); uv.setElement(i, [s.u0 + s.u1 - e[0], e[1]]); } k++;
  }
  console.log('piezas espejadas', k);
}
await io.write(src, doc);
