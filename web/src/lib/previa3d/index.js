// Previa de la carrera en 3D (título, globo, maqueta del circuito, neumáticos y grilla), con la misma puesta que la tele.
// Dos lienzos encimados: el 3D (WebGL) y los gráficos (2D). Si el aparato no tiene WebGL, van sólo los gráficos.
import * as THREE from 'three';
import { REG, WIDE, canvas, loadFonts, loadImg, stripes, text } from './util';
import { titulo } from './titulo';
import { globo } from './globo';
import { circuito, maquetaDe } from './circuito';
import { neumaticos } from './neumaticos';
import { grilla } from './grilla';
import { flagOf } from '../flags';

/** Circuitos que no tienen maqueta real pero sí un lugar en el globo */
const EXTRA = { 'circuito-callejero-de-mar-del-plata': [-38, -57.54], 'little-saint-james': [18.3, -64.83], 'circuito-callejero-de-buenos-aires': [-34.58, -58.4], 'qiddiya-speed-park': [24.58, 46.33], 'juan-manuel-fangio': [-37.94, -58.24] };
const ALIAS = { 'jeddah-corniche': 'jeddah', montreal: 'gilles-villeneuve', barcelona: 'barcelona-catalunya', 'oscar-y-juan-galvez': 'autodromo-oscar-y-juan-galvez' };
/** Curvas de verdad de cada circuito, para numerarlas cuando en la base no está cargado */
const CURVAS = { portimao: 15, silverstone: 18, 'spa-francorchamps': 19, hockenheim: 17, 'paul-ricard': 15, monza: 11, baku: 20, 'istanbul-park': 14, 'marina-bay': 19, austin: 20, 'hermanos-rodriguez': 17, interlagos: 15, 'las-vegas': 17, montecarlo: 19, sakhir: 15, jeddah: 27, suzuka: 18, sepang: 15, 'gilles-villeneuve': 14, indianapolis: 13, 'albert-park': 14, shanghai: 16, 'miami-autodrome': 19, imola: 19, 'red-bull-ring': 10, 'barcelona-catalunya': 14, zandvoort: 14, hungaroring: 14, 'yas-marina': 16 };
const dms = (v, a, b) => { const x = Math.abs(v), g = Math.floor(x), m = Math.floor((x - g) * 60); return `${g}°${m}′${Math.round(((x - g) * 60 - m) * 60)}″${v < 0 ? b : a}`; };

/**
 * data: { title: [renglones], kicker, year, round, country, place, slug, laps, km, turns, sectors, drs, winners, data, sprint, tyres, trackPts,
 *         calendar: [{ slug, name, now }], grid: [{ name, num, team, color, color2, logo, code, photos }] }
 */
