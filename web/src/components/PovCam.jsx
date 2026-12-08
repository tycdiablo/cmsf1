import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { samplePath } from '../lib/telemetry';
import { resolveCars, CAR_LEN, CAR_W, HALF_ROAD } from '../lib/physics';

/**
 * Cámara delantera: la pista en 3D vista desde el auto del piloto elegido.
 * Los otros autos son monoplazas con colisión (no se atraviesan: se esquivan o quedan detrás).
 *
 * Modelos 3D: poné los archivos .glb en web/public/models/
 *   · f1-car.glb            → modelo por defecto para todos los equipos
 *   · <slug-del-equipo>.glb → modelo propio de un equipo (por ejemplo ferrari.glb)
 *   · models.json (opcional) → { "default": { "file": "f1-car.glb", "yaw": 0 }, "ferrari": { "file": "ferrari.glb", "yaw": 180 } }
 *     "yaw" gira el modelo (en grados) si lo ves de espaldas.
 * Si no hay ningún archivo se dibuja un monoplaza simple con los colores del equipo.
 */

let manifestP = null;
const manifest = () => (manifestP ??= fetch('/models/models.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({})).then((j) => (j && typeof j === 'object' ? j : {})));
const modelCache = new Map();
const loader = new GLTFLoader();

function loadModel(file, yaw) {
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
function paintLivery(root, team) {
  const primary = team?.color_primary ?? '#888888';
  let secondary = team?.color_secondary;
  if (!secondary || secondary.toLowerCase() === String(primary).toLowerCase()) secondary = contrast(primary);
  const cache = {};
  root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    const name = o.material.name;
    if (name !== 'paint_primary' && name !== 'paint_secondary') return;
    cache[name] ??= (() => { const m = o.material.clone(); m.color.set(name === 'paint_primary' ? primary : secondary); return m; })();
    o.material = cache[name];
  });
}

function procCar(color) {
  const g = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.4 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15151e, roughness: 0.6 });
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  add(new THREE.BoxGeometry(0.8, 0.42, 3.0), paint, 0, 0.42, -0.2);
  add(new THREE.BoxGeometry(0.42, 0.26, 1.9), paint, 0, 0.32, 1.9);
  add(new THREE.BoxGeometry(1.5, 0.34, 1.5), paint, 0, 0.36, -0.4);
  add(new THREE.BoxGeometry(2.0, 0.06, 0.5), dark, 0, 0.14, 2.6);
  add(new THREE.BoxGeometry(0.06, 0.2, 0.5), paint, -1.0, 0.2, 2.6);
  add(new THREE.BoxGeometry(0.06, 0.2, 0.5), paint, 1.0, 0.2, 2.6);
  add(new THREE.BoxGeometry(1.0, 0.07, 0.4), dark, 0, 0.95, -2.2);
  add(new THREE.BoxGeometry(0.06, 0.5, 0.45), paint, -0.5, 0.75, -2.2);
  add(new THREE.BoxGeometry(0.06, 0.5, 0.45), paint, 0.5, 0.75, -2.2);
  add(new THREE.BoxGeometry(0.1, 0.55, 0.1), dark, 0, 0.7, -2.2);
  add(new THREE.SphereGeometry(0.2, 12, 10), new THREE.MeshStandardMaterial({ color: 0xf4f4f7 }), 0, 0.82, 0.2);
  const halo = add(new THREE.TorusGeometry(0.28, 0.035, 6, 14, Math.PI), dark, 0, 0.86, 0.3);
  halo.rotation.set(0, 0, 0);
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.4, 16);
  for (const [x, z] of [[-0.95, 1.9], [0.95, 1.9], [-0.98, -1.5], [0.98, -1.5]]) {
    const w = add(wheelGeo, dark, x, 0.36, z);
    w.rotation.z = Math.PI / 2;
  }
  g.userData.proc = true;
  return g;
}

function ribbon(P, T, from, to, color, y, colors) {
  const n = P.length, pos = [], col = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const k = i % n;
    const rx = -T[k].z, rz = T[k].x;
    pos.push(P[k].x + rx * from, y, P[k].z + rz * from, P[k].x + rx * to, y, P[k].z + rz * to);
    const c = colors ? colors(i) : color;
    col.push(c.r, c.g, c.b, c.r, c.g, c.b);
    if (i < n) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.95 }));
}

