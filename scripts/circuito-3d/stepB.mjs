// Paso B: geometría comprimida con EXT_meshopt_compression (+ KHR_mesh_quantization para las normales).
import fs from 'fs';
import { MeshoptEncoder as E } from 'meshoptimizer';
await E.ready;
const [src, out] = process.argv.slice(2);
const g = fs.readFileSync(src);
const jl = g.readUInt32LE(12); const j = JSON.parse(g.subarray(20, 20 + jl).toString());
const binOff = 20 + jl + 8; const B = g.subarray(binOff, binOff + g.readUInt32LE(20 + jl));
const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const CT = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
function read(ai) {
  const a = j.accessors[ai], bv = j.bufferViews[a.bufferView], n = NC[a.type], T = CT[a.componentType];
  const off = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0), es = T.BYTES_PER_ELEMENT, stride = bv.byteStride || es * n;
  const outA = new T(a.count * n);
  const dv = new DataView(B.buffer, B.byteOffset);
  for (let i = 0; i < a.count; i++) for (let c = 0; c < n; c++) {
    const p = off + i * stride + c * es;
    outA[i * n + c] = es === 4 ? (T === Float32Array ? dv.getFloat32(p, true) : dv.getUint32(p, true)) : es === 2 ? (T === Int16Array ? dv.getInt16(p, true) : dv.getUint16(p, true)) : (T === Int8Array ? dv.getInt8(p) : dv.getUint8(p));
  }
  return outA;
}
const toFloat = (ai) => { const a = j.accessors[ai], d = read(ai); if (a.componentType === 5126) return d; const mx = { 5121: 255, 5123: 65535, 5120: 127, 5122: 32767 }[a.componentType]; return Float32Array.from(d, (x) => (a.normalized ? x / mx : x)); };
// Uso compartido de accesores: si alguno se comparte, ese primitivo no se reordena
const uses = {};
for (const m of j.meshes) for (const p of m.primitives) for (const ai of [...Object.values(p.attributes), p.indices]) if (ai != null) uses[ai] = (uses[ai] ?? 0) + 1;

const bin = []; let binLen = 0; let fbLen = 0;
const push = (u8) => { const pad = (4 - (binLen % 4)) % 4; if (pad) { bin.push(new Uint8Array(pad)); binLen += pad; } const o = binLen; bin.push(u8); binLen += u8.length; return o; };
const newViews = [];
const addRaw = (u8, extra = {}) => { const o = push(u8); newViews.push({ buffer: 0, byteOffset: o, byteLength: u8.length, ...extra }); return newViews.length - 1; };
const addComp = (raw, count, stride, mode, filter) => {
  const enc = E.encodeGltfBuffer(raw, count, stride, mode);
  const o = push(enc);
  const fo = fbLen; fbLen += Math.ceil(raw.length / 4) * 4;
  const ext = { buffer: 0, byteOffset: o, byteLength: enc.length, byteStride: stride, count, mode };
  if (filter) ext.filter = filter;
  const view = { buffer: 1, byteOffset: fo, byteLength: raw.length, extensions: { EXT_meshopt_compression: ext } };
  if (mode === 'ATTRIBUTES') view.byteStride = stride;
  newViews.push(view); return newViews.length - 1;
};
// Imágenes: sin cambios
for (const im of j.images ?? []) { const bv = j.bufferViews[im.bufferView]; im.bufferView = addRaw(B.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength)); }

