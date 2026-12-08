import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CAR_LEN } from './physics';

// Modelo 3D de los autos (cámara delantera y visor 3D de cada equipo). Ver web/public/models/LEEME.md.

let manifestP = null;
export const manifest = () => (manifestP ??= fetch('/models/models.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({})).then((j) => (j && typeof j === 'object' ? j : {})));
const modelCache = new Map();
const loader = new GLTFLoader();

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
    }, undefined, () => resolve(null));
  });
  modelCache.set(key, p);
  return p;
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
    const t = new THREE.TextureLoader().load(url);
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
    if (name !== 'paint_primary' && name !== 'paint_secondary') return;
    cache[name] ??= (() => {
      const m = o.material.clone();
      if (tex) { m.map = tex; m.color.set('#ffffff'); } else m.color.set(name === 'paint_primary' ? primary : secondary);
      return m;
    })();
    o.material = cache[name];
  });
}

