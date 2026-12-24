// Maqueta del circuito: ciudad blanca con edificios, calles, agua y relieve reales (public/previa/mapas/<slug>.json, se arman con
// scripts/previa-3d). La cámara baja desde el horizonte y va girando mientras se marcan sectores, DRS, detección y curvas.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BLACK, REG, WIDE, canvas, clamp, lerp, out, pixel, sm, text, win } from './util';

const EX = 1.7; // el relieve se exagera un poco para que se note
const undo = (a, from = 0) => { const p = []; let x = 0, y = 0; for (let i = from; i < a.length; i += 2) { x += a[i]; y += a[i + 1]; p.push([x, y]); } return p; };

/** Circuitos sin maqueta (los inventados): el trazado de la página en un parque, con manzanas alrededor */
export function maquetaDe(pts, lengthM, isla = false) {
  let L = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; L += Math.hypot(b[0] - a[0], b[1] - a[1]); }
  const k = lengthM / L, xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const P = pts.map(([x, y]) => [(x - cx) * k, -(y - cy) * k]), R = 2400, b = [], roads = [];
  const near = (x, y) => { let m = 1e9; for (const p of P) m = Math.min(m, Math.hypot(p[0] - x, p[1] - y)); return m; };
  // Contorno convexo del trazado, agrandado: el parque (o la isla)
  const so = [...P].sort((p, q) => p[0] - q[0] || p[1] - q[1]), half = (a) => { const h = []; for (const p of a) { while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (p[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (p[0] - h.at(-2)[0]) <= 0) h.pop(); h.push(p); } return h.slice(0, -1); };
  const hull = [...half(so), ...half(so.reverse())].map(([x, y]) => { const l = Math.hypot(x, y) || 1; return [Math.round(x + (x / l) * 130), Math.round(y + (y / l) * 130)]; });
  const inside = (x, y) => { let c = false; for (let i = 0, j = hull.length - 1; i < hull.length; j = i++) if ((hull[i][1] > y) !== (hull[j][1] > y) && x < ((hull[j][0] - hull[i][0]) * (y - hull[i][1])) / (hull[j][1] - hull[i][1]) + hull[i][0]) c = !c; return c; };
  const rnd = (a, c) => { const v = Math.sin(a * 12.9898 + c * 78.233) * 43758.5; return v - Math.floor(v); };
  if (!isla) for (let x = -R; x < R; x += 110) for (let y = -R; y < R; y += 80) {
    if (inside(x + 50, y + 35) || near(x + 50, y + 35) < 90 || (rnd(x, y) < Math.hypot(x, y) / 9000)) continue;
    for (let q = 0; q < 3; q++) { const w = 22 + rnd(x + q, y) * 8, X = x + 6 + q * 32, h = 6 + rnd(x, y + q) ** 5 * 60; if (rnd(x + q * 3, y + 9) > 0.18) b.push([Math.round(h), Math.round(X), y + 8, Math.round(w), 0, 0, 54, -Math.round(w), 0]); }
  }
  if (!isla) for (let v = -R; v < R; v += 110) roads.push([6, v - 5, -R, 0, 2 * R]); if (!isla) for (let v = -R; v < R; v += 80) roads.push([6, -R, v - 2, 2 * R, 0]);
  const g = []; hull.forEach((p, i) => { const o = i ? hull[i - 1] : [0, 0]; g.push(p[0] - o[0], p[1] - o[1]); });
  return { R, n: 2, len: lengthM, climb: null, invent: true, track: P.flatMap(([x, y]) => [x * 10, y * 10]), tz: P.map(() => 0), elev: [0, 0, 0, 0], water: isla ? [[[-R, -R, 2 * R, 0, 0, 2 * R, -2 * R, 0], g]] : [], green: [[g]], wood: [], roads, b };
}

