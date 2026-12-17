// Piezas (islas UV) de cada prenda: dónde quedan en la plantilla y en el 3D, para ponerles nombre.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
export async function islands(src) {
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(src);
  const out = [];
  for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) {
    const uv = p.getAttribute('TEXCOORD_0'), pos = p.getAttribute('POSITION'), nor = p.getAttribute('NORMAL'), idx = p.getIndices();
    const n = uv.getCount(), par = Int32Array.from({ length: n }, (_, i) => i);
    const f = (x) => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
    const u = (a, b) => { a = f(a); b = f(b); if (a !== b) par[a] = b; };
    // vértices con la misma UV (redondeada) son la misma pieza aunque estén duplicados
    const key = new Map(); const e = [0, 0];
    for (let i = 0; i < n; i++) { uv.getElement(i, e); const k = Math.round(e[0] * 4096) + ':' + Math.round(e[1] * 4096); if (key.has(k)) u(i, key.get(k)); else key.set(k, i); }
    for (let i = 0; i < idx.getCount(); i += 3) { const a = idx.getScalar(i), b = idx.getScalar(i + 1), c = idx.getScalar(i + 2); u(a, b); u(b, c); }
    const g = new Map(); const q = [0, 0, 0], nn = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const r = f(i); let s = g.get(r); if (!s) g.set(r, (s = { n: 0, u0: 1, u1: 0, v0: 1, v1: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, pts: [] }));
      uv.getElement(i, e); pos.getElement(i, q);
      if (nor) { nor.getElement(i, nn); s.nx += nn[0]; s.ny += nn[1]; s.nz += nn[2]; }
      if (s.pts.length < 4000) s.pts.push([e[0], e[1], q[0], q[1], q[2]]);
      s.n++; s.u0 = Math.min(s.u0, e[0]); s.u1 = Math.max(s.u1, e[0]); s.v0 = Math.min(s.v0, e[1]); s.v1 = Math.max(s.v1, e[1]); s.x += q[0]; s.y += q[1]; s.z += q[2];
    }
    for (const s of g.values()) if (s.n > 12) {
      // hacia dónde queda "arriba" (y del 3D) dentro de la plantilla: regresión de y sobre (u, v)
      let su = 0, sv = 0, sy = 0, suu = 0, svv = 0, suv = 0, suy = 0, svy = 0; const m = s.pts.length;
      for (const [pu, pv, , py] of s.pts) { su += pu; sv += pv; sy += py; suu += pu * pu; svv += pv * pv; suv += pu * pv; suy += pu * py; svy += pv * py; }
      const cu = suu - su * su / m, cv = svv - sv * sv / m, cuv = suv - su * sv / m, cuy = suy - su * sy / m, cvy = svy - sv * sy / m;
      const det = cu * cv - cuv * cuv; const a = det ? (cuy * cv - cvy * cuv) / det : 0, b = det ? (cvy * cu - cuy * cuv) / det : 0;
      const nl = Math.hypot(s.nx, s.ny, s.nz) || 1;
      out.push({ ...s, pts: undefined, x: s.x / s.n, y: s.y / s.n, z: s.z / s.n, nx: s.nx / nl, ny: s.ny / nl, nz: s.nz / nl, up: [a, b], area: (s.u1 - s.u0) * (s.v1 - s.v0) });
    }
  }
  return out.sort((a, b) => b.area - a.area);
}
if (process.argv[1]?.endsWith('islands.mjs') && process.argv[2]) for (const s of await islands(process.argv[2])) console.log(
  `uv[${s.u0.toFixed(2)}-${s.u1.toFixed(2)} , ${s.v0.toFixed(2)}-${s.v1.toFixed(2)}] área ${s.area.toFixed(3)} · 3D x ${s.x.toFixed(2)} y ${s.y.toFixed(2)} z ${s.z.toFixed(2)} · n ${s.n}`);
