import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DecalGeometry } from 'three/examples/jsm/geometries/DecalGeometry.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

/**
 * Visor 3D de un producto de merchandising (remera, gorra, buzo).
 * item: { kind, color1, color2, logoUrl, backText, backNumber, designUrl }
 * Todos los modelos miran hacia +Z, están apoyados en y = 0 y miden lo real (m).
 */
export const MERCH_KINDS = {
  remera: { label: 'Remera', model: '/models/merch/remera.glb', logo: { y: 0.71, w: 0.13 }, back: { y: 0.695, size: 0.5 } },
  buzo: { label: 'Buzo', model: '/models/merch/buzo.glb', logo: { y: 0.66, w: 0.14 }, back: { y: 0.43, size: 0.4 } },
  gorra: { label: 'Gorra', model: '/models/merch/gorra.glb', logo: { y: 0.6, w: 0.045 } },
};
export const MERCH_CREDITS = [
  ['Remera', '«Tshirt» de ajith98adithya', 'https://sketchfab.com/3d-models/tshirt-8c838d3ea1e8494396438b5f5dc78ad8'],
  ['Gorra', '«Pokemon master\'s cap» de Nick Pekarsky (sólo la forma, sin su diseño)', 'https://sketchfab.com/3d-models/pokemon-masters-cap-892e724659c44d6c8771252523075b54'],
  ['Buzo', '«Classic Black Flame Hoodie» de kril (sin las llamas)', 'https://sketchfab.com/3d-models/classic-black-flame-hoodie-0fd0effa321e456cb2a7467e2899b658'],
];

const cache = new Map();
const loadModel = (url) => {
  if (!cache.has(url)) cache.set(url, new GLTFLoader().loadAsync(url).then((g) => g.scene, (e) => { cache.delete(url); throw e; }));
  return cache.get(url);
};
const texLoader = new THREE.TextureLoader();
texLoader.setCrossOrigin('anonymous');
const loadTex = (url) => new Promise((ok) => texLoader.load(url, (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; ok(t); }, undefined, () => ok(null)));

/** Nombre y número de la espalda, como textura con fondo transparente */
function backTexture(text, num, color) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
  if (text) { g.font = '900 64px "Titillium Web", "Arial Black", sans-serif'; g.fillText(text.toUpperCase(), 256, 70, 480); }
  if (num) { g.font = '900 300px "Titillium Web", "Arial Black", sans-serif'; g.fillText(num, 256, 320, 460); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/** Pega una imagen sobre la tela (calco): busca la superficie desde adelante (+Z) o desde atrás (−Z) */
function decal(meshes, y, w, h, tex, back = false) {
  const ray = new THREE.Raycaster(new THREE.Vector3(0, y, back ? -2 : 2), new THREE.Vector3(0, 0, back ? 1 : -1));
  const hit = ray.intersectObjects(meshes, false)[0];
  if (!hit || !tex) return null;
  const geo = new DecalGeometry(hit.object, hit.point, new THREE.Euler(0, back ? Math.PI : 0, 0), new THREE.Vector3(w, h, 0.12));
  const mat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.8, depthTest: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 });
  return new THREE.Mesh(geo, mat);
}

/** Saca lo que había y libera lo propio (telas, calcos e imágenes); la forma de la prenda es compartida y queda */
function empty(root) {
  root.traverse((o) => { if (!o.isMesh) return; o.material?.map?.dispose(); o.material?.dispose?.(); if (o.geometry?.type === 'DecalGeometry' || o.geometry instanceof DecalGeometry) o.geometry.dispose(); });
  root.clear();
}

