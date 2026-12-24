import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { manifest, loadModel, paintLivery, addHelmet } from '../lib/car3d';

/**
 * Visor 3D del auto de un equipo: gira solo y se puede rotar arrastrando (mouse o dedo).
 * Usa la livery 3D del equipo (teams.livery_3d_url) o, si no tiene, sus colores.
 * `liveryUrl` permite previsualizar una imagen todavía no guardada (admin).
 */
export default function CarViewer({ team, liveryUrl, helmetUrl, height = 320 }) {
  const box = useRef(null);
  const [err, setErr] = useState(null);
  const [ready, setReady] = useState(false);
  const pivotRef = useRef(null);
  const [stage, setStage] = useState(0); // cambia cuando se arma la escena
  // Pantalla completa: la del navegador si se puede; si no (iPhone), el visor tapa toda la ventana
  const wrap = useRef(null);
  const [full, setFull] = useState(false);
  const fullRef = useRef(false);
  fullRef.current = full;
  const toggleFull = () => {
    if (full) { if (document.fullscreenElement) document.exitFullscreen?.(); setFull(false); return; }
    setFull(true);
    wrap.current?.requestFullscreen?.().catch(() => {});
  };
  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement) setFull(false); };
    const onKey = (e) => { if (e.key === 'Escape') setFull(false); };
    document.addEventListener('fullscreenchange', onChange); window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('fullscreenchange', onChange); window.removeEventListener('keydown', onKey); };
  }, []);
  useEffect(() => {
    document.body.classList.toggle('no-scroll', full);
    window.dispatchEvent(new Event('resize'));
    return () => document.body.classList.remove('no-scroll');
  }, [full]);

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }); } catch { setErr('Tu navegador no pudo iniciar gráficos 3D (WebGL).'); return undefined; }
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);
    renderer.domElement.style.width = '100%'; renderer.domElement.style.display = 'block'; renderer.domElement.style.touchAction = 'pan-y';
    el.style.touchAction = 'pan-y';

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x30303a, 1.3));
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(4, 6, 5); scene.add(key);
    const rim = new THREE.DirectionalLight(0xffffff, 1.0); rim.position.set(-5, 3, -4); scene.add(rim);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(4.2, 64), new THREE.MeshStandardMaterial({ color: 0x1d1d26, roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2; scene.add(floor);
    const camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.1, 100);
    const pivot = new THREE.Group(); scene.add(pivot);
    pivotRef.current = pivot; setStage((x) => x + 1);

    const resize = () => {
      const w = el.clientWidth || 320, h = fullRef.current ? Math.max(200, window.innerHeight) : height;
      renderer.setSize(w, h, false); renderer.domElement.style.height = `${h}px`; camera.aspect = w / h; camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize); ro.observe(el);
    window.addEventListener('resize', resize);
    document.addEventListener('fullscreenchange', resize);

    // Arrastrar para girar; si no se toca, gira solo
    // Arrastrar: izquierda/derecha gira; arriba/abajo cambia la altura de la cámara. Ruedita o dos dedos: zoom.
    let yaw = 0.9, pitch = 0.32, dist = 6.9, drag = null, lastTouch = 0;
    const touches = new Map();
    let pinch = null;
    const down = (e) => {
      if (e.target.closest?.('button')) return; // el botón de pantalla completa no gira el auto
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 2) { const [a, b] = [...touches.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), dist }; drag = null; }
      else drag = { x: e.clientX, y: e.clientY, yaw, pitch };
      lastTouch = performance.now(); el.setPointerCapture?.(e.pointerId);
    };
    const move = (e) => {
      if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && touches.size === 2) { const [a, b] = [...touches.values()]; dist = Math.max(3.2, Math.min(14, pinch.dist * pinch.d / Math.max(10, Math.hypot(a.x - b.x, a.y - b.y)))); lastTouch = performance.now(); return; }
      if (!drag) return;
      yaw = drag.yaw - (e.clientX - drag.x) * 0.01;
      pitch = Math.max(0.05, Math.min(1.2, drag.pitch + (e.clientY - drag.y) * 0.006));
      lastTouch = performance.now();
    };
    const up = (e) => { touches.delete(e.pointerId); if (touches.size < 2) pinch = null; drag = null; };
    const wheel = (e) => { e.preventDefault(); dist = Math.max(3.2, Math.min(14, dist * (e.deltaY > 0 ? 1.1 : 0.9))); lastTouch = performance.now(); };
    const dbl = (e) => { if (!e.target.closest?.('button')) toggleRef.current?.(); };
    el.addEventListener('pointerdown', down); el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('dblclick', dbl);

    let raf, last = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      if (!drag && now - lastTouch > 2500) yaw += dt * 0.35;
      const r = dist;
      camera.position.set(Math.sin(yaw) * Math.cos(pitch) * r, 0.5 + Math.sin(pitch) * r, Math.cos(yaw) * Math.cos(pitch) * r);
      camera.lookAt(0, 0.45, 0);
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); pivotRef.current = null;
      el.removeEventListener('pointerdown', down); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
      el.removeEventListener('wheel', wheel); el.removeEventListener('dblclick', dbl);
      window.removeEventListener('resize', resize); document.removeEventListener('fullscreenchange', resize);
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
    };
  }, [height]);

  // El auto: al cambiar colores, livery o casco sólo se vuelve a pintar (antes se rearmaba toda la escena)
  useEffect(() => {
    let alive = true;
    manifest().then((mf) => { const e = mf[team?.slug] ?? mf.default ?? { file: 'am26.glb', yaw: 0 }; return loadModel(e.file, e.yaw); }).then((model) => {
      const pivot = pivotRef.current;
      if (!alive || !pivot) return;
      if (!model) { setErr('No se pudo cargar el modelo 3D.'); return; }
      const car = model.clone(true);
      paintLivery(car, { ...team, livery_3d_url: liveryUrl ?? team?.livery_3d_url });
      addHelmet(car, team, helmetUrl);
      pivot.clear(); pivot.add(car);
      setErr(null); setReady(true);
    });
    return () => { alive = false; };
  }, [stage, team?.id, team?.slug, team?.color_primary, team?.color_secondary, team?.livery_3d_url, liveryUrl, helmetUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleRef = useRef(null);
  toggleRef.current = toggleFull;
  return (
    <div className={'car-viewer' + (full ? ' car-viewer-full' : '')} ref={wrap}>
      <div ref={box} className="car-viewer-stage" role="img" aria-label={`Auto 3D de ${team?.name ?? 'el equipo'}: arrastrá para girarlo`} style={{ minHeight: full ? undefined : height, touchAction: full ? 'none' : undefined }}>
        <button type="button" className="map3d-fs" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={toggleFull} aria-label={full ? 'Salir de pantalla completa' : 'Pantalla completa'} title={full ? 'Salir (Esc)' : 'Pantalla completa (o doble clic)'}>{full ? '✕' : '⛶'}</button>
      </div>
      {err ? <p className="msg err">{err}</p> : <p className="faint" style={{ fontSize: '0.78rem', margin: '6px 0 0' }}>{ready ? 'Arrastrá para girarlo · ruedita o dos dedos para acercar · ⛶ o doble clic: pantalla completa.' : 'Cargando el auto…'} Modelo: «AM26 - F1 25/F1 2026 DLC» (Sketchfab, DeX), con las liveries de CM'S F1.</p>}
    </div>
  );
}
