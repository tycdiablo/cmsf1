// Cartel del Gran Premio: logo rojo solo → sube y aparece el título en relieve → se acuesta con la cámara → todo rojo.
import * as THREE from 'three';
import { BLACK, NAVY, REG, WIDE, bars, canvas, lerp, out, sm, text, tint } from './util';

export function titulo(R, d) {
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(40, 16 / 9, 10, 9000), g = new THREE.Group();
  scene.add(g);
  const tw = 2048, th = Math.min(900, 318 + d.title.length * 196 - 20), up0 = (900 - th) / 2 / 1.62, cv = canvas(tw, th), q = cv.getContext('2d');
  text(q, d.kicker, tw / 2, 92, 74, { font: REG, weight: 400, align: 'center', w: 1900, sp: 0.03 });
  const gr = q.createLinearGradient(0, 120, 0, 640); gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#cfd2dc');
  d.title.forEach((l, i) => text(q, l, tw / 2, 318 + i * 196, 226, { font: WIDE, align: 'center', w: 1900, color: gr }));
  text(q, d.year, tw / 2, 318 + d.title.length * 196 - 58, 92, { font: REG, weight: 400, align: 'center', sp: 0.16, color: '#eceef4' });
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const geo = new THREE.PlaneGeometry(tw / 1.62, th / 1.62), layers = [];
  for (let i = 10; i >= 0; i--) {
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, color: i ? new THREE.Color(0.02, 0.02, 0.05) : 0xffffff, depthWrite: false }));
    m.position.set(0, -178 + up0, -i * 7); m.renderOrder = 20 - i; g.add(m); layers.push(m);
  }
  const lt = new THREE.CanvasTexture(d.logo ? tint(d.logo, '#ff0a00') : canvas(4, 4)); lt.colorSpace = THREE.SRGBColorSpace; lt.anisotropy = 8;
  const lh = d.logo ? d.logo.height / d.logo.width : 0.5, logo = new THREE.Mesh(new THREE.PlaneGeometry(1, lh), new THREE.MeshBasicMaterial({ map: lt, transparent: true, depthWrite: false }));
  logo.renderOrder = 30; g.add(logo);
  const bg = canvas(1024, 576), b = bg.getContext('2d');
  b.fillStyle = '#04040c'; b.fillRect(0, 0, 1024, 576);
  const rg = b.createRadialGradient(512, 290, 20, 512, 290, 560); rg.addColorStop(0, '#2a2650'); rg.addColorStop(0.5, '#131130'); rg.addColorStop(1, 'rgba(4,4,12,0)'); b.fillStyle = rg; b.fillRect(0, 0, 1024, 576);
  for (const x of [0, 1024]) { const f = b.createRadialGradient(x, 288, 0, x, 288, 250); f.addColorStop(0, 'rgba(150,170,255,.5)'); f.addColorStop(0.3, 'rgba(90,105,200,.18)'); f.addColorStop(1, 'rgba(60,70,160,0)'); b.fillStyle = f; b.fillRect(0, 0, 1024, 576); }
  const bt = new THREE.CanvasTexture(bg); bt.colorSpace = THREE.SRGBColorSpace;
  const back = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: bt, transparent: true, depthWrite: false })); back.position.z = -900; back.renderOrder = -1; scene.add(back);
  return {
    scene, cam, dur: 5,
    frame(t, D, ui, W, H) {
      scene.background = new THREE.Color(NAVY);
      const dist = H / 2 / Math.tan((20 * Math.PI) / 180), k = W < H ? W / 1330 : 1; cam.aspect = W / H; cam.position.z = dist; cam.updateProjectionMatrix();
      const up = sm(0.95, 1.75, t), on = out(1.35, 2.1, t), tilt = sm(D - 1.15, D - 0.1, t);
      back.scale.set(W * 1.75, H * 1.75, 1); back.material.opacity = sm(1.2, 2.2, t);
      g.scale.setScalar(k * (1 + 0.035 * t)); g.rotation.x = -0.86 * tilt; g.position.set(0, -20 * tilt, 260 * tilt);
      logo.scale.setScalar(lerp(640, 290, up)); logo.position.set(0, lerp(0, 205, up), 2);
      layers.forEach((m, i) => { m.material.opacity = i === layers.length - 1 ? on : on * tilt * 2 + (i > 7 ? on * 0.6 : 0); m.visible = m.material.opacity > 0.01; m.scale.setScalar(lerp(1.12, 1, on)); });
      const bk = out(1.1, 1.8, t), z = k * (1 + 0.03 * t), e = H * 0.15 * bk * (1 - 0.25 * tilt);
      ui.save(); ui.translate(W / 2, H / 2); ui.transform(1, 0, 0, 1, 0, 0); ui.translate(-W / 2, -H / 2);
      if (bk > 0) { bars(ui, W / 2, -80 + e + 40 * tilt, true, H, '#ff0a00', 84 * z * (1 - 0.35 * tilt)); bars(ui, W / 2, H + 10 - e * 0.86, false, H, '#ff0a00', 84 * z * (1 + 0.3 * tilt)); }
      ui.restore();
      const w = sm(D - 0.22, D, t); if (w > 0) { ui.fillStyle = `rgba(200,10,0,${w})`; ui.fillRect(0, 0, W, H); }
    },
  };
}
