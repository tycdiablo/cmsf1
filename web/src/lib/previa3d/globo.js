// El globo: arranca rojo y de puntos, toma color, recorre las fechas del calendario por región y termina en la sede.
import * as THREE from 'three';
import { BLACK, REG, WIDE, canvas, clamp, lerp, out, pixel, sm, text, win } from './util';

const rad = Math.PI / 180;
const vec = (lat, lon, r = 1) => { const f = (lon + 180) * rad, c = Math.cos(lat * rad); return new THREE.Vector3(-Math.cos(f) * c, Math.sin(lat * rad), Math.sin(f) * c).multiplyScalar(r); };
/** [región, centro (lat, lon)] según dónde queda el circuito */
const REG_AT = { asia: [14, 122], medio: [22, 42], europa: [40, 14], america: [14, -78] };
const region = ([la, lo]) => (lo < -25 ? 'america' : lo > 60 ? 'asia' : lo > 34 && la < 43 ? 'medio' : 'europa');

export function globo(R, d) {
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(30, 16 / 9, 0.1, 60); scene.background = new THREE.Color('#000004');
  const L = new THREE.TextureLoader(), map = L.load('/previa/tierra.webp'), sea = L.load('/previa/mar.webp');
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const mat = new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, sea: { value: sea }, k: { value: 0 }, fl: { value: 1 } },
    vertexShader: 'varying vec2 u;varying vec3 n;varying vec3 v;void main(){u=uv;n=normalize(normalMatrix*normal);vec4 p=modelViewMatrix*vec4(position,1.);v=normalize(-p.xyz);gl_Position=projectionMatrix*p;}',
    fragmentShader: `uniform sampler2D map,sea;uniform float k,fl;varying vec2 u;varying vec3 n,v;
      float ln(float a,float st,float w){float f=abs(fract(a/st-.5)-.5)*st;float e=fwidth(a);return 1.-smoothstep(w*e,(w+1.)*e,f);}
      void main(){float lon=u.x*360.,lat=u.y*180.-90.;float f=max(dot(n,v),0.);float s=smoothstep(.35,.65,texture2D(sea,u).r);
        vec3 land=texture2D(map,u).rgb;land=mix(vec3(dot(land,vec3(.3,.59,.11))),land,1.25);
        vec3 oc=mix(vec3(.001,.008,.045),vec3(.006,.085,.23),smoothstep(-.35,.95,n.y*.75+f*.65));oc+=vec3(.0,.055,.10)*pow(f,3.);
        vec3 c=mix(land*(.22+.72*f),oc,s);
        float gl=max(ln(lon,15.,.35),ln(lat,15.,.35))*step(abs(lat),82.);
        vec2 q=vec2((fract(lon/15.-.5)-.5)*15.*cos(radians(lat)),(fract(lat/15.-.5)-.5)*15.);float dt=1.-smoothstep(.55,.85,length(q));dt*=step(abs(lat),80.);
        c=mix(c,vec3(.75,.88,1.),gl*.26);c=mix(c,vec3(1.),dt*.85);
        c+=vec3(.10,.38,1.)*pow(1.-f,3.)*.8;
        float scan=step(.5,fract(lat*.8));vec3 rd=mix(vec3(.30,.0,.0),vec3(.62,.06,.04),(1.-s)*scan);rd=mix(rd,vec3(1.,.50,.46),max(gl*.08,dt));rd+=vec3(.8,.12,.08)*pow(1.-f,2.)*.5;
        float w=smoothstep(0.,.18,k*1.3-(.5-.5*n.x));c=mix(rd,c,w);
        c=mix(c,vec3(1.),fl);gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
      }`,
  });
  const g = new THREE.Group(), ball = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), mat); g.add(ball); scene.add(g);
  const sprite = (paint, s, w = 256, h = w, o = {}) => { const c = canvas(w, h); paint(c.getContext('2d'), w, h); const x = new THREE.CanvasTexture(c); x.colorSpace = THREE.SRGBColorSpace; const m = new THREE.Sprite(new THREE.SpriteMaterial({ map: x, transparent: true, depthWrite: false, ...o })); m.scale.set(s, (s * h) / w, 1); return m; };
  const halo = sprite((c, w) => { const r = c.createRadialGradient(w / 2, w / 2, w * 0.27, w / 2, w / 2, w / 2); r.addColorStop(0, 'rgba(24,64,255,.85)'); r.addColorStop(0.3, 'rgba(16,40,220,.3)'); r.addColorStop(1, 'rgba(10,20,140,0)'); c.fillStyle = r; c.fillRect(0, 0, w, w); }, 3.6, 512, 512, { blending: THREE.AdditiveBlending });
  halo.renderOrder = -2; scene.add(halo);
  // Piso con el nombre alrededor y paredón del fondo
  const ring = canvas(1024, 1024), r = ring.getContext('2d'); r.translate(512, 512);
  const lg = r.createRadialGradient(0, 0, 60, 0, 0, 512); lg.addColorStop(0, '#5a7fae'); lg.addColorStop(0.45, '#1f2c40'); lg.addColorStop(0.8, '#0a0e16'); lg.addColorStop(1, '#000004'); r.fillStyle = lg; r.fillRect(-512, -512, 1024, 1024);
  const around = (s, rr, z, a, n) => { r.font = `900 ${z}px ${WIDE}`; r.fillStyle = `rgba(200,220,255,${a})`; r.textAlign = 'center'; const st = String(s).toUpperCase(); let w = 0; for (const ch of st) w += r.measureText(ch).width; for (let k = 0; k < n; k++) { let an = (k / n) * Math.PI * 2; for (const ch of st) { const cw = r.measureText(ch).width; an += cw / 2 / rr; r.save(); r.rotate(an); r.fillText(ch, 0, -rr); r.restore(); an += cw / 2 / rr; } } };
  const fit = (s, rr, z) => Math.max(1, Math.min(4, Math.floor((Math.PI * 2 * rr) / (String(s).length * z * 0.95 + z))));
  around(d.place, 330, 62, 0.34, fit(d.place, 330, 62)); around(d.country, 430, 44, 0.22, fit(d.country, 430, 44)); around(d.coords[2], 270, 26, 0.3, fit(d.coords[2], 270, 26));
  const ft = new THREE.CanvasTexture(ring); ft.colorSpace = THREE.SRGBColorSpace; ft.anisotropy = 8;
  const floor = new THREE.Mesh(new THREE.CircleGeometry(4.2, 64), new THREE.MeshBasicMaterial({ map: ft, transparent: true })); floor.rotation.x = -Math.PI / 2; floor.position.y = -1.12; scene.add(floor);
  const wall = canvas(4096, 512), w2 = wall.getContext('2d'); w2.fillStyle = '#000005'; w2.fillRect(0, 0, 4096, 512);
  for (let i = 0; i < 4; i++) { const x = i * 1024; text(w2, d.place, x + 20, 210, 190, { font: WIDE, color: '#0a0d44', w: 620 }); text(w2, d.coords[0], x + 690, 130, 66, { font: REG, weight: 700, color: '#0b0e44', w: 310 }); text(w2, d.coords[1], x + 690, 205, 66, { font: REG, weight: 700, color: '#0b0e44', w: 310 }); text(w2, d.country, x + 420, 440, 170, { font: WIDE, color: '#080b3a', w: 580 }); text(w2, d.round, x + 20, 420, 60, { font: REG, weight: 700, color: '#0b0e44', w: 360 }); }
  const wt = new THREE.CanvasTexture(wall); wt.colorSpace = THREE.SRGBColorSpace; wt.wrapS = THREE.RepeatWrapping; wt.repeat.x = -1;
  const drum = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 4.2, 64, 1, true), new THREE.MeshBasicMaterial({ map: wt, side: THREE.BackSide, transparent: true })); drum.position.y = 0.55; drum.renderOrder = -3; scene.add(drum);

  // Regiones: chinches, líneas y cartel con la lista de fechas
  const pinTex = sprite((c, w) => { c.beginPath(); c.arc(w / 2, w / 2, w * 0.46, 0, 7); c.fillStyle = '#e8120b'; c.fill(); c.beginPath(); c.arc(w / 2, w / 2, w * 0.33, 0, 7); c.fillStyle = '#fff'; c.fill(); c.beginPath(); c.arc(w / 2, w / 2, w * 0.17, 0, 7); c.fillStyle = '#e8120b'; c.fill(); }, 0.05, 64).material;
  const by = {}; for (const c of d.calendar) if (c.at) (by[region(c.at)] ??= []).push(c);
  const home = region(d.at), order = ['asia', 'medio', 'europa', 'america'].filter((k) => by[k]?.length);
  // La región de la sede va última, así el globo casi no tiene que volver
  const regs = [...order.slice(order.indexOf(home) + 1), ...order.slice(0, order.indexOf(home) + 1)].filter((k, i, a) => a.indexOf(k) === i).map((k) => {
    const list = by[k], pins = list.map((c) => { const s = new THREE.Sprite(pinTex); s.scale.setScalar(0.055); s.position.copy(vec(...c.at, 1.012)); g.add(s); return s; });
    const rows = list.length, h = 46 + rows * 62, c = canvas(620, h), q = c.getContext('2d');
    q.fillStyle = 'rgba(8,12,52,.95)'; q.fillRect(0, 0, 620, h); q.strokeStyle = '#ff3a30'; q.lineWidth = 5; q.strokeRect(3, 3, 614, h - 6); q.fillStyle = '#ffd9d6'; q.fillRect(0, 0, 620, 9);
    list.forEach((x, i) => { const p = pixel(x.name, x.now ? '#ff2a20' : '#ffffff', 3.4), z = Math.min(1, 560 / p.width); q.drawImage(p, 32, 28 + i * 62, p.width * z, p.height * z); });
    const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = 4;
    const pw = 0.94, panel = new THREE.Mesh(new THREE.PlaneGeometry(pw, (pw * h) / 620), new THREE.MeshBasicMaterial({ map: tx, side: THREE.DoubleSide, transparent: true })); scene.add(panel);
    const lines = list.map(() => { const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.BufferAttribute(new Float32Array(72), 3)); const l = new THREE.Line(G, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 })); l.frustumCulled = false; scene.add(l); return l; });
    return { at: REG_AT[k], pins, panel, lines };
  });
  const big = new THREE.Sprite(pinTex); big.position.copy(vec(...d.at, 1.015)); g.add(big);
  const T0 = 1.7, T1 = 9.4, n = regs.length, slot = (T1 - T0) / n;
  // Longitudes desenrolladas: el globo gira siempre para el mismo lado
  const keys = [[0, -10, 0]]; let last = null;
  const add = (t, la, lo) => { if (last != null) { while (lo - last > 60) lo -= 360; while (lo - last < -300) lo += 360; } last = lo; keys.push([t, la, lo]); };
  regs.forEach((x, i) => add(T0 + i * slot + 0.35, x.at[0], x.at[1])); add(T1 + 0.9, Math.max(-38, Math.min(48, d.at[0] - 12)), d.at[1]);
  keys[0] = [0, 0, keys[1][2] + 90];
  const look = (t) => { let i = 0; while (i < keys.length - 2 && t > keys[i + 1][0]) i++; const a = keys[i], b = keys[i + 1], k = sm(i ? 0.42 : 0, 1, clamp((t - a[0]) / (b[0] - a[0]))), drift = 5 * Math.min(1, Math.max(0, t - b[0])); return [lerp(a[1], b[1], k), lerp(a[2], b[2], k) - (t > b[0] ? drift * 0.4 : 0)]; };
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3(), mid = new THREE.Vector3();
  return {
    scene, cam, dur: 12.8, wait: () => map.image,
    frame(t, D, ui, W, H) {
      const [la, lo] = look(t), por = W < H, end = sm(T1 - 0.2, T1 + 0.9, t), inn = sm(0, 1.6, t);
      g.rotation.set(la * rad * 0.85, (-lo - 90) * rad, 0, 'XYZ');
      cam.aspect = W / H; cam.fov = por ? 50 : 30; cam.position.set(0, 0.32, lerp(6.6, 4.35, out(0, 2.2, t)) + (por ? 0.7 : 0)); cam.lookAt(por ? 0 : lerp(0.18, 0, end), lerp(-0.02, por ? -0.05 : -0.12, end), 0); cam.updateProjectionMatrix();
      mat.uniforms.k.value = sm(0.6, 1.9, t); mat.uniforms.fl.value = Math.max(0.65 * (1 - sm(0, 0.5, t)) * 0.3, sm(D - 0.45, D, t));
      halo.material.opacity = inn; floor.rotation.z = t * 0.09; floor.material.opacity = sm(0.7, 1.9, t); drum.rotation.y = t * 0.07 + 0.6; drum.material.opacity = sm(0.9, 2, t) * 0.95;
      const redBg = 1 - sm(0.5, 1.5, t); scene.background.setRGB(0.46 * redBg, 0.004 * redBg, 0.016 * (1 - redBg));
      if (redBg > 0) scene.background.convertSRGBToLinear?.();
      regs.forEach((x, i) => {
        const a = T0 + i * slot, k = out(a, a + 0.5, t), gone = sm(T1 - 0.3, T1 + 0.4, t), on = k * (1 - gone);
        const del = ((lo - (keys[i + 1][2])) * rad); // cuánto giró el globo desde que apareció el cartel
        const an = (por ? 0.42 : 1.06) - del * 0.92 - 0.0, R0 = por ? 1.12 : 1.5;
        x.panel.visible = on > 0 && an < 2.6; x.panel.position.set(Math.sin(an) * R0 + (por ? 0 : 0.12), (por ? -0.62 : 0.12) + 0.06 * i, Math.cos(an) * R0 * 0.72); x.panel.rotation.y = Math.min(1.2, an * 0.55 - 0.62) + (1 - k) * 1.6; if (por) { x.panel.position.set((an - 0.42) * 1.4, -1.12 - x.panel.geometry.parameters.height * 0.36, 1); x.panel.scale.setScalar(0.72); x.panel.rotation.y = (1 - k) * 1.6; x.panel.visible &&= t < a + slot + 0.25; }
        x.panel.material.depthTest = !por; x.panel.renderOrder = por ? 6 : 0; for (const l of x.lines) { l.material.depthTest = !por; l.renderOrder = por ? 5 : 0; } x.panel.material.opacity = on;
        const act = on * (1 - sm(a + slot, a + slot + 0.5, t));
        x.pins.forEach((p, j) => { p.material = pinTex; p.visible = k > j / x.pins.length * 0.8; p.scale.setScalar(0.052 * out(a + j * 0.04, a + j * 0.04 + 0.35, t)); });
        x.lines.forEach((l, j) => {
          l.visible = act > 0.02; if (!l.visible) return; l.material.opacity = act;
          const A = tmp.copy(x.pins[j].position).applyEuler(g.rotation), B = tmp2.set(-0.47, 0, 0).applyEuler(x.panel.rotation).add(x.panel.position); mid.copy(A).add(B).multiplyScalar(0.5); mid.setLength(Math.max(1.28, mid.length() * 1.15));
          const P = l.geometry.attributes.position, dr = out(a + 0.1, a + 0.7, t);
          for (let q = 0; q < 24; q++) { const u = (q / 23) * dr, v = 1 - u; P.setXYZ(q, v * v * A.x + 2 * v * u * mid.x + u * u * B.x, v * v * A.y + 2 * v * u * mid.y + u * u * B.y, v * v * A.z + 2 * v * u * mid.z + u * u * B.z); } P.needsUpdate = true;
        });
      });
      big.scale.setScalar(0.1 * end * (1 + 0.18 * Math.sin(t * 6)));
      // Texto final: FECHA N / PAÍS / SEDE
      const f = sm(T1 + 0.7, T1 + 1.3, t), y = por ? H * 0.7 : H * 0.79, sl = (1 - out(T1 + 0.7, T1 + 1.5, t));
      if (f > 0) {
        const gr = ui.createLinearGradient(0, H * 0.55, 0, H); gr.addColorStop(0, 'rgba(0,0,8,0)'); gr.addColorStop(1, 'rgba(60,0,4,.55)'); ui.save(); ui.globalAlpha = f; ui.fillStyle = gr; ui.fillRect(0, H * 0.55, W, H * 0.45);
        ui.strokeStyle = 'rgba(255,60,50,.35)'; ui.lineWidth = 2; ui.font = `900 ${por ? 230 : 300}px ${WIDE}`; ui.textAlign = 'center'; ui.strokeText(d.country.toUpperCase(), W / 2 - t * 14, y + 60); ui.restore();
        text(ui, d.round, W / 2, y - (por ? 120 : 138), 56, { font: REG, weight: 400, color: '#ff3127', align: 'center', sp: 0.3, a: f });
        text(ui, d.country, W / 2 + sl * 160, y + 32, por ? 130 : 172, { font: WIDE, align: 'center', w: W * 0.9, a: f, shadow: 0.5 });
        text(ui, d.place, W / 2 - sl * 160, y + 118, 56, { font: REG, weight: 400, color: '#ff3127', align: 'center', sp: 0.3, w: W * 0.86, a: f });
      }
      const w = sm(D - 0.4, D, t); if (w > 0) { ui.fillStyle = `rgba(255,255,255,${w})`; ui.fillRect(0, 0, W, H); }
    },
  };
}
