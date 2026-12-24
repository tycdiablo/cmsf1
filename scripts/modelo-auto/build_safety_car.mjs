// Safety Car del 3D: «2021 | Aston Martin Vantage F1 Safety Car» de kevin (ケビン), Sketchfab, CC BY 4.0
// (https://sketchfab.com/3d-models/2021-aston-martin-vantage-f1-safety-car-7536711b006a425ba1125931c3fde75d).
// Saca el interior, tapa insignias y logos (sin marcas reales), simplifica y comprime con meshopt.
// Uso: NODE_PATH=<carpeta con @gltf-transform y meshoptimizer> node build_safety_car.mjs entrada.glb ../../web/public/models/safety-car.glb
import { createRequire } from 'module';
if (!process.env.NODE_PATH || !process.argv[3]) { console.error('Uso: NODE_PATH=<carpeta con @gltf-transform y meshoptimizer> node build_safety_car.mjs entrada.glb salida.glb'); process.exit(1); }
const require = createRequire(process.env.NODE_PATH.split(':')[0] + '/');
const { NodeIO } = require('@gltf-transform/core');
const { ALL_EXTENSIONS } = require('@gltf-transform/extensions');
const { prune, dedup, weld, simplify, meshopt, textureCompress, center } = require('@gltf-transform/functions');
const { MeshoptSimplifier, MeshoptEncoder, MeshoptDecoder } = require('meshoptimizer');
const [, , inp, out] = process.argv;
await MeshoptSimplifier.ready; await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(inp);
const root = doc.getRoot();
const DROP = /Interior|SeatBelt|carpet|INT_|digital|display|int_|fuel|Engine|interior|WindowInside|Carpet/i;
const LOGO = /Badge|emblem|ManufacturerPlate|aiF1|badge|INT_DISPLAY/i;
let dropped = 0;
for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) {
  const n = p.getMaterial()?.getName() ?? '';
  if (DROP.test(n)) { mesh.removePrimitive(p); p.dispose(); dropped++; }
}
for (const m of root.listMaterials()) {
  const n = m.getName();
  if (LOGO.test(n)) { m.setBaseColorTexture(null); m.setBaseColorFactor([0.04, 0.04, 0.045, 1]); }
  // Luces del techo (barra del Safety Car): naranja que brilla
  if (/safety_light|light_red/i.test(n)) { m.setEmissiveFactor(/red/.test(n) ? [1, 0.1, 0.05] : [1, 0.55, 0]); }
}
await doc.transform(prune(), dedup(), weld(), simplify({ simplifier: MeshoptSimplifier, ratio: 0.3, error: 0.002 }), prune(),
  textureCompress({ resize: [512, 512] }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
// Tamaño y orientación para el informe
let lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], tris = 0;
const { getBounds } = require('@gltf-transform/core');
const b = (getBounds ?? require('@gltf-transform/functions').getBounds)(root.listScenes()[0]);
for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) tris += (p.getIndices()?.getCount() ?? 0) / 3;
await io.write(out, doc);
console.log('primitivas sacadas', dropped, 'triángulos', Math.round(tris), 'caja', b.min.map((x) => x.toFixed(2)), b.max.map((x) => x.toFixed(2)));