export function circuito(R, d, low) {
  const M = d.mapa, scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(34, 16 / 9, 20, 60000), Rm = M.R, N = M.n;
  const fogC = new THREE.Color('#8f9094'); scene.background = fogC.clone(); scene.fog = new THREE.Fog(fogC, 4200, 15000);
  scene.add(new THREE.HemisphereLight(0xffffff, 0xa4a8b2, 1.7)); const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(-2600, 3600, 1500); scene.add(sun);
  const E = M.elev, hAt = (x, y) => { const X = clamp(((x + Rm) / (2 * Rm)) * (N - 1), 0, N - 1.001), Y = clamp(((y + Rm) / (2 * Rm)) * (N - 1), 0, N - 1.001), i = Math.floor(X), j = Math.floor(Y), a = X - i, b = Y - j, e = (p, q) => E[(j + q) * N + i + p]; return ((e(0, 0) * (1 - a) + e(1, 0) * a) * (1 - b) + (e(0, 1) * (1 - a) + e(1, 1) * a) * b) * EX; };
  // ── Piso pintado: suelo, verde, agua, calles y borde de la pista
  const TX = low ? 2048 : 4096, tc = canvas(TX, TX), c = tc.getContext('2d'), s = TX / (2 * Rm), X = (x) => (x + Rm) * s, Y = (y) => (Rm - y) * s;
  c.fillStyle = '#c6c7ca'; c.fillRect(0, 0, TX, TX);
  const poly = (rs) => { c.beginPath(); for (const r of rs) { undo(r).forEach(([x, y], i) => (i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y)))); c.closePath(); } };
  for (const p of M.green) { poly(p); c.fillStyle = '#4f8f2f'; c.fill('evenodd'); }
  c.save(); c.globalAlpha = 0.5; for (const p of M.wood) { poly(p); c.fillStyle = '#2e6a20'; c.fill('evenodd'); } c.restore();
  // Vetas para que el pasto no sea liso
  c.save(); c.globalCompositeOperation = 'overlay'; for (let i = 0; i < 240; i++) { const r = (k) => { const v = Math.sin(i * 17.3 + k * 91.1) * 9341.7; return v - Math.floor(v); }; const x = r(1) * TX, y = r(2) * TX, z = (0.03 + r(3) * 0.08) * TX, g = c.createRadialGradient(x, y, 0, x, y, z); const w = i % 2; g.addColorStop(0, w ? 'rgba(255,255,220,.16)' : 'rgba(0,20,0,.18)'); g.addColorStop(1, 'rgba(128,128,128,0)'); c.fillStyle = g; c.fillRect(x - z, y - z, 2 * z, 2 * z); } c.restore();
  c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = '#8e8f98';
  for (const r of M.roads) { c.lineWidth = Math.max(1.2, r[0] * 1.25 * s); c.beginPath(); undo(r, 1).forEach(([x, y], i) => (i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y)))); c.stroke(); }
  for (const p of M.water) { poly(p); c.fillStyle = '#1f8fd0'; c.fill('evenodd'); c.strokeStyle = '#e6ecef'; c.lineWidth = 3 * s; if (M.invent) poly([p[1]]); c.stroke(); }
  const T = []; for (let i = 0; i < M.track.length; i += 2) T.push([M.track[i] / 10, M.track[i + 1] / 10]); const n = T.length;
  c.beginPath(); T.forEach(([x, y], i) => (i ? c.lineTo(X(x), Y(y)) : c.moveTo(X(x), Y(y)))); c.closePath(); c.strokeStyle = '#a9835d'; c.lineWidth = 36 * s; c.stroke();
  const gt = new THREE.CanvasTexture(tc); gt.colorSpace = THREE.SRGBColorSpace; gt.anisotropy = Math.min(8, R.capabilities.getMaxAnisotropy());
  const ax = [-9 * Rm, -4 * Rm, -1.8 * Rm]; const K = Math.max(N, 9); for (let i = 0; i < K; i++) ax.push(-Rm + (2 * Rm * i) / (K - 1)); ax.push(1.8 * Rm, 4 * Rm, 9 * Rm);
  const m = ax.length, pos = [], uv = [], ix = []; for (const y of ax) for (const x of ax) { pos.push(x, hAt(clamp(x, -Rm, Rm), clamp(y, -Rm, Rm)), -y); uv.push(clamp((x + Rm) / (2 * Rm), 0.0005, 0.9995), clamp((y + Rm) / (2 * Rm), 0.0005, 0.9995)); }
  for (let j = 0; j < m - 1; j++) for (let i = 0; i < m - 1; i++) { const a = j * m + i; ix.push(a, a + 1, a + m, a + 1, a + m + 1, a + m); }
  const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); gg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); gg.setIndex(ix); gg.computeVertexNormals();
  const ground = new THREE.Mesh(gg, new THREE.MeshLambertMaterial({ map: gt })); ground.receiveShadow = true; scene.add(ground);
  // ── Edificios: una sola malla
  const bp = [], bn = [], bc = []; const cap = low ? 2600 : M.b.length, V = new THREE.Vector2();
  const st = Math.max(1, M.b.length / cap); for (let bi = 0; bi < M.b.length; bi += st) { const q = M.b[Math.floor(bi)];
    let p = undo(q, 1); if (p.length < 3) continue; let A = 0; p.forEach((a, i) => { const b = p[(i + 1) % p.length]; A += a[0] * b[1] - b[0] * a[1]; }); if (A < 0) p = p.reverse();
    const g0 = Math.min(...p.map(([x, y]) => hAt(x, y))), y0 = g0 - 4, y1 = g0 + q[0] * 1.25, tone = 0.9 + 0.1 * Math.abs(Math.sin(p[0][0] * 3.1 + p[0][1]));
    p.forEach((a, i) => { const b = p[(i + 1) % p.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = dy / l, ny = -dx / l; bp.push(a[0], y0, -a[1], b[0], y0, -b[1], b[0], y1, -b[1], a[0], y0, -a[1], b[0], y1, -b[1], a[0], y1, -a[1]); for (let k = 0; k < 6; k++) { bn.push(nx, 0, -ny); const t = tone * (k === 2 || k > 3 ? 1 : 0.72); bc.push(t, t, t); } });
    let tri = []; try { tri = THREE.ShapeUtils.triangulateShape(p.map(([x, y]) => new THREE.Vector2(x, y)), []); } catch { /* sin techo */ }
    for (const f of tri) for (const v of f) { bp.push(p[v][0], y1, -p[v][1]); bn.push(0, 1, 0); bc.push(tone, tone, tone); }
  }
  if (bp.length) { const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3)); G.setAttribute('normal', new THREE.Float32BufferAttribute(bn, 3)); G.setAttribute('color', new THREE.Float32BufferAttribute(bc, 3)); const B = new THREE.Mesh(G, new THREE.MeshLambertMaterial({ color: 0xf6f5f2, vertexColors: true, side: THREE.DoubleSide })); B.castShadow = B.receiveShadow = true; scene.add(B); }
  // ── Bosque: copitas sueltas
  const trees = []; for (const p of M.wood) { const r = undo(p[0]), xs = r.map((a) => a[0]), ys = r.map((a) => a[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), k = Math.min(500, ((x1 - x0) * (y1 - y0)) / 1100); for (let i = 0; i < k && trees.length < (low ? 1500 : 4500); i++) { const u = Math.sin(i * 12.99 + x0) * 43758.5, v = Math.sin(i * 78.23 + y0) * 12543.1, x = x0 + (u - Math.floor(u)) * (x1 - x0), y = y0 + (v - Math.floor(v)) * (y1 - y0); let q = false; for (let a = 0, b = r.length - 1; a < r.length; b = a++) if ((r[a][1] > y) !== (r[b][1] > y) && x < ((r[b][0] - r[a][0]) * (y - r[a][1])) / (r[b][1] - r[a][1]) + r[a][0]) q = !q; if (q && !T.some((t) => Math.abs(t[0] - x) < 28 && Math.abs(t[1] - y) < 28)) trees.push([x, y]); } }
  if (trees.length) { const I = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: 0x3f7a2c }), trees.length), o = new THREE.Object3D(); trees.forEach(([x, y], i) => { const z = 7 + ((i * 7919) % 6); o.position.set(x, hAt(x, y) + z * 0.7, -y); o.scale.set(z, z * 1.15, z); o.updateMatrix(); I.setMatrixAt(i, o.matrix); }); I.castShadow = true; scene.add(I); }
  // ── Pista
  const tz = T.map(([x, y], i) => Math.max(M.tz[i] / 10 * EX, hAt(x, y)) + 5), nor = T.map((_, i) => { const a = T[(i + n - 1) % n], b = T[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]; });
  const ribbon = (w, lift, wall = 0) => { const p = [], f = [], v = [], I = []; for (let i = 0; i <= n; i++) { const k = i % n, [x, y] = T[k], [a, b] = nor[k], z = tz[k] + lift; if (wall) p.push(x, z - 6, -y, x, z + wall, -y); else p.push(x + a * w, z, -(y + b * w), x - a * w, z, -(y - b * w)); f.push(i / n, i / n); v.push(0, 1); if (i < n) { const q = i * 2; I.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); } } const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); G.setAttribute('f', new THREE.Float32BufferAttribute(f, 1)); G.setAttribute('v', new THREE.Float32BufferAttribute(v, 1)); G.setIndex(I); return G; };
  const Z = 9, U = { zone: { value: Array.from({ length: Z }, () => new THREE.Vector3(0, 0, 0)) }, col: { value: Array.from({ length: Z }, () => new THREE.Color()) } };
  const road = new THREE.Mesh(ribbon(11, 0), new THREE.ShaderMaterial({ side: THREE.DoubleSide, uniforms: U, vertexShader: 'attribute float f,v;varying float F,V;void main(){F=f;V=v;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: `uniform vec3 zone[${Z}];uniform vec3 col[${Z}];varying float F,V;void main(){vec3 c=mix(vec3(.010,.010,.022),vec3(.05,.045,.06),smoothstep(.38,.5,abs(V-.5)));for(int i=0;i<${Z};i++){vec3 z=zone[i];float a=z.x,b=z.y;float in1=b>=a?step(a,F)*step(F,b):max(step(a,F),step(F,b));c=mix(c,col[i],in1*z.z);}gl_FragColor=vec4(c,1.);\n#include <colorspace_fragment>\n}` })); road.renderOrder = 2; scene.add(road);
  const wallM = new THREE.ShaderMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false, uniforms: { a: { value: 0 } }, vertexShader: 'attribute float f,v;varying float V;void main(){V=v;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: 'uniform float a;varying float V;void main(){gl_FragColor=vec4(1.,.12,.05,a*(1.-V*.85));\n#include <colorspace_fragment>\n}' }), wall = new THREE.Mesh(ribbon(0, 0, 46), wallM); scene.add(wall);
  // ── Curvas, rectas y sectores
  const cur = T.map((_, i) => { let a = 0; for (let k = -4; k < 4; k++) { const p = T[(i + k - 1 + n) % n], q = T[(i + k + n) % n], r = T[(i + k + 1 + n) % n]; let x = Math.atan2(r[1] - q[1], r[0] - q[0]) - Math.atan2(q[1] - p[1], q[0] - p[0]); while (x > Math.PI) x -= 2 * Math.PI; while (x < -Math.PI) x += 2 * Math.PI; a += x; } return a; });
  const pk = []; for (let i = 0; i < n; i++) { const v = Math.abs(cur[i]); if (v > 0.16 && v >= Math.abs(cur[(i + 1) % n]) && v > Math.abs(cur[(i + n - 1) % n])) pk.push(i); }
  pk.sort((a, b) => Math.abs(cur[b]) - Math.abs(cur[a])); const turns = []; for (const i of pk) { if (turns.length >= (d.turns || 15)) break; if (turns.every((j) => Math.min(Math.abs(i - j), n - Math.abs(i - j)) > 5)) turns.push(i); } turns.sort((a, b) => a - b);
  // Las zonas de la base son aproximadas (los mismos % en casi todos): se marcan las rectas más largas, tantas como zonas haya
  const straights = turns.map((a, k) => { const b = turns[(k + 1) % turns.length]; return { a: (a + 6) % n, b: (b - 3 + n) % n, l: (b - a + n) % n }; }).sort((a, b) => b.l - a.l).slice(0, Math.max(0, Math.min(4, d.drs ?? 2)));
  const [s1, s2] = [d.sectors?.[0] ?? 0.33, (d.sectors?.[0] ?? 0.33) + (d.sectors?.[1] ?? 0.35)], SC = ['#ff1408', '#25a5e8', '#ffe11a'];
  // Tamaño y dirección larga del trazado, para encuadrarlo acostado
  let cx = 0, cy = 0; const bx = [Math.min(...T.map((p) => p[0])), Math.max(...T.map((p) => p[0]))], by = [Math.min(...T.map((p) => p[1])), Math.max(...T.map((p) => p[1]))]; cx = (bx[0] + bx[1]) / 2; cy = (by[0] + by[1]) / 2;
  let sxx = 0, syy = 0, sxy = 0; for (const [x, y] of T) { sxx += (x - cx) ** 2; syy += (y - cy) ** 2; sxy += (x - cx) * (y - cy); } const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const ext = (a) => { let m = 0; for (const [x, y] of T) m = Math.max(m, Math.abs((x - cx) * Math.cos(a) + (y - cy) * Math.sin(a))); return m; }, long = ext(th), wide = ext(th + Math.PI / 2), cz = tz.reduce((a, b) => a + b, 0) / n;
  // ── Carteles
  const sprites = []; const sprite = (cv, h, x, y, z, o = {}) => { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; const q = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthTest: false, fog: false, opacity: 0, ...o })); q.position.set(x, z, -y); q.userData = { h, r: cv.width / cv.height }; q.center.set(0.5, 0); q.renderOrder = 10; scene.add(q); sprites.push(q); return q; };
  const tag = (t, col, px = 5) => { const p = pixel(t, col, px), k = canvas(p.width + 46, p.height + 20), q = k.getContext('2d'); q.fillStyle = 'rgba(8,8,26,.92)'; q.fillRect(0, 0, k.width, k.height); q.drawImage(p, 24, 12); return k; };
  const away = (i, k = 120) => { const [x, y] = T[i % n], l = Math.hypot(x - cx, y - cy) || 1; return [x + ((x - cx) / l) * k, y + ((y - cy) / l) * k, tz[i % n] + 60]; };
  const secs = [s1 / 2, (s1 + s2) / 2, (s2 + 1) / 2].map((f, i) => sprite(tag(`Sector ${i + 1}`, SC[i]), 0.052, ...away(Math.round(f * n), 90)));
  const drsT = straights.length ? sprite(tag(straights.length > 1 ? 'Zonas de DRS' : 'Zona de DRS', '#ff1f12'), 0.054, ...away(Math.round((straights[0].a + ((straights[0].b - straights[0].a + n) % n) / 2) % n), 110)) : null;
  const det = straights.length ? (straights[0].a - 14 + n) % n : null, detT = det != null ? sprite(tag('Detección de DRS', '#26ff45'), 0.05, ...away(det, -260)) : null;
  const ringC = canvas(128, 128), rq = ringC.getContext('2d'); for (const [r, a] of [[60, 0.4], [44, 0.75], [26, 1]]) { rq.beginPath(); rq.arc(64, 64, r, 0, 7); rq.fillStyle = `rgba(40,255,70,${a})`; rq.fill(); } const detR = det != null ? new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(ringC), transparent: true, depthTest: false, fog: false })) : null; if (detR) { detR.rotation.x = -Math.PI / 2; detR.position.set(T[det][0], tz[det] + 4, -T[det][1]); detR.renderOrder = 9; scene.add(detR); }
  const nums = turns.map((i, k) => { const q = canvas(96, 116), z = q.getContext('2d'); z.fillStyle = '#f0140c'; z.fillRect(4, 0, 88, 88); z.fillRect(46, 88, 4, 28); text(z, String(k + 1), 48, 66, 58, { align: 'center', w: 74 }); return sprite(q, 0.066, ...away(i, 45)); });
  const flag = canvas(64, 64), fq = flag.getContext('2d'); for (let i = 0; i < 16; i++) { fq.fillStyle = (i + (i >> 2)) % 2 ? '#fff' : '#111'; fq.fillRect((i % 4) * 16, (i >> 2) * 16, 16, 16); } const start = sprite(flag, 0.022, T[0][0], T[0][1], tz[0] + 4, { opacity: 1 });
  // Cartel gigante del horizonte
  const bw = canvas(4096, 420), w = bw.getContext('2d'); w.fillStyle = '#4b4c51'; w.fillRect(0, 0, 4096, 420); w.fillStyle = 'rgba(255,255,255,.6)'; w.fillRect(0, 24, 4096, 3); w.fillRect(0, 396, 4096, 3);
  for (let i = 0; i < 2; i++) { const o = i * 2048; text(w, d.place, o + 30, 290, 270, { font: WIDE, w: 1240, color: '#f2f2f2' }); text(w, d.coords[0], o + 1330, 160, 92, { font: REG, weight: 700, w: 330, color: '#f2f2f2' }); text(w, d.coords[1], o + 1690, 160, 92, { font: REG, weight: 700, w: 330, color: '#f2f2f2' }); text(w, d.country, o + 1330, 272, 92, { font: WIDE, w: 690, color: '#f2f2f2' }); text(w, `${d.round}  ·  ${d.kicker}`, o + 36, 366, 36, { font: REG, weight: 700, w: 1240, color: '#d9d9dc' }); }
  const bt = new THREE.CanvasTexture(bw); bt.colorSpace = THREE.SRGBColorSpace; bt.wrapS = THREE.RepeatWrapping; bt.repeat.x = -1; const ban = new THREE.Mesh(new THREE.CylinderGeometry(9500, 9500, 1000, 72, 1, true, 0, Math.PI * 2), new THREE.MeshBasicMaterial({ map: bt, side: THREE.BackSide, fog: false, transparent: true })); ban.position.set(cx, 1150, -cy); ban.renderOrder = 1; scene.add(ban);
  if (!low) { sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); const q = sun.shadow.camera; q.left = q.bottom = -2700; q.right = q.top = 2700; q.near = 100; q.far = 9000; sun.shadow.bias = -0.0006; sun.shadow.normalBias = 3; }

  const facts = [
    [['Vueltas', d.laps], ['Largo', d.km ? `${d.km} km` : null], [M.climb != null ? 'Desnivel' : 'Curvas', M.climb != null ? `${Math.round(M.climb)} m` : d.turns]],
    d.winners,
    d.data,
  ].map((f) => (f ?? []).filter(([, v]) => v != null && v !== '')).filter((f) => f.length);
  const tgt = new THREE.Vector3(), pr = new THREE.Vector3();
  return {
    scene, cam, dur: 21.9, shadowOnce: !low,
    frame(t, D, ui, W, H) {
      const q = D / 21.9, u = t / q, asp = W / H, por = asp < 1; cam.aspect = asp; cam.fov = por ? 46 : 34;
      const a = sm(0, 3.4, u) * (1 - sm(20.1, 21.9, u)), el = lerp(lerp(5, 27, sm(0, 3.6, u)), 43, sm(3, 19, u)) * rad(a, u) , hf = Math.tan((cam.fov / 2) * Math.PI / 180);
      const fit = por ? Math.max((wide * 1.25 + 60) / (hf * asp), (long * 0.95) / hf) : Math.max((long * 1.16) / (hf * asp), (wide * 1.0 + 200) / hf), dist = fit * lerp(1.75, 1, sm(0, 3.4, u)) * lerp(1.06, 0.97, sm(3, 19, u)) * (1 + 0.25 * sm(20.1, 21.9, u));
      const az = (por ? Math.PI / 2 : 0) + th + lerp(-0.42, 0.5, u / 21.9) * (por ? 0.5 : 1), E1 = (el * Math.PI) / 180; // az: mirada perpendicular al lado largo
      tgt.set(cx, cz - (por ? 0 : dist * hf * 0.11 * a), -cy);
      cam.position.set(cx + Math.sin(az + 0) * Math.cos(E1) * dist, cz + Math.sin(E1) * dist + 40, -cy + Math.cos(az) * Math.cos(E1) * dist);
      const lk = tgt.clone(); lk.y += (1 - a) * dist * 0.1; cam.lookAt(lk); cam.updateProjectionMatrix();
      ban.rotation.y = az + 2.2 + u * 0.01; ban.material.opacity = 1 - a * 0.999; ban.visible = a < 0.98;
      const wh = 1 - sm(0, 0.9, u); scene.fog.near = lerp(7000, 3600, a) + dist * 0.4; scene.fog.far = 15000 + dist * 0.6;
      // Fases
      const zn = U.zone.value, cl = U.col.value; zn.forEach((z) => z.set(0, 0, 0));
      const S = win(3, 8, u, 0.35); if (S > 0) [[0, s1], [s1, s2], [s2, 0.9999]].forEach(([x, y], i) => { zn[i].set(x, x + (y - x) * out(3 + i * 0.35, 3.9 + i * 0.35, u), S); cl[i].set(SC[i]); });
      secs.forEach((x, i) => { x.material.opacity = win(3.3 + i * 0.35, 8, u, 0.3); });
      const DR = win(8.4, 12.6, u, 0.35); if (DR > 0) straights.forEach((z, i) => { const l = ((z.b - z.a + n) % n) / n, k = out(8.4, 9.6, u); let e = z.a / n + l * k; if (e > 1) e -= 1; zn[3 + i].set(z.a / n, e, DR); cl[3 + i].set('#ff1408'); });
      if (drsT) drsT.material.opacity = win(8.7, 12.6, u, 0.3); if (detT) detT.material.opacity = win(13, 16.4, u, 0.3);
      if (detR) { const k = win(12.8, 16.4, u, 0.3); detR.visible = k > 0; detR.material.opacity = k * (0.75 + 0.25 * Math.sin(u * 7)); detR.scale.setScalar(dist * 0.06 * (1 + 0.25 * ((u * 1.2) % 1))); }
      wallM.uniforms.a.value = win(16.7, 19, u, 0.5) * 0.85; wall.visible = wallM.uniforms.a.value > 0;
      nums.forEach((x, i) => { x.material.opacity = sm(16.9 + i * 0.05, 17.15 + i * 0.05, u); });
      start.material.opacity = a;
      for (const x of sprites) { x.visible = x.material.opacity > 0.01; const z = x.userData.h * cam.position.distanceTo(x.position) * 2 * hf * (por ? 0.62 : 1); x.scale.set(z * x.userData.r, z, 1); if (x === start) continue; const e = pr.copy(x.position).project(cam).x, w = (z * x.userData.r) / (cam.position.distanceTo(x.position) * hf * asp); x.center.x = Math.max(1 - (0.97 - e) / w, Math.min((e + 0.97) / w, 0.5)); } // que no se corten en el borde
      // Placa de abajo
      const L = out(3.1, 3.8, u) * (1 - sm(19.6, 20.2, u));
      if (L > 0) {
        const w0 = por ? 1000 : 1360, h0 = 172, x0 = (W - w0) / 2, y0 = por ? H * 0.72 : 846, hh = 50; ui.save(); ui.beginPath(); ui.rect(x0, y0, w0 * L, h0); ui.clip();
        const g = ui.createLinearGradient(0, y0, 0, y0 + h0); g.addColorStop(0, '#0d0d22'); g.addColorStop(1, '#2b0714'); ui.globalAlpha = 0.95; ui.fillStyle = g; ui.fillRect(x0, y0, w0, h0); ui.globalAlpha = 1; ui.fillStyle = '#0a0a1c'; ui.fillRect(x0, y0, w0, hh);
        const A = text(ui, d.round, x0 + 98, y0 + 37, 34, { font: REG, weight: 700 }), B = text(ui, `| ${d.place === d.country ? d.place : `${d.place}, ${d.country}`}`, x0 + 98 + A + 16, y0 + 37, 34, { font: REG, weight: 400, w: w0 - A - 330 });
        let e = x0 + 98 + A + B + 34; if (d.flag) { ui.drawImage(d.flag, e, y0 + 11, 44, 29); e += 62; }
        ui.fillStyle = '#ff0f05'; for (const o of [0, 26]) { ui.beginPath(); ui.moveTo(x0 + 16 + o, y0 + hh); ui.lineTo(x0 + 50 + o, y0); ui.lineTo(x0 + 66 + o, y0); ui.lineTo(x0 + 32 + o, y0 + hh); ui.fill(); } ui.beginPath(); ui.moveTo(e, y0 + hh - 6); ui.lineTo(e + 28, y0 + 6); ui.lineTo(x0 + w0, y0 + 6); ui.lineTo(x0 + w0, y0 + hh - 6); ui.fill(); ui.fillStyle = '#0a0a1c'; ui.fillRect(e, y0 + 24, w0, 3);
        const span = 16.2 / facts.length; facts.forEach((f, j) => {
          const t0 = 3.6 + j * span, k = win(t0, j === facts.length - 1 ? 99 : t0 + span, u, 0.35); if (k <= 0) return; const cw = (w0 - 90) / f.length; ui.save(); ui.beginPath(); ui.rect(x0, y0 + hh, w0, h0 - hh); ui.clip(); const dy = (1 - sm(t0, t0 + 0.35, u)) * 60 - sm(t0 + span - 0.35, t0 + span, u) * (j === facts.length - 1 ? 0 : 60);
          f.forEach(([a1, b1], i) => { const X0 = x0 + 58 + i * cw; if (i) { ui.fillStyle = 'rgba(255,255,255,.16)'; ui.fillRect(X0 - 28, y0 + hh + 24, 2, 76); } text(ui, a1, X0, y0 + hh + 44 + dy, 25, { font: REG, weight: 400, w: cw - 40, a: k }); text(ui, b1, X0, y0 + hh + 94 + dy, 44, { font: REG, weight: 700, w: cw - 44, up: !/ de |[a-z]/.test(String(b1)) || typeof b1 === 'number', a: k }); }); ui.restore(); });
        ui.restore();
      }
      if (!M.invent) text(ui, 'Mapa © colaboradores de OpenStreetMap · Overture Maps', W - 16, H - 14, por ? 20 : 17, { font: REG, weight: 400, align: 'right', up: false, a: 0.7, color: '#fff', shadow: 0.8 });
      if (wh > 0) { ui.fillStyle = `rgba(255,255,255,${wh})`; ui.fillRect(0, 0, W, H); } const bl = sm(21.55, 21.9, u); if (bl > 0) { ui.fillStyle = `rgba(0,0,0,${bl})`; ui.fillRect(0, 0, W, H); }
    },
  };
  function rad(a, u) { return u > 19 ? lerp(0.12, 1, a) : 1; }
}
