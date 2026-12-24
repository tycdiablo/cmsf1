// Los neumáticos de la carrera al costado de la pista: tres ruedas grandes con su cartel y arriba la escala de compuestos.
import * as THREE from 'three';
import { BLACK, REG, WIDE, canvas, clamp, lerp, out, sm, text } from './util';

const tex = (c, rep) => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; if (rep) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...rep); } return t; };
const rnd = (i, k = 1) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };

function side(name, color) { // flanco: marca arriba, compuesto abajo y las franjas a cuadros
  const S = 1024, c = canvas(S, S), q = c.getContext('2d'); q.translate(S / 2, S / 2); q.fillStyle = '#0a0a0c'; q.beginPath(); q.arc(0, 0, S / 2, 0, 7); q.fill();
  for (let i = 0; i < 5; i++) { q.strokeStyle = `rgba(255,255,255,${0.05 - i * 0.006})`; q.lineWidth = 2; q.beginPath(); q.arc(0, 0, 500 - i * 9, 0, 7); q.stroke(); } q.fillStyle = color;
  const arc = (s, bottom) => { q.font = `900 78px ${WIDE}`; q.textAlign = 'center'; q.textBaseline = 'middle'; const R = 424; let w = 0; for (const ch of s) w += q.measureText(ch).width; w = Math.min(w, 9e9); let a = -w / 2 / R; for (const ch of s) { const cw = q.measureText(ch).width; a += cw / 2 / R; q.save(); q.rotate(bottom ? Math.PI - a : a); q.translate(0, -R); if (bottom) q.rotate(Math.PI); q.fillText(ch, 0, 0); q.restore(); a += cw / 2 / R; } return w / R; };
  const a1 = arc("CM'S F1", false) / 2, a2 = arc(name.toUpperCase(), true) / 2;
  for (const s of [-1, 1]) { const from = a1 + 0.14, to = Math.PI - a2 - 0.14, n = Math.floor((to - from) / 0.055); for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) { const edge = Math.min(i, n - 1 - i); if (edge < 7 ? (i + j) % 2 : j > 1) continue; const a = from + (i / n) * (to - from), r0 = 384 + j * 22, d = 1 / n * (to - from); q.beginPath(); const A = (s > 0 ? a : -a - d) - Math.PI / 2; q.arc(0, 0, r0 + 22, A, A + d + 0.004); q.arc(0, 0, r0, A + d + 0.004, A, true); q.fill(); } }
  return tex(c);
}
function wheel(t) {
  const g = new THREE.Group(), rub = new THREE.MeshStandardMaterial({ color: 0x0c0c0e, roughness: 0.82 }), black = new THREE.MeshStandardMaterial({ color: 0x101217, roughness: 0.32, metalness: 0.75 });
  const p = [[0.33, -0.19], [0.44, -0.205], [0.475, -0.185], [0.5, -0.13], [0.503, 0], [0.5, 0.13], [0.475, 0.185], [0.44, 0.205], [0.33, 0.19]].map(([r, y]) => new THREE.Vector2(r, y));
  const tyre = new THREE.Mesh(new THREE.LatheGeometry(p, 96), rub); tyre.rotation.x = Math.PI / 2; tyre.castShadow = true; g.add(tyre);
  const f = new THREE.Mesh(new THREE.RingGeometry(0.33, 0.476, 96, 1), new THREE.MeshStandardMaterial({ map: side(t.name, t.color), roughness: 0.6, emissive: 0xffffff, emissiveMap: null, emissiveIntensity: 0 })); f.material.emissiveMap = f.material.map; f.material.emissiveIntensity = 0.28;
  const P = f.geometry.attributes.position, U = f.geometry.attributes.uv; for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), r = Math.hypot(x, y), k = lerp(0.355, 0.5, (r - 0.33) / 0.146) / r; U.setXY(i, 0.5 + x * k, 0.5 + y * k); P.setZ(i, r > 0.45 ? 0.193 : 0.207); } g.add(f);
  const lip = new THREE.Mesh(new THREE.TorusGeometry(0.325, 0.014, 12, 72), black); lip.position.z = 0.195; g.add(lip); const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.318, 0.3, 0.38, 64, 1, true), new THREE.MeshStandardMaterial({ color: 0x0a0b10, roughness: 0.4, metalness: 0.7, side: THREE.DoubleSide })); barrel.rotation.x = Math.PI / 2; g.add(barrel);
  const dark = new THREE.Mesh(new THREE.CircleGeometry(0.32, 48), new THREE.MeshBasicMaterial({ color: 0x050507 })); dark.position.z = 0.02; g.add(dark); const hub = new THREE.Mesh(new THREE.TorusGeometry(0.066, 0.016, 14, 40), black); hub.position.z = 0.13; g.add(hub); const nut = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.066, 0.05, 24, 1, true), black); nut.rotation.x = Math.PI / 2; nut.position.z = 0.12; g.add(nut);
  for (let i = 0; i < 5; i++) for (const s of [-1, 1]) { const a = (i / 5) * Math.PI * 2, L = 0.262, b = new THREE.Mesh(new THREE.BoxGeometry(L, 0.021, 0.03), black); const x0 = 0.07, off = 0.028 * s, a2 = a + 0.09 * s; const ax = Math.cos(a) * x0 - Math.sin(a) * off, ay = Math.sin(a) * x0 + Math.cos(a) * off, bx = Math.cos(a2) * 0.325, by = Math.sin(a2) * 0.325; b.position.set((ax + bx) / 2, (ay + by) / 2, 0.15); b.rotation.z = Math.atan2(by - ay, bx - ax); b.scale.x = Math.hypot(bx - ax, by - ay) / L; g.add(b); }
  return g;
}

