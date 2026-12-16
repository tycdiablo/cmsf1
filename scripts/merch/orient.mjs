// Deja cada pieza de la plantilla "derecha": lo de arriba de la prenda arriba en la imagen.
// Da vuelta la tela entera (v → 1 − v) y gira 180° las piezas que quedan al revés (si no se pisan con otras).
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const [src, out] = process.argv.slice(2);
const doc = await io.read(src);
for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
  const uv = p.getAttribute('TEXCOORD_0'), pos = p.getAttribute('POSITION'), idx = p.getIndices();
  const n = uv.getCount(), e = [0, 0], q = [0, 0, 0];
  for (let i = 0; i < n; i++) { uv.getElement(i, e); uv.setElement(i, [e[0], 1 - e[1]]); }
  // piezas
  const par = Int32Array.from({ length: n }, (_, i) => i);
  const f = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  const un = (a, b) => { a = f(a); b = f(b); if (a !== b) par[a] = b; };
  const key = new Map();
  for (let i = 0; i < n; i++) { uv.getElement(i, e); const k = Math.round(e[0] * 4096) + ':' + Math.round(e[1] * 4096); if (key.has(k)) un(i, key.get(k)); else key.set(k, i); }
  for (let i = 0; i < idx.getCount(); i += 3) { un(idx.getScalar(i), idx.getScalar(i + 1)); un(idx.getScalar(i + 1), idx.getScalar(i + 2)); }
  const g = new Map();
  for (let i = 0; i < n; i++) {
    const r = f(i); let s = g.get(r); if (!s) g.set(r, (s = { ids: [], u0: 1, u1: 0, v0: 1, v1: 0, sv: 0, sy: 0, svv: 0, svy: 0 }));
    uv.getElement(i, e); pos.getElement(i, q); s.ids.push(i);
    s.u0 = Math.min(s.u0, e[0]); s.u1 = Math.max(s.u1, e[0]); s.v0 = Math.min(s.v0, e[1]); s.v1 = Math.max(s.v1, e[1]);
    s.sv += e[1]; s.sy += q[1]; s.svv += e[1] * e[1]; s.svy += e[1] * q[1];
  }
  const all = [...g.values()];
  let rot = 0;
  for (const s of all) {
    const m = s.ids.length; if (m < 12) continue;
    const slope = (s.svy - s.sv * s.sy / m) / Math.max(1e-9, s.svv - s.sv * s.sv / m); // dy/dv: > 0 → arriba de la prenda = abajo en la imagen
    if (slope <= 0) continue;
    const hit = all.some((o) => o !== s && o.ids.length >= 12 && o.u0 < s.u1 && o.u1 > s.u0 && o.v0 < s.v1 && o.v1 > s.v0);
    if (hit) continue;
    for (const i of s.ids) { uv.getElement(i, e); uv.setElement(i, [s.u0 + s.u1 - e[0], s.v0 + s.v1 - e[1]]); }
    rot++;
  }
  console.log(out.split('/').pop(), 'piezas', all.filter((s) => s.ids.length >= 12).length, 'giradas 180°', rot);
}
await io.write(out, doc);