export async function crearPrevia(host, data) {
  await loadFonts();
  const slug = ALIAS[data.slug] ?? data.slug, idx = await fetch('/previa/mapas/index.json').then((r) => r.json()).catch(() => ({})), at = (s) => idx[ALIAS[s] ?? s] ?? EXTRA[s] ?? null;
  const small = Math.min(window.innerWidth, window.innerHeight) < 700, low = small || (navigator.hardwareConcurrency ?? 8) <= 4;
  const iso = flagOf(data.country), cc = iso ? [...iso].map((c) => String.fromCharCode(c.codePointAt(0) - 0x1f1e6 + 97)).join('') : '';
  const [logo, flag, mapa, ...tl] = await Promise.all([loadImg('/logo-cmsf1-mark.webp'), cc ? loadImg(`/previa/banderas/${cc}.svg`) : null, idx[slug] ? fetch(`/previa/mapas/${slug}.json`).then((r) => r.json()).catch(() => null) : null, ...[...new Set(data.grid.map((g) => g.logo).filter(Boolean))].map(async (u) => [u, await loadImg(u)])]);
  const c = at(data.slug) ?? [0, 0], d = { ...data, turns: data.turns || CURVAS[slug] || 0, logo, flag, logos: new Map(tl.filter((x) => x[1])), at: c, coords: [dms(c[0], 'N', 'S'), dms(c[1], 'E', 'O'), `${Math.abs(c[0]).toFixed(4)}° ${Math.abs(c[1]).toFixed(4)}°`], calendar: data.calendar.map((x) => ({ ...x, at: at(x.slug) })), mapa: mapa ?? maquetaDe(data.trackPts, (data.km ? Number(String(data.km).replace(',', '.')) : 4.5) * 1000, slug === 'little-saint-james') };

  const gl = document.createElement('canvas'), ui = document.createElement('canvas'), u = ui.getContext('2d'); gl.className = 'p3-gl'; ui.className = 'p3-ui';
  let R = null; try { R = new THREE.WebGLRenderer({ canvas: gl, antialias: true, powerPreference: 'high-performance' }); } catch { /* sin 3D */ }
  if (R) { R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap; R.shadowMap.autoUpdate = false; host.appendChild(gl); } host.appendChild(ui);
  // Calidad: cuántos píxeles se dibujan (3D y gráficos). Arranca según el aparato y, si los cuadros llegan tarde, baja sola un escalón
  const Q = [[2.9e6, 3.7e6], [2.08e6, 2.6e6], [1.44e6, 2.08e6], [0.92e6, 1.44e6], [0.52e6, 0.92e6]], KEY = 'cmsf1-previa-q'; let ql = low ? 2 : 0; try { ql = Math.max(ql, Math.min(4, Number(localStorage.getItem(KEY) ?? 0) - 1)); } catch { /* sin almacenamiento */ }
  let W = 1920, H = 1080, k = 1; const G = grilla(R, d), S = {}, make = { titulo, globo, circuito, neumaticos };
  const size = () => {
    const w = host.clientWidth || 1, h = host.clientHeight || 1, por = h > w * 1.15; if (por) { W = 1080; H = Math.round(Math.max(1500, Math.min(2340, (1080 * h) / w))); } else { H = 1080; W = Math.round(Math.max(1440, Math.min(2500, (1080 * w) / h))); }
    const z = Math.min(w / W, h / H), dpr = Math.min(window.devicePixelRatio || 1, 2), area = Math.max(1, W * z * H * z), fit = (px) => Math.min(dpr, Math.sqrt(px / area)); k = z * fit(Q[ql][1]); ui.width = Math.round(W * k); ui.height = Math.round(H * k);
    for (const x of [gl, ui]) { x.style.width = `${W * z}px`; x.style.height = `${H * z}px`; x.style.left = `${(w - W * z) / 2}px`; x.style.top = `${(h - H * z) / 2}px`; }
    if (R) { R.setPixelRatio(fit(Q[ql][0])); R.setSize(Math.round(W * z), Math.round(H * z), false); }
  };
  size(); const ro = new ResizeObserver(size); ro.observe(host);
  const get = (name) => { if (!R || !make[name]) return null; if (S[name] === undefined) { try { S[name] = make[name](R, d, low); } catch (e) { console.warn('previa 3D', name, e); S[name] = null; } } return S[name]; };
  const DUR = { titulo: 5, globo: 12.8, circuito: 21.9, neumaticos: 12.4, cartel: 5.1 };
  // Sin WebGL: lo mismo pero plano (título, trazado con sus datos y neumáticos)
  const plano = (name, t) => {
    stripes(u, W, H, t); const por = W < H, m = W / 2;
    if (name === 'titulo' || name === 'globo') { text(u, d.kicker, m, H / 2 - 170, 44, { font: REG, weight: 400, align: 'center' }); d.title.forEach((l, i) => text(u, l, m, H / 2 - 30 + i * 120, 140, { font: WIDE, align: 'center', w: W * 0.9 })); text(u, `${d.place} · ${d.country}`, m, H / 2 + 190, 44, { font: REG, weight: 400, align: 'center', color: '#ff3127', w: W * 0.9 }); return; }
    if (name === 'circuito') {
      const P = d.trackPts, xs = P.map((p) => p[0]), ys = P.map((p) => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0, z = Math.min((W * 0.8) / w, (H * 0.55) / h);
      u.beginPath(); P.forEach(([x, y], i) => u[i ? 'lineTo' : 'moveTo'](m + (x - x0 - w / 2) * z, H * 0.42 + (y - y0 - h / 2) * z)); u.closePath(); u.lineJoin = 'round'; u.strokeStyle = '#fff'; u.lineWidth = 16; u.stroke(); u.strokeStyle = '#ff0a00'; u.lineWidth = 7; u.stroke();
      text(u, `${d.place}, ${d.country}`, m, H * 0.81, 56, { font: WIDE, align: 'center', w: W * 0.9 }); text(u, [d.laps && `${d.laps} vueltas`, d.km && `${d.km} km`, d.turns && `${d.turns} curvas`].filter(Boolean).join('  ·  '), m, H * 0.88, 40, { font: REG, weight: 400, align: 'center', w: W * 0.9 }); return;
    }
    text(u, 'Neumáticos de la carrera', m, H * 0.27, 70, { font: WIDE, align: 'center', w: W * 0.9 }); d.tyres.slice(0, 3).forEach((q, i) => { const x = m + (i - 1) * (por ? 330 : 420); u.beginPath(); u.arc(x, H * 0.5, 100, 0, 7); u.lineWidth = 26; u.strokeStyle = q.color; u.stroke(); text(u, q.k, x, H * 0.5 + 30, 84, { align: 'center' }); text(u, q.name, x, H * 0.5 + 190, 44, { font: REG, weight: 700, align: 'center', color: q.color }); text(u, q.laps ? `Dura ${q.laps} vueltas` : q.note, x, H * 0.5 + 240, 30, { font: REG, weight: 700, align: 'center', w: 320 }); });
  };
  const warm = new Set(); let shot = null, last = 0, times = [], calm = 0;
  const pace = (T, name) => {
    const dt = T - last; last = T; if (name !== shot) { times = []; calm = T + 350; } if (T < calm || dt > 400) return; times.push(dt); if (times.length < 24) return;
    const m = times.sort((a, b) => a - b)[12]; times = []; if (m < 23 || ql >= Q.length - 1) return;
    ql = Math.min(Q.length - 1, ql + (m > 45 ? 2 : 1)); try { localStorage.setItem(KEY, ql); } catch { /* sin almacenamiento */ } size(); calm = T + 300;
  };
  return {
    DUR, rows: Math.ceil(d.grid.length / 2),
    /** Arma la escena y sube todo a la placa de video antes de que haga falta (así no se traba al entrar) */
    prepare(name) { if (warm.has(name)) return; warm.add(name); const s = get(name); if (!s) return; try { 
      R.compile(s.scene, s.cam); s.scene.traverse((o) => { for (const m of [o.material].flat()) for (const x of [m?.map, m?.emissiveMap, ...Object.values(m?.uniforms ?? {}).map((u2) => u2.value)]) if (x?.isTexture && x.image) R.initTexture(x); });
      // Un cuadro de verdad en una esquinita: sube la geometría y deja hecha la sombra
      s.frame(DUR[name] * 0.6, DUR[name], canvas(4, 4).getContext('2d'), W, H); R.setViewport(0, 0, 4, 4); R.shadowMap.needsUpdate = true; R.render(s.scene, s.cam); R.setViewport(0, 0, gl.width / R.getPixelRatio(), gl.height / R.getPixelRatio()); last = 0;
    } catch { /* se arma al entrar */ } },
    /** Dibuja un instante. Escenas: titulo · globo · circuito · neumaticos · cartel · filas */
    frame(name, t, D = DUR[name], st) {
      const T = performance.now(); if (name === shot && T - last < 12) return; // en pantallas de 120 o 144 Hz alcanza con 60 por segundo
      pace(T, name); const enter = shot !== name; shot = name;
      u.setTransform(k, 0, 0, k, 0, 0); u.clearRect(0, 0, W, H); u.globalAlpha = 1;
      const two = name === 'cartel' || name === 'filas'; if (enter) gl.style.visibility = two ? 'hidden' : ''; // la grilla no usa el 3D
      if (name === 'cartel') G.title(t, D, u, W, H); else if (name === 'filas') G.rows(t, st, u, W, H);
      else { const s = get(name); if (s) { s.frame(t, D, u, W, H); if (s.moving?.(t) || (enter && !warm.has(name))) R.shadowMap.needsUpdate = true; R.render(s.scene, s.cam); } else plano(name, t); }
      if (logo && name !== 'fin') { const w = 128, h = (w * logo.height) / logo.width; u.globalAlpha = 0.95; u.drawImage(logo, W < H ? 60 : 150, W < H ? 150 : 48, w, h); u.globalAlpha = 1; }
    },
    ready: () => G.ready,
    dispose() {
      ro.disconnect(); for (const s of Object.values(S)) s?.scene.traverse((o) => { o.geometry?.dispose?.(); for (const m of [o.material].flat()) { if (!m) continue; m.map?.dispose?.(); m.dispose?.(); } });
      R?.dispose(); R?.forceContextLoss?.(); gl.remove(); ui.remove();
    },
  };
}
