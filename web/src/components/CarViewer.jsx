import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { manifest, loadModel, paintLivery } from '../lib/car3d';

/**
 * Visor 3D del auto de un equipo: gira solo y se puede rotar arrastrando (mouse o dedo).
 * Usa la livery 3D del equipo (teams.livery_3d_url) o, si no tiene, sus colores.
 * `liveryUrl` permite previsualizar una imagen todavía no guardada (admin).
 */
export default function CarViewer({ team, liveryUrl, height = 320 }) {
  const box = useRef(null);
  const [err, setErr] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { setErr('Tu navegador no pudo iniciar gráficos 3D (WebGL).'); return undefined; }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);
    renderer.domElement.style.width = '100%'; renderer.domElement.style.display = 'block'; renderer.domElement.style.touchAction = 'pan-y';

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x30303a, 1.3));
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(4, 6, 5); scene.add(key);
    const rim = new THREE.DirectionalLight(0xffffff, 1.0); rim.position.set(-5, 3, -4); scene.add(rim);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(4.2, 64), new THREE.MeshStandardMaterial({ color: 0x1d1d26, roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2; scene.add(floor);
    const camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.1, 100);
    const pivot = new THREE.Group(); scene.add(pivot);

    const resize = () => { const w = el.clientWidth || 320; renderer.setSize(w, height, false); renderer.domElement.style.height = `${height}px`; camera.aspect = w / height; camera.updateProjectionMatrix(); };
    resize();
    const ro = new ResizeObserver(resize); ro.observe(el);

    let alive = true;
    manifest().then((mf) => { const e = mf[team?.slug] ?? mf.default ?? { file: 'f1-car.glb', yaw: 0 }; return loadModel(e.file, e.yaw); }).then((model) => {
      if (!alive) return;
      if (!model) { setErr('No se pudo cargar el modelo 3D.'); return; }
      const car = model.clone(true);
      paintLivery(car, { ...team, livery_3d_url: liveryUrl ?? team?.livery_3d_url });
      pivot.add(car);
      setReady(true);
    });

    // Arrastrar para girar; si no se toca, gira solo
    let yaw = 0.9, pitch = 0.32, drag = null, lastTouch = 0;
    const down = (e) => { drag = { x: e.clientX, y: e.clientY, yaw, pitch }; lastTouch = performance.now(); el.setPointerCapture?.(e.pointerId); };
    const move = (e) => { if (!drag) return; yaw = drag.yaw + (e.clientX - drag.x) * 0.01; pitch = Math.max(0.05, Math.min(1.2, drag.pitch + (e.clientY - drag.y) * 0.006)); lastTouch = performance.now(); };
    const up = () => { drag = null; };
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);

    let raf, last = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (!drag && now - lastTouch > 2500) yaw += dt * 0.35;
      const r = 6.9;
      camera.position.set(Math.sin(yaw) * Math.cos(pitch) * r, 0.5 + Math.sin(pitch) * r, Math.cos(yaw) * Math.cos(pitch) * r);
      camera.lookAt(0, 0.45, 0);
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      alive = false; cancelAnimationFrame(raf); ro.disconnect();
      el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      renderer.dispose(); renderer.domElement.remove();
    };
  }, [team?.id, team?.color_primary, team?.color_secondary, team?.livery_3d_url, liveryUrl, height]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="car-viewer">
      <div ref={box} className="car-viewer-stage" role="img" aria-label={`Auto 3D de ${team?.name ?? 'el equipo'}: arrastrá para girarlo`} style={{ minHeight: height }} />
      {err ? <p className="msg err">{err}</p> : <p className="faint" style={{ fontSize: '0.78rem', margin: '6px 0 0' }}>{ready ? 'Arrastrá para girarlo.' : 'Cargando el auto…'} Modelo: «F1 2026 concept» de Qvist_designs (CC BY 4.0).</p>}
    </div>
  );
}