const newAcc = [];
const acc = (o) => { newAcc.push(o); return newAcc.length - 1; };
for (const m of j.meshes) for (const p of m.primitives) {
  const A = j.accessors;
  const pos = toFloat(p.attributes.POSITION); const nv = pos.length / 3;
  let idx = p.indices != null ? Uint32Array.from(read(p.indices)) : Uint32Array.from({ length: nv }, (_, i) => i);
  const tri = (p.mode ?? 4) === 4;
  const canReorder = tri && Object.values(p.attributes).every((ai) => uses[ai] === 1) && (p.indices == null || uses[p.indices] === 1);
  let remap = null, count = nv;
  if (canReorder) { const r = E.reorderMesh(idx, true, true); remap = r[0]; count = r[1]; }
  const apply = (data, n) => { if (!remap) return data; const o = new Float32Array(count * n); for (let i = 0; i < nv; i++) { const k = remap[i]; if (k === 0xffffffff) continue; for (let c = 0; c < n; c++) o[k * n + c] = data[i * n + c]; } return o; };
  const attrs = {};
  for (const [name, ai] of Object.entries(p.attributes)) {
    const a = A[ai], n = NC[a.type];
    const f = apply(toFloat(ai), n);
    if (name === 'NORMAL') {
      const f4 = new Float32Array(count * 4); for (let i = 0; i < count; i++) { f4[i * 4] = f[i * 3]; f4[i * 4 + 1] = f[i * 3 + 1]; f4[i * 4 + 2] = f[i * 3 + 2]; }
      const q = E.encodeFilterOct(f4, count, 4, 8);
      attrs[name] = acc({ bufferView: addComp(q, count, 4, 'ATTRIBUTES', 'OCTAHEDRAL'), componentType: 5120, normalized: true, count, type: 'VEC3' });
    } else if (name === 'COLOR_0') {
      const q = new Uint8Array(count * 4); for (let i = 0; i < count; i++) for (let c = 0; c < 4; c++) q[i * 4 + c] = Math.round(Math.max(0, Math.min(1, c < n ? f[i * n + c] : 1)) * 255);
      attrs[name] = acc({ bufferView: addComp(q, count, 4, 'ATTRIBUTES'), componentType: 5121, normalized: true, count, type: 'VEC4' });
    } else {
      const isPos = name === 'POSITION';
      const q = E.encodeFilterExp(f, count, n * 4, isPos ? 18 : 15, isPos ? 'SharedVector' : 'Separate');
      const o = { bufferView: addComp(q, count, n * 4, 'ATTRIBUTES', 'EXPONENTIAL'), componentType: 5126, count, type: a.type };
      if (isPos) { const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity]; for (let i = 0; i < count; i++) for (let c = 0; c < 3; c++) { const v = f[i * 3 + c]; if (v < mn[c]) mn[c] = v; if (v > mx[c]) mx[c] = v; } o.min = mn; o.max = mx; }
      attrs[name] = acc(o);
    }
  }
  // (reorderMesh ya dejó los índices remapeados)
  const big = count > 65535;
  const raw = big ? new Uint8Array(idx.buffer) : new Uint8Array(Uint16Array.from(idx).buffer);
  const size = big ? 4 : 2;
  const iv = tri ? addComp(raw, idx.length, size, 'TRIANGLES') : addComp(raw, idx.length, size, 'INDICES');
  p.attributes = attrs;
  p.indices = acc({ bufferView: iv, componentType: big ? 5125 : 5123, count: idx.length, type: 'SCALAR' });
}
j.accessors = newAcc; j.bufferViews = newViews;
j.buffers = [{ byteLength: binLen }, { byteLength: fbLen, extensions: { EXT_meshopt_compression: { fallback: true } } }];
const ext = new Set([...(j.extensionsUsed ?? []), 'EXT_meshopt_compression', 'KHR_mesh_quantization']);
j.extensionsUsed = [...ext]; j.extensionsRequired = [...new Set([...(j.extensionsRequired ?? []), 'EXT_meshopt_compression', 'KHR_mesh_quantization'])];
const binBuf = Buffer.concat(bin.map((u) => Buffer.from(u.buffer, u.byteOffset, u.length)));
const binPad = Buffer.concat([binBuf, Buffer.alloc((4 - (binBuf.length % 4)) % 4)]);
j.buffers[0].byteLength = binPad.length;
let js = Buffer.from(JSON.stringify(j)); js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + binPad.length, 8);
const ch = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(type, 4); return b; };
fs.writeFileSync(out, Buffer.concat([head, ch(js.length, 0x4e4f534a), js, ch(binPad.length, 0x004e4942), binPad]));
console.log('MB', ((12 + 16 + js.length + binPad.length) / 1e6).toFixed(2), 'fallback MB', (fbLen / 1e6).toFixed(1));
