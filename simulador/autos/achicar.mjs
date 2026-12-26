// Achica el modelo del auto sin mover nodos: redondea vértices (0,06 mm) y comprime con meshopt. uso, desde la copia de LibreCorsa: node achicar.mjs entrada.glb salida.glb
import { NodeIO } from '@gltf-transform/core'; import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions'; import { reorder } from '@gltf-transform/functions'; import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io=new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({'meshopt.encoder':MeshoptEncoder,'meshopt.decoder':MeshoptDecoder});
const d=await io.read(process.argv[2]); await d.transform(reorder({encoder:MeshoptEncoder}));
const paso={POSITION:2**14,NORMAL:2**9,TANGENT:2**8,TEXCOORD_0:2**13,TEXCOORD_1:2**13,TEXCOORD_2:2**13};const vistos=new Set();for(const m of d.getRoot().listMeshes())for(const p of m.listPrimitives())for(const s of p.listSemantics()){const x=p.getAttribute(s),k=paso[s];if(!k||vistos.has(x))continue;vistos.add(x);const v=x.getArray();if(v instanceof Float32Array){for(let i=0;i<v.length;i++)v[i]=Math.round(v[i]*k)/k;x.setArray(v)}}
d.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({method:EXTMeshoptCompression.EncoderMethod.QUANTIZE});
await io.write(process.argv[3],d);

