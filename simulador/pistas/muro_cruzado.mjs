// Busca (y con --arreglar saca) paredes invisibles que cruzan la pista: en horquillas muy cerradas la conversión del mod dobla la pared
// de adentro sobre sí misma y queda atravesada. uso: node muro_cruzado.mjs <copia de LibreCorsa> <id> [--arreglar]
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const [R, id, fix] = process.argv.slice(2), b = `${R}/public/tracks/${id}/`;
const { MeshoptDecoder } = await import(createRequire(R + "/package.json").resolve("three/examples/jsm/libs/meshopt_decoder.module.js")); await MeshoptDecoder.ready;
const d = JSON.parse(readFileSync(b + "track_data.json", "utf8")), P = d.samples, raw = readFileSync(b + id + ".glb");
const jl = raw.readUInt32LE(12), g = JSON.parse(raw.subarray(20, 20 + jl).toString()), bl = raw.readUInt32LE(20 + jl); let bin = raw.subarray(28 + jl, 28 + jl + bl);
const view = (i) => { const v = g.bufferViews[i], m = v.extensions?.EXT_meshopt_compression; if (!m) return bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
  const o = new Uint8Array(m.count * m.byteStride); MeshoptDecoder.decodeGltfBuffer(o, m.count, m.byteStride, bin.subarray(m.byteOffset ?? 0, (m.byteOffset ?? 0) + m.byteLength), m.mode, m.filter); return Buffer.from(o.buffer); };
// ¿el punto está metido en la pista? (a menos del 60 % de la media pista del eje, y a la altura del auto)
const inside = (x, lo, hi, z) => { for (let i = 0; i < P.length; i++) { const p = P[i].p; if (Math.abs(p[0] - x) > 9 || Math.abs(p[2] - z) > 9 || lo > p[1] + 1 || hi < p[1] + 0.2) continue;
  const q = P[(i + 1) % P.length].p, tx = q[0] - p[0], tz = q[2] - p[2], L = Math.hypot(tx, tz), a = ((x - p[0]) * tx + (z - p[2]) * tz) / L; if (a < 0 || a > L) continue;
  if (Math.abs((x - p[0]) * tz - (z - p[2]) * tx) / L < P[i].w * 0.3) return P[i].s; } return -1; };
let bad = 0; const extra = [];
for (const n of g.nodes) { if (n.extras?.collider !== "wall" || n.mesh == null) continue; if (n.matrix || n.translation || n.scale || n.rotation) { console.log(id, n.name, "con transformación: no se mira"); continue; }
  for (const pr of g.meshes[n.mesh].primitives) { const A = g.accessors[pr.attributes.POSITION], I = g.accessors[pr.indices], pv = view(A.bufferView), iv = view(I.bufferView), st = g.bufferViews[A.bufferView].byteStride ?? 12, w = I.componentType === 5125 ? 4 : 2;
    if (A.componentType !== 5126) { console.log(id, n.name, "cuantizada: no se mira"); continue; }
    const V = (k) => { const o = (A.byteOffset ?? 0) + k * st; return [pv.readFloatLE(o), pv.readFloatLE(o + 4), pv.readFloatLE(o + 8)]; }, X = (k) => { const o = (I.byteOffset ?? 0) + k * w; return w === 4 ? iv.readUInt32LE(o) : iv.readUInt16LE(o); };
    const keep = [], at = new Set();
    for (let k = 0; k < I.count; k += 3) { const t = [X(k), X(k + 1), X(k + 2)], v = t.map(V), lo = Math.min(v[0][1], v[1][1], v[2][1]), hi = Math.max(v[0][1], v[1][1], v[2][1]); let s = -1;
      for (let e = 0; e < 3 && s < 0; e++) { const a = v[e], c = v[(e + 1) % 3], N = Math.max(1, Math.ceil(Math.hypot(a[0] - c[0], a[2] - c[2]))); for (let q = 0; q <= N && s < 0; q++) s = inside(a[0] + ((c[0] - a[0]) * q) / N, lo, hi, a[2] + ((c[2] - a[2]) * q) / N); }
      if (s >= 0) at.add(Math.round(s)); else keep.push(...t); }
    if (at.size) { bad += (I.count - keep.length) / 3; console.log(id, n.name, (I.count - keep.length) / 3, "triángulos en la pista, a los", [...at].sort((a, c) => a - c).join(" "), "m"); extra.push([pr, I, keep, w]); } } }
if (!bad) console.log(id, "bien");
else if (fix === "--arreglar") { const parts = [bin]; let L = bin.length;
  for (const [pr, I, keep, w] of extra) { const pad = (4 - (L % 4)) % 4; parts.push(Buffer.alloc(pad)); L += pad; const o = Buffer.alloc(keep.length * w); keep.forEach((x, k) => (w === 4 ? o.writeUInt32LE(x, k * 4) : o.writeUInt16LE(x, k * 2)));
    g.bufferViews.push({ buffer: 0, byteOffset: L, byteLength: o.length, target: 34963 }); g.accessors.push({ ...I, bufferView: g.bufferViews.length - 1, byteOffset: 0, count: keep.length, min: undefined, max: undefined }); pr.indices = g.accessors.length - 1; parts.push(o); L += o.length; }
  const pad = (4 - (L % 4)) % 4; parts.push(Buffer.alloc(pad)); L += pad; bin = Buffer.concat(parts); g.buffers[0].byteLength = L; let j = Buffer.from(JSON.stringify(g)); j = Buffer.concat([j, Buffer.alloc((4 - (j.length % 4)) % 4, 32)]);
  const h = Buffer.alloc(20), c = Buffer.alloc(8); h.write("glTF", 0); h.writeUInt32LE(2, 4); h.writeUInt32LE(28 + j.length + L, 8); h.writeUInt32LE(j.length, 12); h.write("JSON", 16); c.writeUInt32LE(L, 0); c.write("BIN\0", 4); writeFileSync(b + id + ".glb", Buffer.concat([h, j, c, bin])); console.log(id, "arreglada"); }
