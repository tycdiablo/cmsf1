import * as THREE from 'three';
import { img } from './img';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { CAR_LEN } from './physics';

// Modelo 3D de los autos (cámara delantera y visor 3D de cada equipo). Ver web/public/models/LEEME.md.

let manifestP = null;
export const manifest = () => (manifestP ??= fetch('/models/models.json').then((r) => { if (!r.ok) throw new Error('models.json'); return r.json(); }).catch(() => { manifestP = null; return {}; }).then((j) => (j && typeof j === 'object' ? j : {})));
const modelCache = new Map();
const texLoader = new THREE.TextureLoader();
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder); // am26.glb viene comprimido (EXT_meshopt_compression)

export function loadModel(file, yaw) {
  const key = `${file}:${yaw}`;
  if (modelCache.has(key)) return modelCache.get(key);
  const p = new Promise((resolve) => {
    loader.load(`/models/${file}`, (gltf) => {
      const root = gltf.scene;
      const box = new THREE.Box3().setFromObject(root);
      const size = box.getSize(new THREE.Vector3());
      const inner = new THREE.Group();
      inner.add(root);
      if (size.x > size.z) inner.rotation.y = Math.PI / 2; // el largo del auto va a lo largo de la pista
      const holder = new THREE.Group();
      holder.add(inner);
      holder.rotation.y = 0;
      const s = CAR_LEN / Math.max(size.x, size.z, 0.001);
      root.scale.setScalar(s);
      const b2 = new THREE.Box3().setFromObject(root);
      const c = b2.getCenter(new THREE.Vector3());
      root.position.set(-c.x, -b2.min.y, -c.z);
      const wrap = new THREE.Group();
      wrap.add(holder);
      wrap.rotation.y = THREE.MathUtils.degToRad(yaw || 0);
      resolve(wrap);
    }, undefined, () => { modelCache.delete(key); resolve(null); }); // si falló la descarga, la próxima vez se vuelve a pedir
  });
  modelCache.set(key, p);
  return p;
}

/**
 * Casco del piloto (/models/helmet.glb, «Helmet Redbull - Max Verstappen» de Maubian, CC BY 4.0, sin su diseño).
 * La cáscara (helmet_shell) se pinta con la imagen del casco 3D del piloto (drivers.helmet_3d_url, sobre
 * /models/casco/plantilla-casco.png) o, si no tiene, con el color del equipo. Va en la cabeza del AM26.
 */
let helmetP = null;
const loadHelmet = () => (helmetP ??= new Promise((resolve) => loader.load('/models/helmet.glb', (g) => resolve(g.scene), undefined, () => { helmetP = null; resolve(null); })));
const shellMats = new Map();
export function addHelmet(root, team, url) {
  if (!root || root.userData.helmet) return;
  root.userData.helmet = true;
  loadHelmet().then((model) => {
    if (!model) return;
    const h = model.clone(true); h.name = 'helmet';
    const key = url || `color:${team?.color_primary ?? '#888888'}`;
    h.traverse((o) => {
      if (!o.isMesh || o.material?.name !== 'helmet_shell') return;
      if (!shellMats.has(key)) {
        const m = o.material.clone();
        if (url) { m.map = liveryTexture(url); m.color.set('#ffffff'); } else m.color.set(team?.color_primary ?? '#888888');
        shellMats.set(key, m);
      }
      o.material = shellMats.get(key);
    });
    h.position.set(0, 0.84, 0.02);
    root.add(h);
  });
}

/**
 * Gomas: el flanco (material tyre_sidewall) lleva el color del compuesto: S rojo, M amarillo, H blanco, I verde, W azul
 * (/models/tyres/tyre-X.jpg). Se cambia sólo cuando el compuesto cambia (después de una parada).
 */
const tyreMats = new Map();
export function setTyres(root, compound) {
  const k = ['S', 'M', 'H', 'I', 'W'].includes(compound) ? compound : 'M';
  if (!root || root.userData.tyre === k) return;
  root.userData.tyre = k;
  root.traverse((o) => {
    if (!o.isMesh || o.material?.name !== 'tyre_sidewall') return;
    const base = o.material.userData.base ?? o.material;
    const key = `${base.uuid}:${k}`;
    if (!tyreMats.has(key)) {
      const m = base.clone();
      const t = texLoader.load(`/models/tyres/tyre-${k}.jpg`);
      t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
      m.map = t; m.userData.base = base;
      tyreMats.set(key, m);
    }
    o.material = tyreMats.get(key);
  });
}

/**
 * Livery: el modelo trae materiales por zona (paint_primary, paint_secondary, carbon, tyre, rim). Cada auto usa una copia
 * con los colores de su equipo; si el equipo no tiene color secundario (o es igual al principal) se usa uno que contraste.
 */
function contrast(hex) {
  const c = new THREE.Color(hex);
  return (c.r * 0.299 + c.g * 0.587 + c.b * 0.114) > 0.55 ? '#15151e' : '#f4f4f7';
}
const texCache = new Map();
/** Textura de la livery 3D de un equipo (pintada sobre /models/livery/plantilla-livery.png). */
export function liveryTexture(url) {
  if (!url) return null;
  if (!texCache.has(url)) {
    const t = texLoader.load(img(url), undefined, undefined, () => texCache.delete(url));
    t.flipY = false; // misma convención que las coordenadas del modelo (glTF)
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    texCache.set(url, t);
  }
  return texCache.get(url);
}
/** Con livery 3D cargada, la imagen pinta toda la carrocería; si no, van los colores del equipo por zona. */
export function paintLivery(root, team) {
  const tex = liveryTexture(team?.livery_3d_url);
  const primary = team?.color_primary ?? '#888888';
  let secondary = team?.color_secondary;
  if (!secondary || secondary.toLowerCase() === String(primary).toLowerCase()) secondary = contrast(primary);
  const cache = {};
  root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    const name = o.material.name;
    if (name !== 'paint_primary' && name !== 'paint_secondary' && name !== 'halo') return;
    if (name === 'halo' && !tex) return; // sin livery, el halo queda negro (como viene)
    cache[name] ??= (() => {
      const m = o.material.clone();
      if (tex) { m.map = tex; m.color.set('#ffffff'); } else m.color.set(name === 'paint_primary' ? primary : secondary);
      return m;
    })();
    o.material = cache[name];
  });
}