export default function MerchViewer({ item, height = 340, autoRotate = true }) {
  const box = useRef(null);
  const ctx = useRef(null);
  const [err, setErr] = useState(null);

  // escena (una vez)
  useEffect(() => {
    const el = box.current;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x3a3f4a, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(1.5, 2.5, 2); scene.add(key);
    const rim = new THREE.DirectionalLight(0xffffff, 1.2); rim.position.set(-2, 1.5, -2); scene.add(rim);
    const cam = new THREE.PerspectiveCamera(32, 1, 0.01, 20);
    const controls = new OrbitControls(cam, renderer.domElement);
    controls.enableDamping = true; controls.enablePan = false; controls.autoRotateSpeed = 2.2;
    const root = new THREE.Group(); scene.add(root);
    const resize = () => { const w = el.clientWidth, h = el.clientHeight; renderer.setSize(w, h, false); cam.aspect = w / Math.max(1, h); cam.updateProjectionMatrix(); };
    const ro = new ResizeObserver(resize); ro.observe(el); resize();
    let raf = 0;
    const loop = () => { raf = requestAnimationFrame(loop); controls.update(); renderer.render(scene, cam); };
    loop();
    ctx.current = { renderer, scene, cam, controls, root };
    return () => { cancelAnimationFrame(raf); ro.disconnect(); controls.dispose(); empty(root); renderer.dispose(); renderer.forceContextLoss(); el.removeChild(renderer.domElement); ctx.current = null; };
  }, []);

  useEffect(() => { if (ctx.current) ctx.current.controls.autoRotate = autoRotate; }, [autoRotate]);

  // prenda y diseño
  const key = JSON.stringify([item?.model, item?.kind, item?.color1, item?.color2, item?.logoUrl, item?.backText, item?.backNumber, item?.designUrl]);
  useEffect(() => {
    let alive = true;
    const k = MERCH_KINDS[item?.kind];
    if (!k || !ctx.current) return;
    (async () => {
      try {
        const src = await loadModel(item.model ?? k.model);
        const [logo, design] = await Promise.all([item.logoUrl ? loadTex(item.logoUrl) : null, item.designUrl ? loadTex(item.designUrl) : null]);
        if (!alive || !ctx.current) return;
        const { root, cam, controls } = ctx.current;
        empty(root);
        const garment = src.clone(true);
        const meshes = [];
        garment.traverse((o) => {
          if (!o.isMesh) return;
          const nm = o.material?.normalMap ?? null;
          if (design) { design.flipY = false; }
          o.material = new THREE.MeshStandardMaterial({ color: design ? 0xffffff : new THREE.Color(item.color1 || '#1b1d22'), map: design, normalMap: nm, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
          meshes.push(o);
        });
        root.add(garment);
        garment.updateMatrixWorld(true);
        const b = new THREE.Box3().setFromObject(garment), size = b.getSize(new THREE.Vector3()), H = size.y;
        // calcos: logo adelante; nombre y número atrás (no si hay diseño completo: ya viene pintado)
        if (!design && logo) {
          const ar = logo.image ? logo.image.width / Math.max(1, logo.image.height) : 1;
          const w = k.logo.w * (ar >= 1 ? 1 : ar), h = (k.logo.w / (ar >= 1 ? ar : 1));
          const d = decal(meshes, H * k.logo.y, w, h, logo); if (d) root.add(d);
        }
        if (!design && k.back && (item.backText || item.backNumber)) {
          const t = backTexture(item.backText ?? '', item.backNumber ?? '', item.color2 || '#ffffff');
          const d = decal(meshes, H * k.back.y, size.x * k.back.size, size.x * k.back.size, t, true); if (d) root.add(d);
        }
        const c = b.getCenter(new THREE.Vector3());
        controls.target.copy(c);
        const dist = Math.max(size.x, size.y) * 2.3;
        cam.position.set(c.x + dist * 0.35, c.y + dist * 0.12, c.z + dist);
        cam.near = dist / 50; cam.far = dist * 10; cam.updateProjectionMatrix();
        controls.minDistance = dist * 0.4; controls.maxDistance = dist * 2.5;
        setErr(null);
      } catch (e) { if (alive) setErr('No se pudo cargar el modelo 3D.'); }
    })();
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="merch-viewer" style={{ height }}>
      <div ref={box} className="merch-canvas" aria-label={`Vista 3D: ${MERCH_KINDS[item?.kind]?.label ?? 'producto'}`} role="img" />
      {err && <p className="msg err" style={{ position: 'absolute', inset: 'auto 8px 8px 8px' }}>{err}</p>}
    </div>
  );
}