export function neumaticos(R, d, low) {
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(32, 16 / 9, 0.05, 400); scene.fog = new THREE.Fog('#b9cde0', 40, 190);
  scene.add(new THREE.HemisphereLight(0xdcebff, 0x6a6a70, 1.7)); const sun = new THREE.DirectionalLight(0xfff1dc, 3.1); sun.position.set(-3.5, 6, 5); sun.castShadow = !low; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 3, bottom: -2 }); scene.add(sun);
  // Cielo con nubes
  const sk = canvas(1024, 512), s = sk.getContext('2d'), sg = s.createLinearGradient(0, 0, 0, 512); sg.addColorStop(0, '#5f97cf'); sg.addColorStop(0.55, '#a9c9e6'); sg.addColorStop(1, '#dbe6ee'); s.fillStyle = sg; s.fillRect(0, 0, 1024, 512);
  for (let i = 0; i < 46; i++) { const x = rnd(i) * 1024, y = 60 + rnd(i, 2) * 330, z = 30 + rnd(i, 3) * 80; for (let j = 0; j < 14; j++) { const X = x + (rnd(i * 20 + j, 4) - 0.5) * z * 4, Y = y + (rnd(i * 20 + j, 5) - 0.5) * z * 0.7, q = z * (0.35 + rnd(i * 20 + j, 6) * 0.5), g = s.createRadialGradient(X, Y, 0, X, Y, q); g.addColorStop(0, 'rgba(255,255,255,.2)'); g.addColorStop(1, 'rgba(255,255,255,0)'); s.fillStyle = g; s.fillRect(X - q, Y - q, 2 * q, 2 * q); } }
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(330, 240), new THREE.MeshBasicMaterial({ map: tex(sk), fog: false })); sky.position.set(0, 100, -150); scene.add(sky);
  // Asfalto, piano y pasto
  const as = canvas(512, 512), a = as.getContext('2d'); a.fillStyle = '#3c3d42'; a.fillRect(0, 0, 512, 512); for (let i = 0; i < 9000; i++) { const v = 35 + rnd(i) * 70; a.fillStyle = `rgba(${v},${v},${v + 4},.5)`; a.fillRect(rnd(i, 2) * 512, rnd(i, 3) * 512, 1.6, 1.6); }
  const at = tex(as, [26, 26]), track = new THREE.Mesh(new THREE.PlaneGeometry(90, 60), new THREE.MeshStandardMaterial({ map: at, roughness: 0.92 })); track.rotation.x = -Math.PI / 2; track.position.set(0, 0, 21); track.receiveShadow = true; scene.add(track);
  const gc = canvas(256, 256), gq = gc.getContext('2d'); gq.fillStyle = '#5d8a3a'; gq.fillRect(0, 0, 256, 256); for (let i = 0; i < 4000; i++) { gq.fillStyle = `rgba(${70 + rnd(i) * 60},${120 + rnd(i, 2) * 50},50,.5)`; gq.fillRect(rnd(i, 3) * 256, rnd(i, 4) * 256, 1.4, 3); }
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(400, 60), new THREE.MeshLambertMaterial({ map: tex(gc, [120, 18]) })); grass.rotation.x = -Math.PI / 2; grass.position.set(0, -0.01, -30); scene.add(grass);
  const kc = canvas(256, 16), kq = kc.getContext('2d'); kq.fillStyle = '#f2f2f2'; kq.fillRect(0, 0, 256, 16); kq.fillStyle = '#d8130c'; kq.fillRect(0, 0, 128, 16); const kerb = new THREE.Mesh(new THREE.PlaneGeometry(90, 0.7), new THREE.MeshLambertMaterial({ map: tex(kc, [30, 1]) })); kerb.rotation.x = -Math.PI / 2; kerb.position.set(0, 0.012, -9.2); scene.add(kerb);
  // Publicidad propia, tribuna, reja y árboles
  const ad = canvas(4096, 128), q = ad.getContext('2d'); q.fillStyle = '#111216'; q.fillRect(0, 0, 4096, 128); let x = 30; const words = [d.place, "CM'S F1", d.title.join(' '), d.country, "CM'S F1"]; for (let i = 0; x < 4000; i++) { if (d.logo) { const h = 80, w = (h * d.logo.width) / d.logo.height; q.drawImage(d.logo, x, 24, w, h); x += w + 24; } x += text(q, words[i % words.length], x, 90, 70, { font: i % 2 ? REG : WIDE, weight: i % 2 ? 700 : 900 }) + 70; }
  const board = new THREE.Mesh(new THREE.PlaneGeometry(40, 0.8), new THREE.MeshLambertMaterial({ map: tex(ad, [1, 1]) })); board.position.set(0, 0.45, -12.5); scene.add(board);
  const rc = canvas(1024, 128), r = rc.getContext('2d'); r.fillStyle = '#d4140e'; r.fillRect(0, 0, 1024, 128); for (let i = 0; i < 3; i++) { text(r, d.title[0], 170 + i * 341, 58, 44, { align: 'center', w: 300 }); text(r, d.title[1] ?? '', 170 + i * 341, 104, 34, { font: REG, weight: 700, align: 'center', w: 300 }); }
  for (const bx of [-13, 11]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(13, 1.6), new THREE.MeshLambertMaterial({ map: tex(rc) })); m.position.set(bx, 1.75, -15); scene.add(m); }
  const pc = canvas(2048, 128), pq = pc.getContext('2d'); pq.fillStyle = '#7d8590'; pq.fillRect(0, 40, 2048, 88); for (let i = 0; i < 1500; i++) { const y = 28 + rnd(i, 2) * 92, X = rnd(i) * 2048; pq.fillStyle = ['#c9443a', '#3a62a8', '#e8e8e8', '#e0b84a', '#444a55', '#87a4c4'][i % 6]; pq.fillRect(X, y, 9, 15); pq.fillStyle = ['#d9a884', '#a8744f', '#edc7a6'][i % 3]; pq.beginPath(); pq.arc(X + 4.5, y - 3, 4.2, 0, 7); pq.fill(); }
  const crowd = new THREE.Mesh(new THREE.PlaneGeometry(64, 2.6), new THREE.MeshLambertMaterial({ map: tex(pc), transparent: true })); crowd.position.set(0, 2, -17); scene.add(crowd);
  const fc = canvas(128, 256), fq = fc.getContext('2d'); fq.strokeStyle = 'rgba(70,78,90,.5)'; fq.lineWidth = 1; for (let i = -256; i < 256; i += 16) { fq.beginPath(); fq.moveTo(i, 0); fq.lineTo(i + 256, 256); fq.moveTo(i + 256, 0); fq.lineTo(i, 256); fq.stroke(); } fq.fillStyle = '#6d747f'; fq.fillRect(0, 0, 6, 256); const fence = new THREE.Mesh(new THREE.PlaneGeometry(80, 4.4), new THREE.MeshBasicMaterial({ map: tex(fc, [26, 1]), transparent: true })); fence.position.set(0, 2.9, -13.5); scene.add(fence);
  const tc = canvas(512, 768), t = tc.getContext('2d'), palm = Math.abs(d.at[0]) < 38.5;
  if (palm) { const g = t.createLinearGradient(232, 0, 282, 0); g.addColorStop(0, '#5b4630'); g.addColorStop(0.5, '#a08058'); g.addColorStop(1, '#5b4630'); t.fillStyle = g; t.beginPath(); t.moveTo(236, 768); t.lineTo(243, 250); t.lineTo(270, 250); t.lineTo(284, 768); t.fill(); for (let i = 0; i < 60; i++) { t.fillStyle = 'rgba(50,36,22,.5)'; t.fillRect(236, 262 + i * 8.6, 48, 2); }
    for (let k = 0; k < 30; k++) { const an = (k / 30) * Math.PI * 2 + rnd(k) * 0.2, L = 190 + rnd(k, 2) * 60, ex = 256 + Math.cos(an) * L, dy = Math.sin(an) * L * 0.62, ey = 232 + dy + 58 + (1 - Math.abs(Math.sin(an))) * 40, mx = 256 + Math.cos(an) * L * 0.55, my = 200 + dy * 0.9 - 40; for (let j = 0; j < 46; j++) { const u = j / 46, v = 1 - u, X = v * v * 256 + 2 * v * u * mx + u * u * ex, Y = v * v * 240 + 2 * v * u * my + u * u * ey, l = 34 * Math.sin(Math.PI * (0.12 + u * 0.84)); t.strokeStyle = `rgb(${26 + rnd(k + j) * 62},${48 + rnd(k, 3) * 40 + rnd(k + j) * 28},${20 + rnd(j) * 22})`; t.lineWidth = 1.7; t.beginPath(); t.moveTo(X, Y); t.lineTo(X + Math.cos(an) * 10 - 9, Y + l); t.moveTo(X, Y); t.lineTo(X + Math.cos(an) * 10 + 9, Y + l * 0.9); t.stroke(); } } }
  else { t.fillStyle = '#54402c'; t.fillRect(240, 480, 32, 288); for (let k = 0; k < 900; k++) { const an = rnd(k) * 7, rr = Math.sqrt(rnd(k, 2)) * 215, X = 256 + Math.cos(an) * rr, Y = 290 + Math.sin(an) * rr * 1.2, li = 1 - (Y - 40) / 620; t.fillStyle = `rgba(${22 + 44 * li * rnd(k, 3)},${46 + 52 * li * (0.6 + 0.4 * rnd(k, 5))},${20 + 16 * li},.85)`; t.beginPath(); t.arc(X, Y, 13 + rnd(k, 4) * 20, 0, 7); t.fill(); } }
  const tt = tex(tc), tm = new THREE.MeshLambertMaterial({ map: tt, transparent: true, alphaTest: 0.35 }); [[-9.5, -16, 9.4], [-4.6, -19, 8.8], [0.2, -23, 8.6], [4.6, -28, 8.6], [10, -33, 9], [-16, -21, 9.6], [15, -22, 9.4], [21, -30, 9]].forEach(([X, z, h]) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(h * 0.667, h), tm); m.position.set(X, h / 2 - 0.1, z); scene.add(m); });

  const W3 = d.tyres.slice(0, 3).map((q2, i) => { const g = wheel(q2); g.position.set((i - 1) * 1.24, 0.503, 0); g.rotation.y = 0.1 * (1 - i); scene.add(g); return g; });
  // Reflejo de cielo en las llantas
  const pm = new THREE.PMREMGenerator(R), env = new THREE.Scene(); env.add(new THREE.Mesh(new THREE.SphereGeometry(10, 16, 12), new THREE.MeshBasicMaterial({ map: tex(sk), side: THREE.BackSide }))); scene.environment = pm.fromScene(env).texture; scene.environmentIntensity = 0.7; pm.dispose();
  const v = new THREE.Vector3();
  return {
    scene, cam, dur: 12.4, moving: (t) => t < 2.9, // las ruedas entran rodando: la sombra las sigue
    frame(t0, D, ui, W, H) {
      const por = W < H, back = sm(1, 2.8, t0), zoom = sm(D - 1.35, D + 0.05, t0); cam.aspect = W / H; cam.fov = por ? 62 : 32;
      const z = lerp(por ? 3.4 : 2.1, por ? 7.3 : 5.5, back) - sm(2.5, D - 1.4, t0) * 0.5; cam.position.set(lerp(lerp(-2.0, 0.35, back), 0, zoom) + (t0 / D - 0.5) * 0.35 * (1 - zoom), lerp(lerp(0.5, 0.62, back), 0.503, zoom), lerp(z, 0.62, zoom));
      cam.lookAt(lerp(lerp(-1.42, 0.0, back), 0, zoom), lerp(lerp(0.6, por ? 1.0 : 0.93, back), 0.503, zoom), 0); cam.updateProjectionMatrix();
      W3.forEach((g, i) => { g.rotation.z = (1 - out(0, 2.9, t0)) * (7 + i) - zoom * 0.7; g.position.x = (i - 1) * 1.24 + (1 - out(0, 2.6, t0)) * (0.9 + i * 0.4); });
      // Carteles sobre cada goma
      d.tyres.slice(0, 3).forEach((q2, i) => {
        const k = out(3 + i * 0.12, 3.6 + i * 0.12, t0) * (1 - sm(D - 1.5, D - 1.15, t0)); if (k <= 0) return; v.set(W3[i].position.x, 1.13, 0).project(cam);
        const w = por ? 300 : 372, h = 138, X = (v.x * 0.5 + 0.5) * W - w / 2, Y = (0.5 - v.y * 0.5) * H - h, sk1 = (1 - k) * 120; ui.save(); ui.globalAlpha = k; ui.beginPath(); ui.moveTo(X + sk1, Y); ui.lineTo(X + w, Y); ui.lineTo(X + w - sk1, Y + h); ui.lineTo(X, Y + h); ui.closePath(); ui.clip(); const g = ui.createLinearGradient(0, Y, 0, Y + h); g.addColorStop(0, '#15152c'); g.addColorStop(1, '#1d1022'); ui.fillStyle = g; ui.fillRect(X, Y, w, h);
        text(ui, q2.name, X + w / 2, Y + 45, 42, { font: REG, weight: 700, color: q2.color, align: 'center', w: w - 40 }); ui.fillStyle = q2.color; ui.fillRect(X + w * 0.16, Y + 57, w * 0.68, 28); text(ui, q2.note, X + w / 2, Y + 79, 22, { align: 'center', w: w * 0.64, color: '#0b0b14' }); text(ui, q2.laps ? `Dura ${q2.laps} vueltas` : "CM'S F1", X + w / 2, Y + 121, 28, { font: REG, weight: 700, align: 'center', w: w - 40 }); ui.restore();
      });
      // Escala de compuestos
      const k = out(2.4, 3, t0) * (1 - sm(D - 1.6, D - 1.2, t0));
      if (k > 0) {
        const w = por ? 980 : 976, h = 146, X = (W - w) / 2, Y = por ? 200 : 46, o = (1 - k) * w * 0.5; ui.save(); ui.beginPath(); ui.moveTo(X + o + 40 * (1 - k), Y); ui.lineTo(X + w - o, Y); ui.lineTo(X + w - o - 40 * (1 - k), Y + h); ui.lineTo(X + o, Y + h); ui.clip(); ui.fillStyle = '#f4f4f6'; ui.fillRect(X, Y, w, 44); text(ui, 'Neumáticos de la carrera', W / 2, Y + 34, 32, { font: WIDE, color: '#0c0c1c', align: 'center', w: w - 60 });
        const g = ui.createLinearGradient(X, 0, X + w, 0); g.addColorStop(0, '#8e0d12'); g.addColorStop(0.42, '#1a1027'); g.addColorStop(0.75, '#16213d'); g.addColorStop(1, '#1f5fa8'); ui.fillStyle = g; ui.fillRect(X, Y + 44, w, h - 44); const cy = Y + 95; text(ui, 'Seco', X + 40, cy + 10, 27, { font: REG, weight: 400 }); text(ui, 'Lluvia', X + w - 40, cy + 10, 27, { font: REG, weight: 400, align: 'right' });
        ui.fillStyle = 'rgba(255,255,255,.35)'; ui.fillRect(X + 170, cy - 4, w - 350, 8); d.tyres.forEach((q2, i) => { const cx = W / 2 + (i - 2) * 122, on = out(3.2 + i * 0.18, 3.6 + i * 0.18, t0); ui.beginPath(); ui.arc(cx, cy, 34, 0, 7); ui.fillStyle = '#0b0b16'; ui.fill(); ui.lineWidth = 7; ui.strokeStyle = on > 0 ? q2.color : '#777'; ui.setLineDash([34, 8]); ui.beginPath(); ui.arc(cx, cy, 31, -1.2 + (1 - on) * 3, 5.1 + (1 - on) * 3); ui.stroke(); ui.setLineDash([]); text(ui, q2.k, cx, cy + 12, 33, { font: REG, weight: 700, align: 'center' }); }); ui.restore();
      }
      const w = 1 - sm(0, 0.3, t0); if (w > 0) { ui.fillStyle = `rgba(0,0,0,${w})`; ui.fillRect(0, 0, W, H); } const e = sm(D - 0.2, D, t0); if (e > 0) { ui.fillStyle = `rgba(10,10,26,${e})`; ui.fillRect(0, 0, W, H); }
    },
  };
}