export default function PovCam({ track, lengthKm, carsRef, info, followId, showNames, telemetry }) {
  const box = useRef(null);
  const hud = useRef(null);
  const props = useRef({});
  props.current = { carsRef, info, followId, showNames, telemetry };
  const [err, setErr] = useState(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true }); } catch (e) { setErr('Tu navegador no pudo iniciar gráficos 3D (WebGL).'); return undefined; }
    const N = 500;
    const { pts, len } = samplePath(track.d, N);
    const Lm = Math.max(1500, (Number(lengthKm) || 5) * 1000);
    const k = Lm / len;
    const P = pts.map((p) => new THREE.Vector3(p.x * k, 0, p.y * k));
    const T = P.map((_, i) => P[(i + 1) % N].clone().sub(P[(i - 1 + N) % N]).setY(0).normalize());

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x8fb4dd);
    scene.fog = new THREE.Fog(0x8fb4dd, 120, 900);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x445544, 1.0));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(200, 400, 120); scene.add(sun);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(40000, 40000), new THREE.MeshStandardMaterial({ color: 0x2f5d34, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(P[0].x, -0.05, P[0].z); scene.add(ground);
    const cA = new THREE.Color(0xe10600), cB = new THREE.Color(0xf4f4f7), asphalt = new THREE.Color(0x2b2b33);
    scene.add(ribbon(P, T, -HALF_ROAD, HALF_ROAD, asphalt, 0, null));
    scene.add(ribbon(P, T, HALF_ROAD, HALF_ROAD + 0.9, null, 0.02, (i) => (Math.floor(i / 2) % 2 ? cA : cB)));
    scene.add(ribbon(P, T, -HALF_ROAD - 0.9, -HALF_ROAD, null, 0.02, (i) => (Math.floor(i / 2) % 2 ? cA : cB)));
    const line = new THREE.Mesh(new THREE.BoxGeometry(HALF_ROAD * 2, 0.04, 1.2), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    line.position.set(P[0].x, 0.04, P[0].z); line.rotation.y = Math.atan2(T[0].x, T[0].z); scene.add(line);

    const statics = [];
    scene.traverse((o) => statics.push(o));
    const camera = new THREE.PerspectiveCamera(72, 16 / 9, 0.1, 2500);
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    el.appendChild(renderer.domElement);
    renderer.domElement.style.width = '100%'; renderer.domElement.style.display = 'block';
    const resize = () => { const w = el.clientWidth, h = Math.max(260, Math.round(w * 9 / 16)); renderer.setSize(w, h, false); renderer.domElement.style.height = h + 'px'; camera.aspect = w / h; camera.updateProjectionMatrix(); };
    resize();
    const ro = new ResizeObserver(resize); ro.observe(el);

    const meshes = new Map();
    const labels = new Map();
    const state = new Map();
    const getMesh = (id) => {
      let m = meshes.get(id);
      if (m) return m;
      const d = props.current.info[id];
      m = new THREE.Group();
      m.add(procCar(new THREE.Color(d?.color ?? '#888888')));
      scene.add(m);
      meshes.set(id, m);
      manifest().then((mf) => {
        const e = mf[d?.slug] ?? mf.default ?? { file: 'f1-car.glb', yaw: 0 };
        return loadModel(e.file, e.yaw);
      }).then((model) => {
        if (!model) return;
        const clone = model.clone(true);
        paintLivery(clone, d?.team ?? { color_primary: d?.color });
        m.clear();
        m.add(clone);
      });
      return m;
    };
    const labelFor = (id) => {
      let l = labels.get(id);
      if (!l) { l = document.createElement('span'); l.className = 'pov-label'; l.textContent = (props.current.info[id]?.name ?? '').split(' ').pop().toUpperCase(); l.style.setProperty('--team', props.current.info[id]?.color ?? '#888'); el.appendChild(l); labels.set(id, l); }
      return l;
    };
    const at = (s) => {
      const f = (((s / Lm) % 1) + 1) % 1 * N, i = Math.floor(f), t = f - i;
      const a = i % N, b = (i + 1) % N;
      return { p: P[a].clone().lerp(P[b], t), tan: T[a].clone().lerp(T[b], t).normalize() };
    };

    let raf, last = performance.now(), hudAt = 0;
    const v = new THREE.Vector3();
    const loop = (now) => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      const { carsRef: cr, followId: fid, showNames: names, telemetry: tele } = props.current;
      const list = (cr.current ?? []).filter((c) => c.kind !== 'dnf');
      const out = resolveCars(state, list.map((c) => ({ id: c.id, s: c.frac * Lm })), Lm, dt);
      const seen = new Set();
      let me = null;
      for (const r of out) {
        const m = getMesh(r.id); seen.add(r.id);
        const { p, tan } = at(r.s);
        m.position.set(p.x - tan.z * r.lat, 0, p.z + tan.x * r.lat);
        m.rotation.y = Math.atan2(tan.x, tan.z);
        m.visible = r.id !== fid;
        if (r.id === fid) me = { ...r, p, tan };
      }
      for (const [id, m] of meshes) if (!seen.has(id)) m.visible = false;
      // Los autos a más de 350 m no se ven en pantalla: no se dibujan (así anda bien en el celular)
      if (me) for (const [id, m] of meshes) if (m.visible && id !== fid && Math.hypot(m.position.x - me.p.x, m.position.z - me.p.z) > 350) m.visible = false;
      if (me) {
        const cp = new THREE.Vector3(me.p.x - me.tan.z * me.lat, 0.95, me.p.z + me.tan.x * me.lat);
        camera.position.copy(cp).addScaledVector(me.tan, 0.4);
        camera.lookAt(cp.x + me.tan.x * 30, 0.75, cp.z + me.tan.z * 30);
      }
      renderer.render(scene, camera);
      // Nombres encima de los autos cercanos
      for (const [id, l] of labels) l.style.display = 'none';
      if (names && me) {
        const w = renderer.domElement.clientWidth, h = renderer.domElement.clientHeight;
        for (const r of out) {
          if (r.id === fid) continue;
          const m = meshes.get(r.id);
          if (!m?.visible) continue;
          v.copy(m.position); v.y = 1.6;
          const dist = v.distanceTo(camera.position);
          if (dist > 220) continue;
          v.project(camera);
          if (v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) continue;
          const l = labelFor(r.id);
          l.style.display = 'block';
          l.style.transform = `translate(-50%, -100%) translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px)`;
        }
      }
      if (hud.current && now - hudAt > 100 && me) {
        hudAt = now;
        const t = tele?.(((me.s / Lm) % 1 + 1) % 1);
        hud.current.textContent = t ? `${t.speed} km/h · ${t.gear}ª · ${t.rpm} rpm` : '';
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf); ro.disconnect();
      for (const l of labels.values()) l.remove();
      for (const o of statics) { o.geometry?.dispose?.(); const mt = o.material; if (mt) (Array.isArray(mt) ? mt : [mt]).forEach((x) => x.dispose?.()); }
      renderer.dispose(); renderer.domElement.remove();
    };
  }, [track.d, lengthKm]);

  if (err) return <p className="msg err">{err}</p>;
  return (
    <div className="pov" style={{ marginTop: 12 }}>
      <div className="pov-view" ref={box}>
        <div className="pov-hud"><b>{(info[followId]?.name ?? '').toUpperCase()}</b><span ref={hud} /></div>
      </div>
      <p className="faint" style={{ fontSize: '0.78rem', margin: '6px 0 0' }}>Vista desde el auto. Los otros monoplazas tienen colisión: se esquivan y no se atraviesan, y cada uno lleva los colores de su equipo. Modelo 3D: «<a href="https://sketchfab.com/3d-models/f1-2026-concept-polygon-model-ea3bde709b1e4dc9b0ec8557d106ed42" target="_blank" rel="noreferrer">F1 2026 concept</a>» de Qvist_designs (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>), simplificado y pintado con las liveries de CM'S F1.</p>
    </div>
  );
}
