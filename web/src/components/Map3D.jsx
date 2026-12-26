import { useEffect, useRef, useState } from 'react';
import { img } from '../lib/img';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { manifest, loadModel, paintLivery, setTyres, addHelmet } from '../lib/car3d';
import { samplePath } from '../lib/telemetry';
import { HALF_ROAD } from '../lib/physics';
import { makeFollower, follow, makeTrack, trackAt, traffic } from '../lib/carMotion';
import { makeClock, tick, makeGlide, glide } from '../lib/glide';
import { buildDrive, gearRpm, GEAR_LO } from '../lib/drive3d';
import { EngineAudio } from '../lib/engineSound';
import { trackFor, trackPoint } from '../lib/track';
import { supabase } from '../lib/supabase';
import { F1LeaderboardHud } from '../huds/F1LeaderboardHud';
import { HaloTelemetryHud } from '../huds/HaloTelemetryHud';
import { F1CircularDialHud } from '../huds/F1CircularDialHud';
import { F1FastestLapHud } from '../huds/v4/F1FastestLapHud';
import { F1StartLightsHud } from '../huds/v4/F1StartLightsHud';
import { F1TyrePerformanceHud } from '../huds/v4/F1TyrePerformanceHud';
import { F1VictoryHud } from '../huds/v4/F1VictoryHud';
import { F1SectorTimingHud } from '../huds/v4/F1SectorTimingHud';
import { F1TeamRadioHud } from '../huds/F1TeamRadioHud';
import { F1RaceControlHud } from '../huds/F1RaceControlHud';
import { F1BattleGapHud } from '../huds/F1BattleGapHud';
import { F1PitLaneHud } from '../huds/F1PitLaneHud';
import { F1StartAnalysisHud } from '../huds/F1StartAnalysisHud';
import { registerHudTeams } from '../huds/f1TeamLogos';
import { hudAudio } from '../huds/hudAudio';
import '../huds/f1-broadcast-huds.css';
import '../huds/v4/huds-v4.css';
import '@fontsource/titillium-web/400.css';
import '@fontsource/titillium-web/600.css';
import '@fontsource/titillium-web/700.css';

/**
 * Mapa 3D de la transmisión: la pista con los monoplazas (cada uno con su livery) y cámaras como en la TV.
 *  · Director: elige solo a quién mostrar (peleas por posición, el líder) y va cambiando de cámara.
 *  · TV: cámaras fijas al costado de la pista con zoom, que se pasan el auto de una a la otra.
 *  · Persecución, Onboard (desde el auto), Helicóptero y Vista general (se gira con el mouse o el dedo).
 * clock: () => ({ t: ms de sesión que se están viendo, rate: velocidad (0 en pausa) }); con eso y `at` de cada auto el mapa calcula la
 * posición exacta en cada cuadro (lib/glide.js). Sin eso, la estima con los datos que llegan (follow).
 * carsRef.current: [{ id, at (función: ms de sesión → avance), prog (vueltas, con decimales), frac (0..1 si no hay prog), kind ('run'|'pit'|'dnf'|...), pos }]
 */

export const CAMS = [
  ['director', 'Director'],
  ['tv', 'TV'],
  ['chase', 'Persecución'],
  ['onboard', 'Onboard'],
  ['heli', 'Helicóptero'],
  ['overview', 'Vista general'],
];

function procCar(color) {
  const g = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.4 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15151e, roughness: 0.6 });
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
  add(new THREE.BoxGeometry(0.8, 0.42, 3.0), paint, 0, 0.42, -0.2);
  add(new THREE.BoxGeometry(0.42, 0.26, 1.9), paint, 0, 0.32, 1.9);
  add(new THREE.BoxGeometry(1.5, 0.34, 1.5), paint, 0, 0.36, -0.4);
  add(new THREE.BoxGeometry(2.0, 0.06, 0.5), dark, 0, 0.14, 2.6);
  add(new THREE.BoxGeometry(1.0, 0.07, 0.4), dark, 0, 0.95, -2.2);
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.4, 10);
  for (const [x, z] of [[-0.95, 1.9], [0.95, 1.9], [-0.98, -1.5], [0.98, -1.5]]) add(wheelGeo, dark, x, 0.36, z).rotation.z = Math.PI / 2;
  return g;
}

/**
 * Límite de cada costado por el radio de la curva: del lado de adentro de una curva cerrada, un borde a 20 m del eje
 * se cruzaría sobre sí mismo (manchas y muros cruzados). Devuelve, para cada punto, cuánto se puede alejar de cada lado.
 */
function sideLimits(P, T) {
  const n = P.length, lim = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = T[(i - 3 + n) % n], b = T[(i + 3) % n];
    const ang = Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z);
    const dist = P[(i - 3 + n) % n].distanceTo(P[(i + 3) % n]);
    const R = Math.abs(ang) > 1e-4 ? dist / Math.abs(ang) : Infinity;
    // lado de adentro: hacia donde dobla (en coordenadas laterales, normal = (−t.z, t.x))
    const inner = Math.sign(-(b.x - a.x) * a.z + (b.z - a.z) * a.x) || 1;
    lim[i] = inner > 0 ? { pos: R * 0.85, neg: Infinity } : { pos: Infinity, neg: R * 0.85 };
  }
  // Suavizado: tomar el mínimo en una ventana para que el borde no haga dientes
  return lim.map((_, i) => { let pz = Infinity, ng = Infinity; for (let j = -5; j <= 5; j++) { const l = lim[(i + j + n) % n]; pz = Math.min(pz, l.pos); ng = Math.min(ng, l.neg); } return { pos: pz, neg: ng }; });
}
const clampSide = (L, k, off) => (off >= 0 ? Math.min(off, L[k].pos) : -Math.min(-off, L[k].neg));

/** Cinta horizontal a lo largo de la pista (asfalto, pianos, pasto). */
function ribbon(P, T, from0, to0, y, colorAt, L) {
  const n = P.length, pos = [], col = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const k = i % n, rx = -T[k].z, rz = T[k].x, c = colorAt(i);
    const from = L ? clampSide(L, k, from0) : from0, to = L ? clampSide(L, k, to0) : to0;
    pos.push(P[k].x + rx * from, y, P[k].z + rz * from, P[k].x + rx * to, y, P[k].z + rz * to);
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

/** Pared vertical (guardarraíl / muro) a una distancia fija del eje de la pista. */
function wall(P, T, off0, h, color, L) {
  const n = P.length, pos = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const k = i % n, off = L ? clampSide(L, k, off0) : off0, x = P[k].x - T[k].z * off, z = P[k].z + T[k].x * off;
    pos.push(x, 0, z, x, h, z);
    if (i < n) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide, roughness: 0.8 }));
}

// Posición de la cámara T-cam respecto del auto (metros; +z es hacia adelante)
// T-cam del AM26 (am26.glb): justo arriba del soporte de la cámara (que va de 1,05 a 1,2 m de alto, 0,3–0,55 m detrás del centro)
// Onboard como la de la tele: desde la T-cam, atrás y arriba del casco (se ven el halo y las dos ruedas delanteras).
// Cada uno la puede mover en Personalizar → Cámaras (prefs.onb); esto es la de fábrica.
/** Frenadas en el 3D: cuánto se suaviza el ritmo de la física (0 = como en la realidad). */
const SOFTEN = { suaves: 0.45, normal: 0.3, real: 0 };
export const ONB_DEFAULT = { x: 0, y: 1.2, z: -0.26, tilt: 20, fov: 62 };

const PREF_KEY = 'cmsf1-3d-prefs';
export const DEFAULT_PREFS = {
  tower: true, towerGap: 'int', sector: true, halo: true, dial: true, fastest: true, radio: true, plate: true, rc: true, battle: true, pit: true, start: true, lights: true, tyres: true, victory: true,
  quality: 'auto', trees: true, shake: true, director: 'normal', voices: 4, doppler: true, labels: 'apellido', towerNames: 'codigo', towerRows: 22, towerWidth: 202, layout: {}, showBar: true, miniBtn: true, v: 2,
};
const pixelRatioFor = (q) => { const d = window.devicePixelRatio || 1; return q === 'baja' ? 0.7 : q === 'media' ? 1 : q === 'alta' ? Math.min(2, d) : Math.min(1.5, d); };

// Circuitos cargados con otro nombre en la base (mismo trazado)
const TRACK_ALIAS = { montreal: 'gilles-villeneuve' };

/**
 * Ajustes a mano de un tramo (tabla track_3d_tweaks, Laboratorio 3D): cada tramo va de `from` a `to` (% de la vuelta,
 * puede cruzar la meta) y corre el eje (`axis`) o la trazada (`line`) tantos metros (+ = a la derecha del sentido de
 * marcha, − = a la izquierda), con 30 m de transición suave en cada punta.
 */
function sectionBias(sections, key, N, Lm) {
  if (!Array.isArray(sections)) return null;
  const out = new Float64Array(N); let any = false;
  for (const sct of sections) {
    const d = Number(sct?.[key]);
    const a = Number(sct?.from) / 100, b = Number(sct?.to) / 100;
    if (!d || !(a >= 0 && a <= 1 && b >= 0 && b <= 1)) continue;
    let len = b - a; if (len <= 0) len += 1;
    const ramp = Math.min(len / 2, 30 / Lm);
    for (let i = 0; i < N; i++) {
      let u = i / N - a; if (u < 0) u += 1;
      if (u > len) continue;
      const w = ramp > 0 ? Math.min(1, u / ramp, (len - u) / ramp) : 1;
      out[i] += d * (0.5 - 0.5 * Math.cos(Math.PI * w)); any = true;
    }
  }
  return any ? out : null;
}

const wrapD = (d, L) => ((((d + L / 2) % L) + L) % L) - L / 2;

// Código de 3 letras del piloto para los HUD
const codeOf = (d) => (d?.code ?? (d?.name ?? '').split(' ').pop().slice(0, 3)).toUpperCase().slice(0, 3);
const TYRES_OK = new Set(['S', 'M', 'H', 'I', 'W']);
const surname = (d) => (d?.name ?? '').trim().split(/\s+/).pop() ?? '';
/** Cómo se muestra un piloto: 'completo', 'apellido', 'codigo' (3 letras) o 'numero'. */
const nameAs = (d, mode) => (mode === 'completo' ? d?.name ?? '' : mode === 'apellido' ? surname(d) : mode === 'numero' ? `#${d?.num ?? d?.number ?? ''}` : codeOf(d));
// Lugares de los HUD que se pueden mover y escalar (en % del recuadro del mapa)
const SLOTS = { tower: 'Torre', sector: 'Sectores', rc: 'Dirección de carrera', battle: 'Pelea (diferencia)', pit: 'Calle de boxes', start: 'Análisis de largada', lights: 'Semáforo', tyres: 'Neumáticos', victory: 'Ganador', halo: 'Halo (onboard)', dial: 'Velocímetro', fastest: 'Vuelta rápida', radio: 'Radio', plate: 'Placa del piloto' };

export default function Map3D({ track, circuitSlug, lengthKm, baseLapMs, split, timing = 'sector', events, simT, clock, carsRef, info, followId = null, onFollow, initialMode = 'director', telemetry, rain = false, height, totalLaps, tweaks, lightsOutAt = null, session = 'carrera', raceName = '', tyreLife = null, quali = null }) {
  const box = useRef(null);
  const hudName = useRef(null);
  const hudSub = useRef(null);
  const [mode, setMode] = useState(initialMode);
  const [names, setNames] = useState(true);
  const [err, setErr] = useState(null);
  const [focus, setFocus] = useState(followId);
  const [circ, setCirc] = useState(null); // modelo 3D del circuito: { status, credit, mb }
  const edgeRef = useRef(null); // bordes reales del asfalto del modelo (edge_lo/edge_hi), para que los autos no salgan de la pista
  const [line, setLine] = useState(false); // trazada y puntos de frenada
  // Preferencias del 3D (cada uno las suyas, se guardan en el navegador)
  const [prefs, setPrefs] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}');
      // v2: la torre viene más angosta y con abreviaturas (lo guardado antes se ajusta una vez)
      if ((saved.v ?? 1) < 2) { delete saved.towerNames; delete saved.towerWidth; saved.v = 2; }
      return { ...DEFAULT_PREFS, ...saved };
    } catch { return { ...DEFAULT_PREFS }; }
  });
  const setPref = (k, v) => setPrefs((p) => { const n = { ...p, [k]: v }; try { localStorage.setItem(PREF_KEY, JSON.stringify(n)); } catch { /* sin storage */ } return n; });
  const [showPrefs, setShowPrefs] = useState(false);
  const [editing, setEditing] = useState(false);   // mover y escalar los HUD
  const [slotsReady, setSlotsReady] = useState(0);
  // HUD de la transmisión (torre + sectores, halo de la onboard, velocímetro, vuelta rápida y radio): se manejan desde el ciclo
  const huds = useRef(null);
  const rendererRef = useRef(null);
  // Minimapa 2D: visible por defecto abajo a la derecha; se puede arrastrar, anclar a una esquina u ocultar (se recuerda)
  const [mini, setMini] = useState(() => { const small = typeof window !== 'undefined' && window.innerWidth < 700; try { return { hidden: small, mode: 'br', x: null, y: null, ...JSON.parse(localStorage.getItem('cmsf1-minimap') ?? '{}') }; } catch { return { hidden: small, mode: 'br', x: null, y: null }; } });
  const miniRef = useRef(mini);
  miniRef.current = mini;
  const miniDots = useRef(new Map());
  const miniPath = useRef(null);
  const miniLen = useRef(0);
  const saveMini = (n) => { setMini(n); try { localStorage.setItem('cmsf1-minimap', JSON.stringify(n)); } catch { /* sin storage */ } };
  const miniTrack = track?.d ? track : trackFor({ slug: circuitSlug });
  const miniStyle = mini.x != null && mini.y != null
    ? { left: mini.x, top: mini.y }
    : ({ br: { right: 10, bottom: 10 }, tr: { right: 10, top: 10 }, bl: { left: 10, bottom: 10 }, tl: { left: 10, top: 10 } }[mini.mode] ?? { right: 10, bottom: 10 });
  const startMiniDrag = (e) => {
    if (e.button !== 0) return;
    const el = e.currentTarget.parentElement;
    const wrap = wrapRef.current?.getBoundingClientRect();
    if (!el || !wrap) return;
    const rect = el.getBoundingClientRect();
    const offX = e.clientX - rect.left, offY = e.clientY - rect.top;
    const move = (ev) => {
      const x = Math.round(Math.min(Math.max(0, ev.clientX - wrap.left - offX), Math.max(0, wrap.width - rect.width)));
      const y = Math.round(Math.min(Math.max(0, ev.clientY - wrap.top - offY), Math.max(0, wrap.height - rect.height)));
      setMini((m) => ({ ...m, x, y }));
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      try { localStorage.setItem('cmsf1-minimap', JSON.stringify(miniRef.current)); } catch { /* sin storage */ }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  // Sonido del motor (arranca apagado: los navegadores no dejan sonar nada sin un toque del usuario)
  const audio = useRef(null);
  const [sound, setSound] = useState(false);
  const [vol, setVol] = useState(0.6);
  const toggleSound = async () => {
    try {
      if (!audio.current) audio.current = new EngineAudio();
      if (sound) { await audio.current.stop(); setSound(false); } else { await audio.current.start(); audio.current.setVolume(vol); setSound(true); }
    } catch (e) { setErr(e.message); }
  };
  useEffect(() => () => audio.current?.close(), []);
  useEffect(() => { audio.current?.setVolume(vol); }, [vol]);
  useEffect(() => { if (followId != null) setFocus(followId); }, [followId]);
  const props = useRef({});
  props.current = { clock, carsRef, info, mode, focus, names, telemetry, rain, line, sound, timing, events, simT, prefs, totalLaps, lightsOutAt, session, raceName, tyreLife, quali };
  useEffect(() => { const r = rendererRef.current; if (r) r.setPixelRatio(pixelRatioFor(prefs.quality)); window.dispatchEvent(new Event('resize')); }, [prefs.quality]);
  // Equipos de la liga para los HUD (colores y logos)
  useEffect(() => {
    const teams = new Map();
    for (const d of Object.values(info ?? {})) if (d?.team?.id != null) teams.set(String(d.team.id), { id: String(d.team.id), name: d.team.name ?? '', color: d.team.color_primary ?? d.color, logo: img(d.team.logo_url, 160) ?? null });
    registerHudTeams([...teams.values()]);
  }, [info]);
  useEffect(() => { hudAudio.setMuted(!sound); }, [sound]);
  // Diseño de los HUD: posición (% del recuadro) y escala de cada uno; en modo edición se arrastran y se escalan
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    el.classList.toggle('editing', editing);
    el.style.setProperty('--lb-rows', String(prefs.towerRows ?? 22));
    el.style.setProperty('--lb-w', `${prefs.towerWidth ?? 230}px`);
    const L = prefs.layout ?? {};
    for (const slot of el.querySelectorAll('[data-slot]')) {
      const k = slot.dataset.slot, p = L[k];
      if (p) Object.assign(slot.style, { left: `${p.x}%`, top: `${p.y}%`, right: 'auto', bottom: 'auto', transform: `scale(${p.s})` });
      else Object.assign(slot.style, { left: '', top: '', right: '', bottom: '', transform: '' });
    }
    if (!editing) return undefined;
    const rectOf = (slot) => { const r = slot.getBoundingClientRect(), c = el.getBoundingClientRect(); return { x: ((r.left - c.left) / c.width) * 100, y: ((r.top - c.top) / c.height) * 100 }; };
    const scaleOf = (slot) => { const m = /scale\(([\d.]+)\)/.exec(slot.style.transform || getComputedStyle(slot).transform); if (m) return Number(m[1]); const t = getComputedStyle(slot).transform; const mm = /matrix\(([-\d.]+)/.exec(t); return mm ? Number(mm[1]) : 1; };
    const save = (k, v) => setPrefs((pp) => { const n = { ...pp, layout: { ...(pp.layout ?? {}), [k]: v } }; try { localStorage.setItem(PREF_KEY, JSON.stringify(n)); } catch { /* sin storage */ } return n; });
    const onDown = (e) => {
      const tool = e.target.closest('[data-tool]');
      const slot = e.target.closest('[data-slot]');
      if (!slot || !el.contains(slot)) return;
      e.preventDefault(); e.stopPropagation();
      const k = slot.dataset.slot;
      if (tool) {
        const s0 = scaleOf(slot), pos = rectOf(slot);
        const step = tool.dataset.tool === '+' ? 0.1 : -0.1;
        save(k, { ...pos, s: Math.round(Math.max(0.35, Math.min(2.5, s0 + step)) * 100) / 100 });
        return;
      }
      const c = el.getBoundingClientRect(), r = slot.getBoundingClientRect();
      const offX = e.clientX - r.left, offY = e.clientY - r.top, s0 = scaleOf(slot);
      Object.assign(slot.style, { right: 'auto', bottom: 'auto', transform: `scale(${s0})` });
      const move = (ev) => {
        const x = Math.max(0, Math.min(c.width - 20, ev.clientX - c.left - offX)), y = Math.max(0, Math.min(c.height - 20, ev.clientY - c.top - offY));
        slot.style.left = `${(x / c.width) * 100}%`; slot.style.top = `${(y / c.height) * 100}%`;
      };
      const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); save(k, { ...rectOf(slot), s: s0 }); };
      window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
    };
    el.addEventListener('pointerdown', onDown, true);
    // Herramientas (− / +) en cada HUD mientras se edita
    const tools = [];
    for (const slot of el.querySelectorAll('[data-slot]')) {
      const t = document.createElement('div'); t.className = 'slot-tools';
      t.innerHTML = '<button type="button" data-tool="-" aria-label="Achicar">−</button><button type="button" data-tool="+" aria-label="Agrandar">+</button>';
      const lab = document.createElement('span'); lab.textContent = slot.dataset.label ?? ''; t.prepend(lab);
      slot.appendChild(t); tools.push(t);
    }
    return () => { el.removeEventListener('pointerdown', onDown, true); tools.forEach((t) => t.remove()); };
  }, [editing, prefs.layout, prefs.towerRows, prefs.towerWidth, slotsReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // Se crean una vez y viven dentro del recuadro del mapa
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const H = {
      board: new F1LeaderboardHud({ onCycleDisplayColumn: (c) => setPref('towerGap', c === 'leader' ? 'gap' : c === 'tyre_age' ? 'tyre' : 'int') }),
      halo: new HaloTelemetryHud(), dial: new F1CircularDialHud(), fastest: new F1FastestLapHud(), radio: new F1TeamRadioHud(),
      rc: new F1RaceControlHud(), battle: new F1BattleGapHud(), pit: new F1PitLaneHud(), start: new F1StartAnalysisHud(),
      // Pack v4 (alfa): semáforo, neumáticos, ganador y sectores de la clasificación
      lights: new F1StartLightsHud({ soundHooks: { start: null, alert: null, end: null } }), tyres: new F1TyrePerformanceHud(),
      victory: new F1VictoryHud(), qsec: new F1SectorTimingHud({ sessionType: 'q1' }),
    };
    const slotOf = { board: 'tower', halo: 'halo', dial: 'dial', fastest: 'fastest', radio: 'radio', rc: 'rc', battle: 'battle', pit: 'pit', start: 'start', lights: 'lights', tyres: 'tyres', victory: 'victory', qsec: 'sector' };
    const made = [];
    for (const [k, h] of Object.entries(H)) {
      const slot = document.createElement('div');
      slot.className = `hud-slot slot-${slotOf[k]}${k === 'qsec' ? ' slot-qsec' : ''}`; slot.dataset.slot = slotOf[k]; slot.dataset.label = SLOTS[slotOf[k]];
      slot.appendChild(h.getElement());
      el.appendChild(slot); made.push(slot);
    }
    // La tarjeta de sectores va en su propio lugar (se mueve, se agranda y se prende/apaga aparte de la torre)
    const sslot = document.createElement('div');
    sslot.className = 'hud-slot slot-sector'; sslot.dataset.slot = 'sector'; sslot.dataset.label = SLOTS.sector;
    sslot.appendChild(H.board.getSectorElement()); el.appendChild(sslot); made.push(sslot);
    H.board.setVisible(false); H.halo.setVisible(false); H.dial.setVisible(false); H.battle.setVisible(false, true); H.pit.setVisible(false, true); H.start.setVisible(false, true);
    H.lights.setVisible(false, true); H.tyres.setVisible(false, true); H.victory.setVisible?.(false, true); H.qsec.setVisible(false);
    huds.current = H;
    setSlotsReady((x) => x + 1);
    return () => { huds.current = null; for (const h of Object.values(H)) { try { h.dispose(); } catch { /* ya estaba */ } } made.forEach((x) => x.remove()); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    let renderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); } catch (e) { setErr('Tu navegador no pudo iniciar gráficos 3D (WebGL).'); return undefined; }

    // ── Pista en metros
    const N = 1000;
    const { pts, len } = samplePath(track.d, N);
    const Lm = Math.max(1500, (Number(lengthKm) || 5) * 1000);
    const k = Lm / len;
    const P = pts.map((p) => new THREE.Vector3(p.x * k, 0, p.y * k));
    const T = P.map((_, i) => P[(i + 1) % N].clone().sub(P[(i - 1 + N) % N]).setY(0).normalize());
    const bb = new THREE.Box3().setFromPoints(P);
    const center = bb.getCenter(new THREE.Vector3());
    const size = bb.getSize(new THREE.Vector3());
    const span = Math.max(size.x, size.z);
    // Curvatura (para poner las cámaras de TV del lado de afuera de las curvas)
    const curv = T.map((t, i) => { const a = T[(i - 4 + N) % N], b = T[(i + 4) % N]; return a.x * b.z - a.z * b.x; });

    // ── Manejo: eje real de la pista, ancho, trazada, velocidad y calle de boxes
    const HW = new Array(N).fill(HALF_ROAD);                 // medio ancho del asfalto en cada punto
    const pitLat = new Array(N).fill(-(HALF_ROAD + 9));      // dónde va la calle de boxes respecto del eje
    let drive = buildDrive(P, Lm, HW, baseLapMs, { split, soften: SOFTEN[props.current.prefs?.brakes ?? 'normal'] });
    // Pista para interpolar con splines (se rehace si se carga el modelo 3D y cambian el eje o la trazada)
    let tr = null;
    // Altura real del piso del modelo 3D cerca de la pista (grilla de 1 m): el asfalto tiene peralte y los pianos están
    // más altos que el eje, así que un auto abierto quedaba por debajo (hasta 36 cm en Sepang).
    let hgrid = null;
    const floorAt = (x, z, yRef) => {
      if (!hgrid) return yRef;
      const h = hgrid.get(`${Math.round(x)},${Math.round(z)}`);
      return h != null && Math.abs(h - yRef) < 1.5 ? h : yRef;
    };
    const rebuildTrack = () => { tr = makeTrack(P.map((p) => p.x), P.map((p) => p.y), P.map((p) => p.z), Array.from(drive.off), HW.slice(), Lm); };
    rebuildTrack();
    const resArr = (arr, i) => { const f = (i / N) * arr.length, a = Math.floor(f) % arr.length; return arr[a] + (arr[(a + 1) % arr.length] - arr[a]) * (f - Math.floor(f)); };

    const scene = new THREE.Scene();
    const sky = new THREE.Color(0x8fb4dd);
    scene.background = sky;
    scene.fog = new THREE.Fog(0x8fb4dd, 300, Math.max(2500, span * 2.2));
    const hemi = new THREE.HemisphereLight(0xffffff, 0x445544, 1.0); scene.add(hemi);
    const sun = new THREE.DirectionalLight(0xffffff, 1.4); sun.position.set(center.x + 400, 600, center.z + 200); scene.add(sun);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(span * 8 + 4000, span * 8 + 4000), new THREE.MeshStandardMaterial({ color: 0x3a6b3c, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(center.x, -0.5, center.z); scene.add(ground);

    const deco = new THREE.Group(); scene.add(deco); // pista simple (se esconde si el circuito tiene modelo 3D)
    const C = (h) => new THREE.Color(h);
    const asphalt = C(0x2b2b33), red = C(0xe10600), white = C(0xf4f4f7), runoff = C(0x9c8f78), grass2 = C(0x447a46);
    const SL = sideLimits(P, T);
    deco.add(ribbon(P, T, -HALF_ROAD - 14, HALF_ROAD + 14, -0.2, (i) => (Math.abs(curv[i % N]) > 0.05 ? runoff : grass2), SL));
    deco.add(ribbon(P, T, -HALF_ROAD, HALF_ROAD, 0, () => asphalt));
    const kerb = (i) => (Math.floor(i / 2) % 2 ? red : white);
    deco.add(ribbon(P, T, HALF_ROAD, HALF_ROAD + 0.9, 0.02, kerb));
    deco.add(ribbon(P, T, -HALF_ROAD - 0.9, -HALF_ROAD, 0.02, kerb));
    deco.add(ribbon(P, T, -HALF_ROAD + 0.25, -HALF_ROAD + 0.4, 0.015, () => white));
    deco.add(ribbon(P, T, HALF_ROAD - 0.4, HALF_ROAD - 0.25, 0.015, () => white));
    deco.add(wall(P, T, HALF_ROAD + 15, 1.1, 0xb9bcc4, SL));
    deco.add(wall(P, T, -HALF_ROAD - 15, 1.1, 0xb9bcc4, SL));
    // Línea de largada, calle de boxes y tribunas en la recta principal
    const ang0 = Math.atan2(T[0].x, T[0].z);
    const line = new THREE.Mesh(new THREE.BoxGeometry(HALF_ROAD * 2, 0.04, 1.2), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    line.position.set(P[0].x, 0.04, P[0].z); line.rotation.y = ang0; deco.add(line);
    const standMat = new THREE.MeshStandardMaterial({ color: 0x5b5f6e, roughness: 0.9 });
    const crowd = new THREE.MeshStandardMaterial({ color: 0xc94b4b, roughness: 1 });
    for (const [from, side] of [[N - 18, 1], [N - 6, 1], [6, 1], [N - 12, -1], [12, -1]]) {
      const i = ((from % N) + N) % N, off = side * (HALF_ROAD + 34);
      const g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(60, 10, 14), standMat); base.position.y = 5; g.add(base);
      const ppl = new THREE.Mesh(new THREE.BoxGeometry(58, 0.6, 12), crowd); ppl.position.set(0, 10.4, 0); ppl.rotation.x = side * -0.35; g.add(ppl);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(62, 0.5, 16), standMat); roof.position.y = 16; g.add(roof);
      g.position.set(P[i].x - T[i].z * off, 0, P[i].z + T[i].x * off);
      g.rotation.y = Math.atan2(T[i].x, T[i].z) + Math.PI / 2;
      deco.add(g);
    }
    const box2 = new THREE.Mesh(new THREE.BoxGeometry(HALF_ROAD * 2 + 30, 0.6, 3), new THREE.MeshStandardMaterial({ color: 0x15151e }));
    box2.position.set(P[0].x, 9, P[0].z); box2.rotation.y = ang0; deco.add(box2);
    for (const s of [-1, 1]) { const post = new THREE.Mesh(new THREE.BoxGeometry(0.6, 9, 0.6), box2.material); post.position.set(P[0].x - T[0].z * s * (HALF_ROAD + 15), 4.5, P[0].z + T[0].x * s * (HALF_ROAD + 15)); deco.add(post); }

    // Árboles (instanciados) lejos de la pista
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const trees = [];
    for (let tries = 0; tries < 2500 && trees.length < 420; tries++) {
      const x = center.x + (rnd() - 0.5) * (span + 600), z = center.z + (rnd() - 0.5) * (span + 600);
      let dmin = Infinity;
      for (let i = 0; i < N; i += 3) { const d = (P[i].x - x) ** 2 + (P[i].z - z) ** 2; if (d < dmin) dmin = d; }
      if (dmin > 45 ** 2) trees.push([x, z, 0.7 + rnd() * 0.8]);
    }
    const treeMesh = new THREE.InstancedMesh(new THREE.ConeGeometry(4, 13, 7), new THREE.MeshStandardMaterial({ color: 0x23502a, roughness: 1 }), trees.length);
    const mtx = new THREE.Matrix4();
    trees.forEach(([x, z, s], i) => { mtx.makeScale(s, s, s).setPosition(x, 6.5 * s, z); treeMesh.setMatrixAt(i, mtx); });
    deco.add(treeMesh);
    treeMesh.userData.trees = true;

    // Cámaras de TV: cada ~180 m, del lado de afuera, elevadas
    const tvCams = [];
    const step = Math.max(8, Math.round(N * 180 / Lm));
    for (let i = 0; i < N; i += step) {
      // Cerca de la largada están las tribunas: ahí no va ninguna cámara (quedaba adentro de la tribuna)
      if (i < N * 0.035 || i > N * 0.965) continue;
      const side = curv[i] > 0 ? -1 : 1;
      const off = side * (HALF_ROAD + 22 + (i * 7) % 15);
      tvCams.push({ i, pos: new THREE.Vector3(P[i].x - T[i].z * off, 7 + (i % 3) * 3, P[i].z + T[i].x * off) });
    }
    const towerGeo = new THREE.BoxGeometry(1.2, 1, 1.2);
    for (const c of tvCams) {
      // El mástil va detrás de la cámara (del lado de afuera) para que no tape la toma
      const t = T[c.i], side = Math.sign((c.pos.x - P[c.i].x) * -t.z + (c.pos.z - P[c.i].z) * t.x) || 1;
      const m = new THREE.Mesh(towerGeo, standMat); m.scale.y = c.pos.y - 1.5;
      m.position.set(c.pos.x - t.z * side * 2.5, (c.pos.y - 1.5) / 2, c.pos.z + t.x * side * 2.5); deco.add(m);
    }

    // ── Trazada y puntos de frenada (se ve sólo si el usuario lo pide)
    const lineGroup = new THREE.Group(); lineGroup.visible = false; scene.add(lineGroup);
    // Goma en la pista: la línea de la trazada se oscurece a medida que pasan las vueltas, y marcas de frenada donde
    // empiezan las frenadas fuertes
    const rubberGroup = new THREE.Group(); scene.add(rubberGroup);
    const rubberMat = new THREE.MeshBasicMaterial({ color: 0x0b0b0d, transparent: true, opacity: 0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const skidMat = new THREE.MeshBasicMaterial({ color: 0x0a0a0a, transparent: true, opacity: 0.4, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 });
    const buildRubber = () => {
      rubberGroup.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
      rubberGroup.clear();
      const ribbon = (half, from, to, mat) => {
        const pos = [], idx = [];
        for (let i = from, k = 0; i <= to; i++, k++) {
          const j = ((i % N) + N) % N, o = drive.off[j];
          const cx = P[j].x + drive.nx[j] * o, cz = P[j].z + drive.nz[j] * o, y = P[j].y + 0.06;
          pos.push(cx + drive.nx[j] * half[0], y, cz + drive.nz[j] * half[0], cx + drive.nx[j] * half[1], y, cz + drive.nz[j] * half[1]);
          if (i < to) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
        }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
        rubberGroup.add(new THREE.Mesh(g, mat));
      };
      ribbon([0.9, -0.9], 0, N, rubberMat);
      // Marcas de frenada: dos rayas (las gomas) en los primeros metros de cada frenada fuerte
      const step = Lm / N, len = Math.max(2, Math.round(14 / step));
      for (let i = 0; i < N; i++) if (drive.phase[i] === -1 && drive.phase[(i - 1 + N) % N] !== -1) { ribbon([0.95, 0.65], i, i + len, skidMat); ribbon([-0.65, -0.95], i, i + len, skidMat); }
    };
    const buildLine = () => {
      lineGroup.traverse((o) => { o.geometry?.dispose?.(); o.material?.dispose?.(); });
      lineGroup.clear();
      const cols = { '-1': new THREE.Color(0xe10600), 0: new THREE.Color(0xf5c400), 1: new THREE.Color(0x19c26b) };
      const pos = [], col = [], idx = [];
      for (let i = 0; i <= N; i++) {
        const j = i % N, o = drive.off[j], w = 0.45;
        const cx = P[j].x + drive.nx[j] * o, cz = P[j].z + drive.nz[j] * o, y = P[j].y + 0.14;
        pos.push(cx + drive.nx[j] * w, y, cz + drive.nz[j] * w, cx - drive.nx[j] * w, y, cz - drive.nz[j] * w);
        const c = cols[drive.phase[j]]; col.push(c.r, c.g, c.b, c.r, c.g, c.b);
        if (i < N) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
      lineGroup.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 })));
      // Marcas transversales donde empieza la frenada (rojo) y donde vuelve a acelerar a fondo (verde)
      for (let i = 0; i < N; i++) {
        const a = drive.phase[(i - 1 + N) % N], b = drive.phase[i];
        const mark = b === -1 && a !== -1 ? 0xe10600 : b === 1 && a !== 1 ? 0x19c26b : null;
        if (mark == null) continue;
        const bar = new THREE.Mesh(new THREE.BoxGeometry(HW[i] * 2, 0.05, 0.9), new THREE.MeshBasicMaterial({ color: mark, transparent: true, opacity: 0.85 }));
        bar.position.set(P[i].x, P[i].y + 0.15, P[i].z); bar.rotation.y = Math.atan2(T[i].x, T[i].z); lineGroup.add(bar);
      }
    };
    buildLine();
    buildRubber();

    // ── Modelo 3D del circuito (si hay uno en /tracks/tracks.json para este trazado)
    let disposed = false;
    const loaded = [];
    if (circuitSlug) {
      // Ajustes hechos por un admin desde la página (Laboratorio 3D); el laboratorio pasa los suyos para probarlos
      const twP = tweaks !== undefined ? Promise.resolve(tweaks)
        : Promise.resolve(supabase.from('track_3d_tweaks').select('data').eq('slug', circuitSlug).maybeSingle()).then((r) => r?.data?.data ?? null, () => null);
      Promise.all([fetch('/tracks/tracks.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({})), twP]).then(([list, tw0]) => {
        const tw = tw0 && typeof tw0 === 'object' ? tw0 : {};
        const margin = tw.margin !== '' && tw.margin != null && Number.isFinite(Number(tw.margin)) ? Number(tw.margin) : undefined;
        const e = list?.[circuitSlug] ?? list?.[TRACK_ALIAS[circuitSlug]];
        const dOpts = () => ({ split, margin, bias: sectionBias(tw.sections, 'line', N, Lm), soften: SOFTEN[props.current.prefs?.brakes ?? 'normal'], speedProfile: e?.speed_kmh });
        // Si el trazado cambió desde que se alineó el modelo, no se usa (quedaría corrido); un admin también lo puede apagar
        if (!e || disposed || tw.model === false || (e.path_len && Math.abs(len - e.path_len) / e.path_len > 0.01)) {
          if (!disposed && (margin != null || tw.sections?.length)) { drive = buildDrive(P, Lm, HW, baseLapMs, dOpts()); rebuildTrack(); buildLine(); buildRubber(); }
          return;
        }
        setCirc({ status: 'cargando', credit: e.credit, mb: e.size_mb });
        const loader = new GLTFLoader();
        loader.setMeshoptDecoder(MeshoptDecoder);
        loader.load(`/tracks/${e.file}`, (gltf) => {
          if (disposed) return;
          const holder = new THREE.Group();
          const inner = gltf.scene;
          inner.applyMatrix4(new THREE.Matrix4().fromArray(e.matrix));
          holder.add(inner); holder.scale.setScalar(k);
          // Corrección de la alineación (giro, escala y desplazamiento en el plano, en metros), calculada después
          let top = holder;
          if (e.fix) {
            top = new THREE.Group(); top.add(holder);
            top.rotation.y = e.fix.rot ?? 0; top.scale.setScalar(e.fix.s ?? 1); top.position.set(e.fix.tx ?? 0, e.fix.ty ?? 0, e.fix.tz ?? 0);
          }
          // Ajuste de un admin: girar/escalar alrededor del centro del circuito y mover (en metros)
          let root = top;
          const fx = tw.fix ?? {};
          if (Number(fx.rot) || (Number(fx.s) && Number(fx.s) !== 1) || Number(fx.x) || Number(fx.y) || Number(fx.z)) {
            const piv = new THREE.Group(); piv.position.set(-center.x, 0, -center.z); piv.add(top);
            root = new THREE.Group(); root.add(piv);
            root.position.set(center.x + (Number(fx.x) || 0), Number(fx.y) || 0, center.z + (Number(fx.z) || 0));
            root.rotation.y = ((Number(fx.rot) || 0) * Math.PI) / 180; root.scale.setScalar(Number(fx.s) || 1);
          }
          scene.add(root); loaded.push(root);
          // Alturas del asfalto a lo largo de la vuelta
          const H = e.heights ?? [];
          const Hm = e.heights_m ?? []; // alturas ya en metros (medidas sobre el modelo alineado)
          if (Hm.length) for (let i = 0; i < N; i++) { const f = (i / N) * Hm.length, a = Math.floor(f) % Hm.length, b2 = (a + 1) % Hm.length, t = f - Math.floor(f); P[i].y = Hm[a] * (1 - t) + Hm[b2] * t; }
          else if (H.length) for (let i = 0; i < N; i++) { const f = (i / N) * H.length, a = Math.floor(f) % H.length, b2 = (a + 1) % H.length, t = f - Math.floor(f); P[i].y = (H[a] * (1 - t) + H[b2] * t) * k; }
          for (const c of tvCams) c.pos.y += P[c.i].y;
          // Eje real de la pista y ancho del asfalto (sacados del modelo)
          const res = (arr, i) => { const f = (i / N) * arr.length, a = Math.floor(f) % arr.length; return arr[a] + (arr[(a + 1) % arr.length] - arr[a]) * (f - Math.floor(f)); };
          if (e.center_off?.length) {
            const nrm = T.map((t) => [-t.z, t.x]);
            for (let i = 0; i < N; i++) { const o = res(e.center_off, i); P[i].x += nrm[i][0] * o; P[i].z += nrm[i][1] * o; if (e.pit_lat != null) pitLat[i] = e.pit_lat - o; }
            for (let i = 0; i < N; i++) T[i].copy(P[(i + 1) % N]).sub(P[(i - 1 + N) % N]).setY(0).normalize();
          } else if (e.pit_lat != null) pitLat.fill(e.pit_lat);
          // Tramos donde un admin corrió el eje (los bordes del asfalto se corren con él)
          const axb = sectionBias(tw.sections, 'axis', N, Lm);
          if (axb) {
            const nrm = T.map((t) => [-t.z, t.x]);
            for (let i = 0; i < N; i++) { P[i].x += nrm[i][0] * axb[i]; P[i].z += nrm[i][1] * axb[i]; pitLat[i] -= axb[i]; }
            for (let i = 0; i < N; i++) T[i].copy(P[(i + 1) % N]).sub(P[(i - 1 + N) % N]).setY(0).normalize();
          }
          if (e.half_width?.length) for (let i = 0; i < N; i++) HW[i] = res(e.half_width, i);
          drive = buildDrive(P, Lm, HW, baseLapMs, dOpts());
          // Bordes reales del asfalto: la trazada se acota entre ellos (nunca por afuera)
          if (e.edge_lo?.length && e.edge_hi?.length && e.center_off?.length) {
            edgeRef.current = { lo: e.edge_lo, hi: e.edge_hi, cen: e.center_off };
            for (let i2 = 0; i2 < N; i2++) {
              const mg = (margin ?? 2) * 0.9, c0 = res(e.center_off, i2), lo = res(e.edge_lo, i2) + mg, hi = res(e.edge_hi, i2) - mg;
              if (hi > lo) drive.off[i2] = Math.max(lo, Math.min(hi, c0 + drive.off[i2])) - c0;
            }
          }
          rebuildTrack();
          buildLine();
          buildRubber();
          deco.visible = false;
          // Barreras del modelo que quedan sobre la trazada (el modelo venía armado para otra variante del circuito):
          // se borran sólo esos triángulos, para que los autos no "atraviesen" neumáticos
          if (e.clear?.mat) {
            const re = new RegExp(e.clear.mat, 'i'), lim2 = (e.clear.m ?? 3.5) ** 2, cell = 12, grid = new Map();
            P.forEach((pp, i) => { const key = `${Math.floor(pp.x / cell)},${Math.floor(pp.z / cell)}`; if (!grid.has(key)) grid.set(key, []); grid.get(key).push(i); });
            const near = (x, z) => { const cx = Math.floor(x / cell), cz = Math.floor(z / cell); for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const i of grid.get(`${cx + dx},${cz + dz}`) ?? []) { const a = P[i], b = P[(i + 1) % N]; const vx = b.x - a.x, vz = b.z - a.z, L2 = vx * vx + vz * vz || 1; const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (z - a.z) * vz) / L2)); if ((a.x + vx * t - x) ** 2 + (a.z + vz * t - z) ** 2 < lim2) return true; } return false; };
            root.updateMatrixWorld(true);
            const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
            top.traverse((o) => {
              if (!o.isMesh) return;
              const mt = Array.isArray(o.material) ? o.material[0] : o.material;
              if (!re.test(mt?.name ?? '')) return;
              const g = o.geometry, pos = g.attributes.position, idx = g.index;
              const n = idx ? idx.count : pos.count, keep = [];
              for (let i = 0; i < n; i += 3) {
                const ia = idx ? idx.getX(i) : i, ib = idx ? idx.getX(i + 1) : i + 1, ic = idx ? idx.getX(i + 2) : i + 2;
                va.fromBufferAttribute(pos, ia).applyMatrix4(o.matrixWorld); vb.fromBufferAttribute(pos, ib).applyMatrix4(o.matrixWorld); vc.fromBufferAttribute(pos, ic).applyMatrix4(o.matrixWorld);
                if (!near((va.x + vb.x + vc.x) / 3, (va.z + vb.z + vc.z) / 3)) keep.push(ia, ib, ic);
              }
              if (keep.length < n) { const ng = g.clone(); ng.setIndex(keep); o.geometry = ng; }
            });
          }
          // Grilla de alturas: triángulos casi horizontales a menos de (ancho + 4 m) del eje y a ±1,5 m de su altura
          // (así no se toman puentes ni techos). Para cada celda de 1 m se queda el piso más alto.
          try {
            root.updateMatrixWorld(true);
            const cell = 12, near = new Map();
            P.forEach((pp, i) => { const key = `${Math.floor(pp.x / cell)},${Math.floor(pp.z / cell)}`; if (!near.has(key)) near.set(key, []); near.get(key).push(i); });
            const closest = (x, z) => { let bi = -1, bd = 1e18; const cx = Math.floor(x / cell), cz = Math.floor(z / cell); for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (const i of near.get(`${cx + dx},${cz + dz}`) ?? []) { const d = (P[i].x - x) ** 2 + (P[i].z - z) ** 2; if (d < bd) { bd = d; bi = i; } } return [bi, bd]; };
            const g2 = new Map(), A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
            root.traverse((o) => {
              if (!o.isMesh || !o.geometry?.attributes?.position) return;
              const pos = o.geometry.attributes.position, idx = o.geometry.index, n = idx ? idx.count : pos.count;
              for (let t = 0; t < n; t += 3) {
                A.fromBufferAttribute(pos, idx ? idx.getX(t) : t).applyMatrix4(o.matrixWorld);
                B.fromBufferAttribute(pos, idx ? idx.getX(t + 1) : t + 1).applyMatrix4(o.matrixWorld);
                C.fromBufferAttribute(pos, idx ? idx.getX(t + 2) : t + 2).applyMatrix4(o.matrixWorld);
                const ux = B.x - A.x, uy = B.y - A.y, uz = B.z - A.z, vx = C.x - A.x, vy = C.y - A.y, vz = C.z - A.z;
                const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, nl = Math.hypot(nx, ny, nz);
                if (!nl || Math.abs(ny) / nl < 0.85) continue;
                const mx = (A.x + B.x + C.x) / 3, mz = (A.z + B.z + C.z) / 3;
                const [bi, bd] = closest(mx, mz);
                if (bi < 0 || bd > (HW[bi] + 4) ** 2 || Math.abs((A.y + B.y + C.y) / 3 - P[bi].y) > 1.5) continue;
                const x0 = Math.ceil(Math.min(A.x, B.x, C.x) - 0.5), x1 = Math.floor(Math.max(A.x, B.x, C.x) + 0.5);
                const z0 = Math.ceil(Math.min(A.z, B.z, C.z) - 0.5), z1 = Math.floor(Math.max(A.z, B.z, C.z) + 0.5);
                if ((x1 - x0) * (z1 - z0) > 4000) continue;
                const den = vz * ux - vx * uz;
                if (!(Math.abs(den) > 1e-8)) continue; // triángulo degenerado: daría alturas NaN
                for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
                  const px = gx - A.x, pz = gz - A.z;
                  let u = (px * vz - vx * pz) / den, w = (ux * pz - px * uz) / den;
                  // celdas del borde del triángulo (a menos de medio metro) también cuentan
                  if (u < -0.05 || w < -0.05 || u + w > 1.05) continue;
                  u = Math.max(0, u); w = Math.max(0, w);
                  const h = A.y + u * uy + w * vy, key = `${gx},${gz}`, old = g2.get(key);
                  if (!Number.isFinite(h)) continue;
                  if (old == null || h > old) g2.set(key, h);
                }
              }
            });
            if (g2.size) hgrid = g2;
          } catch { /* sin grilla: los autos usan la altura del eje */ }
          if (e.ground) ground.material.color.set(e.ground);
          // El piso del mapa va por debajo del modelo (si no, tapa el asfalto cuando el modelo está más abajo de 0)
          const mb = new THREE.Box3().setFromObject(root);
          if (Number.isFinite(mb.min.y)) ground.position.y = Math.min(-0.5, mb.min.y - 0.6);
          setCirc({ status: 'listo', credit: e.credit, mb: e.size_mb });
        }, undefined, () => !disposed && setCirc({ status: 'error', credit: e.credit }));
      });
    }

    const statics = [];
    scene.traverse((o) => statics.push(o));
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.2, Math.max(6000, span * 4));
    renderer.setPixelRatio(pixelRatioFor(props.current.prefs?.quality));
    rendererRef.current = renderer;
    el.appendChild(renderer.domElement);
    Object.assign(renderer.domElement.style, { width: '100%', display: 'block', touchAction: 'none' });
    const view = { w: 1, h: 1 };
    const resize = () => {
      // En pantalla completa ocupa todo el alto disponible
      const isFull = el.parentElement?.classList.contains('map3d-full') || document.fullscreenElement === el.parentElement;
      const w = el.clientWidth, h = isFull ? Math.max(200, window.innerHeight) : height ?? Math.max(260, Math.min(window.innerHeight * 0.8, Math.round(w * 9 / 16)));
      view.w = w; view.h = h; renderer.setSize(w, h, false); renderer.domElement.style.height = h + 'px'; camera.aspect = w / h; camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize); ro.observe(el);
    window.addEventListener('resize', resize);
    document.addEventListener('fullscreenchange', resize);
    // Doble clic (o doble toque) sobre la imagen: pantalla completa
    const onDbl = () => toggleFullRef.current?.();
    renderer.domElement.addEventListener('dblclick', onDbl);

    // Vista general: se gira arrastrando, rueda para acercar
    const orbit = { yaw: 0.6, pitch: 0.75, dist: span * 0.95, drag: null };
    const onDown = (e) => { orbit.drag = { x: e.clientX, y: e.clientY, yaw: orbit.yaw, pitch: orbit.pitch }; renderer.domElement.setPointerCapture?.(e.pointerId); };
    const onMove = (e) => {
      if (!orbit.drag) return;
      orbit.yaw = orbit.drag.yaw - (e.clientX - orbit.drag.x) * 0.006;
      orbit.pitch = Math.max(0.2, Math.min(1.45, orbit.drag.pitch + (e.clientY - orbit.drag.y) * 0.004));
    };
    const onUp = () => { orbit.drag = null; };
    const onWheel = (e) => { if (props.current.mode !== 'overview') return; e.preventDefault(); orbit.dist = Math.max(span * 0.25, Math.min(span * 2.2, orbit.dist * (e.deltaY > 0 ? 1.1 : 0.9))); };
    renderer.domElement.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    // ── Autos (con nivel de detalle: el modelo completo de cerca, uno simple de lejos)
    const meshes = new Map();
    const labels = new Map();
    const lat = new Map();
    const smooth = new Map();
    // Para las pruebas automáticas (laboratorio 3D): posición y rumbo de cada auto, sólo lectura
    const P0 = P.map((p) => p.clone());
    el.__probe = { camera, renderer, meshes, smooth, scene, P, P0, k, get tr() { return tr; }, get drive() { return drive; }, loaded, Lm, N };
    const getMesh = (id) => {
      let m = meshes.get(id);
      if (m) return m;
      const d = props.current.info[id];
      m = new THREE.LOD();
      const far = procCar(new THREE.Color(d?.color ?? '#888888'));
      m.addLevel(far, 0);
      scene.add(m);
      meshes.set(id, m);
      manifest().then((mf) => { const e = mf[d?.team?.slug ?? d?.slug] ?? mf.default ?? { file: 'am26.glb', yaw: 0 }; return loadModel(e.file, e.yaw); }).then((model) => {
        if (!model) return;
        const clone = model.clone(true);
        paintLivery(clone, d?.team ?? { color_primary: d?.color });
        addHelmet(clone, d?.team ?? { color_primary: d?.color }, d?.helmet3d);
        // Fantasma (vuelta de la pole): transparente
        if (d?.ghost) clone.traverse((o) => { if (!o.material) return; o.material = (Array.isArray(o.material) ? o.material : [o.material]).map((mt) => { const c = mt.clone(); c.transparent = true; c.opacity = 0.35; c.depthWrite = false; return c; }); if (o.material.length === 1) o.material = o.material[0]; });
        m.levels.length = 0; m.clear();
        m.addLevel(clone, 0);
        m.addLevel(far, 140);
      });
      return m;
    };
    const labelFor = (id) => {
      let l = labels.get(id);
      if (!l) {
        const d = props.current.info[id];
        l = document.createElement('button');
        l.type = 'button';
        l.className = 'pov-label map3d-label';
        l.textContent = d?.code ?? (d?.name ?? '').split(' ').pop().slice(0, 3).toUpperCase();
        l.dataset.code = l.textContent; l.dataset.name = (d?.name ?? '').split(' ').pop();
        l.style.setProperty('--team', d?.color ?? '#888');
        l.addEventListener('click', () => { setFocus(id); onFollow?.(id); });
        el.appendChild(l); labels.set(id, l);
      }
      return l;
    };
    // Punto de la pista en la distancia s (splines: sin quiebres entre los puntos del trazado)
    const at = (s) => {
      const q = trackAt(tr, s);
      return { p: new THREE.Vector3(q.x, q.y, q.z), tan: new THREE.Vector3(q.tx, 0, q.tz), i: q.i, roff: q.off, hw: q.hw };
    };

    // ── Incidentes: trompos, pasadas de largo, accidentes, abandonos y toques (se animan donde está el auto en ese momento)
    const INC = { spin: 2800, error: 3400, crash: 1600, dnf: 2500, collision: 1300 };
    const seenEv = new Set();
    const anims = new Map();     // id → { kind, at, dur, out, dir, s0, bump }
    const parked = new Map();    // id → { s, lat, yaw, until } autos accidentados o parados al costado
    const smokeGeo = new THREE.SphereGeometry(1, 8, 6);
    const smokeMat = new THREE.MeshBasicMaterial({ color: 0x3a3a3a, transparent: true, opacity: 0.35, depthWrite: false });
    const sparks = [];
    const sparkGeo = new THREE.BufferGeometry();
    // Partículas: se reutiliza el mismo buffer (antes se creaba uno nuevo por cuadro y la memoria de video crecía)
    const setPoints = (g, arr) => {
      let a = g.getAttribute('position');
      if (!a || a.array.length < arr.length) { a = new THREE.BufferAttribute(new Float32Array(Math.max(384, Math.ceil(arr.length * 1.5 / 3) * 3)), 3); a.setUsage(THREE.DynamicDrawUsage); if (g.getAttribute('position')) g.dispose(); g.setAttribute('position', a); }
      a.array.set(arr); a.needsUpdate = true; g.setDrawRange(0, arr.length / 3);
    };
    const sparkPts = new THREE.Points(sparkGeo, new THREE.PointsMaterial({ color: 0xffb02e, size: 0.25, transparent: true, depthWrite: false })); sparkPts.frustumCulled = false;
    scene.add(sparkPts);
    // Partículas sueltas (en el mundo): humo de bloqueos, agua que levantan los autos con lluvia y chispas del piso
    const FX_MAX = 2200;
    const fx = { smoke: [], spray: [], spark: [] };
    const fxMk = (color, size, opacity) => { const g = new THREE.BufferGeometry(); const pts = new THREE.Points(g, new THREE.PointsMaterial({ color, size, transparent: true, opacity, depthWrite: false })); pts.frustumCulled = false; scene.add(pts); return { g, pts }; };
    const fxObj = { smoke: fxMk(0xcfcfcf, 1.6, 0.5), spray: fxMk(0xdfe8f2, 1.1, 0.35), spark: fxMk(0xffc040, 0.18, 0.95) };
    const fxEmit = (kind, x, y, z, vx, vy, vz, life) => { const a = fx[kind]; if (a.length < FX_MAX) a.push([x, y, z, vx, vy, vz, 0, life]); };
    const lockFx = new Map(); // id → hasta cuándo echa humo (bloqueo)
    let incidentFocus = null;    // el director corta al último incidente
    const outSide = (i) => {     // hacia afuera de la curva (en coordenadas laterales)
      const a = P[(i - 6 + N) % N], b = P[(i + 6) % N], m = P[i];
      const nxx = -T[i].z, nzz = T[i].x;
      const bend = ((a.x + b.x) / 2 - m.x) * nxx + ((a.z + b.z) / 2 - m.z) * nzz;
      return bend > 0 ? -1 : 1;
    };
    let fastestId = null;
    const checkEvents = (now, sNow) => {
      const { events: evs, simT: st } = props.current;
      if (!evs || st == null) return;
      for (const e of evs) {
        if (e.t > st || seenEv.has(e.seq)) continue;
        seenEv.add(e.seq);
        const ids = e.drivers ?? [];
        if (st - e.t > 8000) continue;
        if (e.kind === 'lockup' && ids[0] != null) lockFx.set(ids[0], now + 700);
        if (INC[e.kind]) ids.forEach((id, n) => {
          const sn = sNow[id];
          if (sn == null) return;
          const i = Math.floor((((sn / Lm) % 1 + 1) % 1) * N) % N;
          anims.set(id, { kind: e.kind, at: now, dur: INC[e.kind], out: outSide(i), dir: (e.seq + n) % 2 ? 1 : -1, s0: sn, bump: n === 0 ? 1 : -1 });
        });
        const H = huds.current;
        if (e.kind === 'fastest' && ids[0] != null && /Vuelta rápida para|mejor tiempo|se pone primero/.test(e.text ?? '')) {
          fastestId = ids[0];
          const m = (e.text ?? '').match(/(?:(\d+):)?(\d{1,2})\.(\d{3})/);
          const sec = m ? Number(m[1] ?? 0) * 60 + Number(m[2]) + Number(m[3]) / 1000 : 0;
          const d = props.current.info[ids[0]];
          const parts = (d?.name ?? '').split(' ');
          if (sec > 0) loop.fastest = { id: ids[0], sec };
          const qseg = props.current.session === 'clasificacion' ? (props.current.quali?.seg ?? 'Q1').toLowerCase() : null;
          if (H && qseg && props.current.prefs?.fastest && st - e.t < 6000 && sec > 0) H.fastest.showFastestLap({ firstName: parts.length > 1 ? parts.slice(0, -1).join(' ') : '', lastName: (parts.at(-1) ?? '').toUpperCase(), driverCode: codeOf(d), teamId: String(d?.team?.id ?? 'liga'), lapTimeSec: sec, durationSec: 5.5, sessionType: qseg });
        }
        if (e.kind === 'radio' && H && props.current.prefs?.radio && st - e.t < 6000) {
          const txt = (e.text ?? '').replace(/^📻\s*/, '');
          const d = props.current.info[ids[0]];
          const body = txt.includes(':') ? txt.slice(txt.indexOf(':') + 1).trim() : txt;
          H.radio.showTransmission({ driverName: (d?.name ?? 'Equipo').split(' ').pop(), driverNumber: d?.num ?? d?.number ?? '', teamId: String(d?.team?.id ?? 'liga'), label: 'RADIO', lines: [{ speaker: 'driver', text: body.replace(/^«|»$/g, '') }], durationSec: 6.5 });
        }
        // Ganador (pack v4): al cruzar la meta, con la foto del piloto; después, la vuelta rápida de la carrera
        if (e.kind === 'finish' && H && /gana el/.test(e.text ?? '') && ids[0] != null && st - e.t < 12000 && props.current.prefs?.victory !== false) {
          const d = props.current.info[ids[0]], parts = (d?.name ?? '').split(' ');
          const second = (props.current.carsRef?.current ?? []).find((c) => c.pos === 2);
          const tl = props.current.totalLaps;
          try {
            H.victory.showVictory({ firstName: parts.length > 1 ? parts.slice(0, -1).join(' ') : '', lastName: (parts.at(-1) ?? '').toUpperCase(), driverCode: codeOf(d), teamId: String(d?.team?.id ?? 'liga'),
              driverPhotoUrl: d?.photo ?? null, headline: 'GANADOR', grandPrixName: props.current.raceName || '', lapSummary: tl ? `VUELTA ${tl}/${tl}` : '',
              winningMargin: second?.gapMs != null ? `+${(second.gapMs / 1000).toFixed(3)} s` : '', durationSec: 10 });
          } catch { /* sin cartel */ }
          loop.flEndAt = now + 10500;
        }
        // Análisis de largada: tiempos de reacción (los tres mejores y el más lento), 9 segundos
        if (e.kind === 'reaction' && H && props.current.prefs?.start !== false && st - e.t < 9000) {
          const vals = [...(e.text ?? '').matchAll(/(\d+,\d{3}) s/g)].map((m) => Number(m[1].replace(',', '.')));
          const drivers = ids.map((id, n) => { const x = props.current.info[id]; return { code: codeOf(x), lastName: (x?.name ?? '').split(' ').pop().toUpperCase(), teamId: String(x?.team?.id ?? 'liga'), reactionTimeSec: vals[n] }; }).filter((x) => Number.isFinite(x.reactionTimeSec));
          if (drivers.length) { try { H.start.setData({ title: 'ANÁLISIS DE LARGADA', subtitle: 'TIEMPO DE REACCIÓN', drivers }); H.start.setVisible(true); loop.startUntil = now + 9000; } catch { /* sin cartel */ } }
        }
        // Dirección de carrera (sanciones, límites de pista, incidentes investigados)
        if (H && props.current.prefs?.rc !== false && st - e.t < 6000 && (e.kind === 'penalty' || e.kind === 'limits' || (e.kind === 'collision' && ids.length > 1))) {
          const d = props.current.info[ids[0]], d2 = props.current.info[ids[1]];
          const last = (x) => (x?.name ?? '').split(' ').pop().toUpperCase();
          const secs = Number(((e.text ?? '').match(/(\d+)\s*segundos/) ?? [])[1]);
          try {
            if (e.kind === 'penalty' && d) {
              const parts = (d.name ?? '').split(' ');
              H.rc.showMessage({ type: 'time_penalty', penaltySeconds: secs || 5, driverFirstName: parts.length > 1 ? parts.slice(0, -1).join(' ') : '', driverLastName: last(d), driverCode: codeOf(d), carNumber: d.num ?? d.number ?? '', teamId: String(d.team?.id ?? 'liga'),
                reason: /límites/.test(e.text) ? 'LÍMITES DE PISTA' : /colisión/.test(e.text) ? 'PROVOCAR UNA COLISIÓN' : /compuestos/.test(e.text) ? 'NO USAR DOS COMPUESTOS' : undefined });
            } else if (e.kind === 'penalty') H.rc.showMessage({ type: 'stewards_notice', header: 'COMISARIOS:', detail: (e.text ?? '').replace(/^\W+/, '').toUpperCase().slice(0, 90) });
            else if (e.kind === 'limits' && d) H.rc.showMessage({ type: 'noted', drivers: [last(d)], reason: 'LÍMITES DE PISTA' });
            else if (e.kind === 'collision' && d && d2) H.rc.showMessage({ type: 'under_investigation', drivers: [last(d), last(d2)], reason: 'CONTACTO ENTRE AUTOS' });
          } catch { /* cartel no disponible */ }
        }
        if (!INC[e.kind]) continue;
        if (ids.length) incidentFocus = { id: ids[0], until: now + 9000 };
        if (e.kind === 'collision' && ids.length) sparkBurst(ids, now);
      }
    };
    const sparkBurst = (ids, now) => { for (const id of ids) sparks.push({ id, at: now, pts: Array.from({ length: 40 }, () => [Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5, (Math.random() - 0.5) * 9, 2 + Math.random() * 4, (Math.random() - 0.5) * 9]) }); };
    const ease = (u) => u * u * (3 - 2 * u);

    // ── Director: a quién mostrar y con qué cámara
    const dir = { target: null, cam: 'tv', until: 0 };
    const pickDirector = (now, list, posOf) => {
      if (incidentFocus && now < incidentFocus.until && dir.target !== incidentFocus.id && !props.current.focus) { dir.until = 0; }
      if (now < dir.until && list.some((c) => c.id === dir.target)) return;
      const run = list.filter((c) => c.kind !== 'pit').sort((a, b) => (posOf[a.id] ?? 99) - (posOf[b.id] ?? 99));
      let best = null, bestGap = 45;
      for (let i = 1; i < Math.min(run.length, 14); i++) {
        const gap = wrapD(run[i - 1].s - run[i].s, Lm);
        if (gap > 0 && gap < bestGap) { bestGap = gap; best = run[i]; }
      }
      dir.target = props.current.focus ?? (incidentFocus && now < incidentFocus.until ? incidentFocus.id : null) ?? best?.id ?? run[0]?.id ?? null;
      const opts = ['tv', 'tv', 'chase', 'heli', 'tv', 'onboard'];
      dir.cam = incidentFocus && now < incidentFocus.until && dir.target === incidentFocus.id ? (rnd() < 0.6 ? 'tv' : 'heli') : opts[Math.floor(rnd() * opts.length)];
      const pace = props.current.prefs?.director === 'rapido' ? 0.55 : props.current.prefs?.director === 'lento' ? 1.7 : 1;
      dir.until = now + (7000 + rnd() * 6000) * pace;
    };

    const pitGhost = new Map(), pitSeen = new Map();
    const scCar = { mesh: null, s: null, latS: null, leaving: false, until: 0, lights: [] };
    if (el.__probe) el.__probe.sc = scCar;
    let raf, last = performance.now(), hudAt = 0, tvIdx = 0;
    const v = new THREE.Vector3();
    const camPos = new THREE.Vector3(center.x, span, center.z), camLook = new THREE.Vector3(center.x, 0, center.z);
    let lastMode = null, lastTarget = null, lastTv = -1;
    const ck = makeClock(), rel = new THREE.Vector3(), relLook = new THREE.Vector3(), camYaw = { v: null };
    // Fluidez primero (calidad «Automática»): si los cuadros llegan tarde baja la resolución de a poco; si bajarla no
    // ayuda (el freno no es la placa de video), vuelve a la de antes y no insiste
    const pc0 = { n: 0, sum: 0, from: 0, scale: 1, before: null, stop: false, ups: 0, good: 0 };
    const setScale = (x) => { pc0.scale = x; renderer.setPixelRatio(pixelRatioFor('auto') * x); resize(); };
    const pace = (d, now) => {
      if ((props.current.prefs?.quality ?? 'auto') !== 'auto') { if (pc0.scale !== 1) pc0.scale = 1; return; }
      if (!pc0.from) pc0.from = now + 4000; // los primeros segundos carga modelos: no cuentan
      if (now < pc0.from || d > 0.5 || document.hidden) return;
      pc0.n += 1; pc0.sum += d;
      if (pc0.sum < 2) return;
      const ms = (pc0.sum / pc0.n) * 1000; pc0.n = 0; pc0.sum = 0;
      if (pc0.before != null) {
        const worse = ms > pc0.before.ms * 0.93; const old = pc0.before.scale; pc0.before = null;
        if (worse) { pc0.stop = true; setScale(old); return; }
      }
      if (ms > 21 && !pc0.stop && pc0.scale > 0.5) { pc0.before = { ms, scale: pc0.scale }; pc0.good = 0; setScale(Math.max(0.5, pc0.scale * 0.8)); }
      else if (ms < 17.2 && pc0.scale < 1 && pc0.ups < 2) { pc0.good += 1; if (pc0.good >= 8) { pc0.good = 0; pc0.ups += 1; setScale(Math.min(1, pc0.scale * 1.2)); } }
    };
    const loop = (now) => {
      const realDt = Math.max(0, (now - last) / 1000), dt = Math.min(0.1, realDt); last = now;
      pace(realDt, now);
      const { carsRef: cr, mode: md, focus: fid, names: nm, telemetry: tele, rain: wet } = props.current;
      // Lluvia: cielo gris y niebla más cerca
      const skyC = wet ? 0x6f7680 : 0x8fb4dd;
      if (scene.background.getHex() !== skyC) { scene.background.setHex(skyC); scene.fog.color.setHex(skyC); hemi.intensity = wet ? 0.7 : 1; sun.intensity = wet ? 0.5 : 1.4; }

      // Posiciones: se suaviza en el tiempo (el dato llega a saltos) y después se reparte la distancia según la velocidad
      // física del lugar (frena antes de las curvas, acelera en las rectas) sin cambiar los tiempos de sector.
      const pc = props.current.clock?.(), ckT = pc && Number.isFinite(pc.t) ? tick(ck, pc.t, pc.rate ?? 1, realDt) : null;
      const raw = (cr.current ?? []).filter((c) => c.kind !== 'dnf' && c.kind !== 'garage'); // los del garaje sólo van en la torre
      const posOf = {};
      const wanted = raw.map((c) => {
        posOf[c.id] = c.pos;
        let sm = smooth.get(c.id);
        if (!sm) { sm = { f: makeFollower(), g: makeGlide(), lat: null, latV: 0, yaw: null, spd: 0, sw: null, swAt: null }; smooth.set(c.id, sm); }
        // Avance continuo (en vueltas "de tiempo") y después a distancia según la física del lugar
        // Con el camino conocido (transmisión y repetición) se dibuja el lugar exacto de este cuadro; si no, se estima
        const lapMs0 = Number(baseLapMs) || 90000;
        let sT = c.at && ckT != null ? glide(sm.g, c.at, ckT, dt, lapMs0, ck.jump) : null;
        if (sT != null) { sm.f.s = sT; sm.f.rate = sm.f.v = sm.g.rate; sm.f.hist = []; sm.f.tgt = sT; sm.f.tAt = now; } else { sm.g.s = null; sT = follow(sm.f, c.prog ?? c.frac ?? 0, now, dt, lapMs0); }
        const sw = drive.warp(sT, props.current.timing) * Lm;
        // Velocidad real del auto en pantalla (para el sonido y el velocímetro)
        const el3 = sm.swAt != null ? (now - sm.swAt) / 1000 : 0;
        if (sm.sw != null && el3 > 0.001) { const ins = Math.abs(wrapD(sw - sm.sw, Lm)) / el3; if (ins < 140) sm.spd += (ins - sm.spd) * Math.min(1, el3 * 6); }
        sm.sw = sw; sm.swAt = now;
        return { id: c.id, s: ((sw % Lm) + Lm) % Lm, kind: c.kind };
      });
      // Al garaje: el que venía por la calle de boxes no desaparece de golpe; sigue a 80 km/h hasta su box (6 s)
      {
        const here = new Set(wanted.map((w) => w.id));
        for (const [id, g] of pitGhost) {
          if (here.has(id)) { pitGhost.delete(id); continue; }
          if (now > g.until) continue; // ya llegó al box: queda en el garaje (no se vuelve a armar) hasta que salga
          g.s = (g.s + 22 * dt) % Lm;
          wanted.push({ id, s: g.s, kind: 'pit' });
        }
        for (const [id, g] of pitSeen) if (!here.has(id) && !pitGhost.has(id) && now - g.at < 400) pitGhost.set(id, { s: g.s, until: now + 6000 });
        pitSeen.clear();
        for (const w of wanted) if (w.kind === 'pit') pitSeen.set(w.id, { s: w.s, at: now });
      }
      checkEvents(now, Object.fromEntries(wanted.map((w) => [w.id, w.s])));
      // Minimapa 2D: mismo recorrido suavizado, en puntos sobre el trazado
      const mp = miniPath.current;
      if (mp && now - (loop.miniAt ?? 0) > 60) {
        loop.miniAt = now;
        if (!miniLen.current) { try { miniLen.current = mp.getTotalLength(); } catch { miniLen.current = 0; } }
        if (miniLen.current > 0) {
          const seenM = new Set();
          for (const w of wanted) {
            const el = miniDots.current.get(w.id);
            if (!el) continue;
            seenM.add(w.id);
            const p = trackPoint(mp, miniLen.current, w.s / Lm);
            el.setAttribute('cx', p.x.toFixed(1));
            el.setAttribute('cy', p.y.toFixed(1));
            el.style.display = '';
          }
          for (const [id, el] of miniDots.current) if (!seenM.has(id)) el.style.display = 'none';
        }
      }
      // Los accidentados quedan donde chocaron un rato (aunque ya figuren como abandono)
      for (const c of (cr.current ?? [])) {
        if (c.kind !== 'dnf' || parked.has(c.id)) continue;
        const sm = smooth.get(c.id);
        if (sm?.sw != null && (anims.get(c.id)?.kind === 'crash' || anims.get(c.id)?.kind === 'dnf')) {
          const a = anims.get(c.id);
          parked.set(c.id, { s: ((a.s0 + 25) % Lm + Lm) % Lm, lat: a.out * (HW[Math.floor((((a.s0 / Lm) % 1) + 1) % 1 * N) % N] + (a.kind === 'crash' ? 9 : 3.5)), yaw: null, until: now + 120000, crash: a.kind === 'crash' });
        }
      }
      // Los que están en boxes no se cruzan con los de pista
      const onTrack = wanted.filter((w) => w.kind !== 'pit' && w.kind !== 'ghost' && !anims.has(w.id)); // el fantasma (vuelta de la pole) no choca con nadie
      const tf = traffic(lat, onTrack.map((w) => { const q = trackAt(tr, w.s); return { id: w.id, s: w.s, off: q.off, lim: Math.max(0.5, q.hw - 1.4), rate: smooth.get(w.id)?.f?.rate ?? 0, latNow: smooth.get(w.id)?.lat ?? undefined }; }), Lm, dt);
      const out = [...onTrack.map((w) => ({ id: w.id, s: tf.get(w.id).s, lat: tf.get(w.id).lane })), ...wanted.filter((w) => w.kind === 'pit' || w.kind === 'ghost' || anims.has(w.id)).map((w) => ({ id: w.id, s: w.s, lat: w.kind === 'ghost' ? 0 : lat.get(w.id)?.lane ?? 0 }))];
      const kindOf = Object.fromEntries(wanted.map((w) => [w.id, w.kind]));
      const seen = new Set();
      const place = {};
      const tyreById = new Map((cr?.current ?? []).map((c) => [c.id, c.tyre]));
      for (const r of out) {
        const m = getMesh(r.id); seen.add(r.id);
        setTyres(m.levels[0]?.object, tyreById.get(r.id)); // flanco con el color del compuesto que lleva
        const sm = smooth.get(r.id);
        // Incidente en curso: el auto se retrasa (pierde tiempo) y se puede ir afuera de la pista
        const an = anims.get(r.id);
        let u = 0, sUse = r.s;
        if (an) {
          u = (now - an.at) / an.dur;
          const hold = an.kind === 'crash' || an.kind === 'dnf';
          if (u >= 1 && !hold) { if (u > 1.8) anims.delete(r.id); }
          const k2 = hold ? Math.min(1, u) : u < 1 ? 0.25 : Math.min(1, 0.25 + 0.75 * ease((u - 1) / 0.8));
          sUse = hold ? an.s0 + 25 * ease(Math.min(1, u)) : an.s0 + wrapD(r.s - an.s0, Lm) * k2;
          if (!hold && u > 1.8) sUse = r.s;
        }
        const { p, tan, i, roff, hw } = at(sUse);
        // Lateral: trazada + carril para pasar, siempre dentro del asfalto; en boxes, la calle de boxes
        const inPit = kindOf[r.id] === 'pit';
        const ed = edgeRef.current;
        const latWant = (s2, i2, roff2, hw2) => {
          let w = inPit ? pitLat[i2] : Math.max(-(hw2 - 0.8), Math.min(hw2 - 0.8, roff2 + r.lat));
          if (!inPit && ed) { const c0 = resArr(ed.cen, i2), lo = resArr(ed.lo, i2) + 0.7, hi = resArr(ed.hi, i2) - 0.7; if (hi > lo) w = Math.max(lo, Math.min(hi, c0 + w)) - c0; }
          return w;
        };
        const want = latWant(sUse, i, roff, hw);
        // La trazada (roff) se sigue exacta, como parte del camino; lo único que se corre "con volante" es el desvío de
        // la trazada (carril para pasar, entrada a boxes). Antes la trazada y el carril iban juntos en un resorte con
        // tope de velocidad: en las curvas el auto no llegaba a seguir la trazada y doblaba duro y de costado.
        const laneWant = want - roff;
        if (sm.lane == null) { sm.lane = laneWant; sm.latV = 0; }
        {
          const v = Math.max(5, sm.spd || 30);
          const vMax = inPit ? 2.2 : Math.max(1.5, Math.min(5.5, v * 0.09));
          const aMax = inPit ? 2.5 : 6;
          const dl = laneWant - sm.lane;
          // Velocidad lateral que permite frenar el costado justo al llegar (v² = 2·a·d), sin pasar vMax: arranca y
          // termina suave, en "S"
          const vDes = Math.sign(dl) * Math.min(vMax, Math.sqrt(2 * aMax * 0.8 * Math.abs(dl)), Math.abs(dl) * 3);
          sm.latV += Math.max(-aMax * dt, Math.min(aMax * dt, vDes - sm.latV));
          sm.lane += sm.latV * dt;
        }
        sm.lat = roff + sm.lane;
        let latDraw = sm.lat, yawAdd = 0;
        if (an) {
          const uu = Math.min(1, u);
          if (an.kind === 'spin') { latDraw += an.out * (hw * 0.4 + 6) * Math.sin(Math.PI * uu); yawAdd = an.dir * Math.PI * 2 * ease(uu); }
          else if (an.kind === 'error') { latDraw += an.out * (hw * 0.5 + 6) * Math.sin(Math.PI * uu); yawAdd = an.out * 0.25 * Math.sin(Math.PI * 2 * uu); }
          else if (an.kind === 'crash') { latDraw += an.out * (hw + 9) * ease(uu); yawAdd = an.dir * Math.PI * 1.4 * ease(uu); }
          else if (an.kind === 'dnf') { latDraw += an.out * 3.5 * ease(uu); }
          else if (an.kind === 'collision') { latDraw += an.bump * 1.3 * Math.sin(Math.PI * uu); yawAdd = 0.3 * Math.sin(uu * 20) * (1 - uu) * an.bump; }
        }
        const x = p.x - tan.z * latDraw, z = p.z + tan.x * latDraw;
        // Rumbo: la tangente del recorrido real (trazada + desplazamiento lateral unos metros más adelante)
        // Tangente centrada en el auto (medio paso atrás y medio adelante): exacta en las curvas cerradas; con el punto
        // sólo adelante, en las horquillas (radio ~15 m) el auto quedaba apuntando hacia adentro, como de costado.
        const look = Math.max(2.5, Math.min(8, (sm.spd || 30) * 0.1)), vSp = Math.max(5, sm.spd || 30);
        const q2 = trackAt(tr, sUse + look), q0 = trackAt(tr, sUse - look);
        const lat2 = q2.off + sm.lane + (latDraw - sm.lat) + sm.latV * (look / vSp);
        const lat0 = q0.off + sm.lane + (latDraw - sm.lat) - sm.latV * (look / vSp);
        const x2 = q2.x - q2.tz * lat2, z2 = q2.z + q2.tx * lat2, x0 = q0.x - q0.tz * lat0, z0 = q0.z + q0.tx * lat0;
        const yawTo = Math.atan2(x2 - x0, z2 - z0);
        // Rumbo: la velocidad de giro sigue a la de la trazada (sin atraso) y cambia suave, como un volante; una corrección
        // chica lo mantiene alineado. Antes se filtraba el rumbo con atraso (en las curvas quedaba ~7° de costado).
        if (sm.yaw == null) { sm.yaw = yawTo; sm.yr = 0; sm.yawTo0 = yawTo; }
        if (dt > 0) {
          const ff = Math.max(-2.5, Math.min(2.5, Math.atan2(Math.sin(yawTo - sm.yawTo0), Math.cos(yawTo - sm.yawTo0)) / dt));
          sm.yawTo0 = yawTo;
          sm.yr += (ff - sm.yr) * Math.min(1, dt * 6);
          const err = Math.atan2(Math.sin(yawTo - sm.yaw), Math.cos(yawTo - sm.yaw));
          if (Math.abs(err) > 0.8) { sm.yaw = yawTo; sm.yr = ff; } // salto (repetición, boxes): sin dar la vuelta en el aire
          else sm.yaw += (sm.yr + err * 4) * dt;
        }
        m.position.set(x, floorAt(x, z, p.y) + 0.02, z);
        m.rotation.order = 'YXZ';
        m.rotation.y = sm.yaw + yawAdd;
        // Carrocería: se inclina hacia afuera en las curvas (aceleración lateral) y cabecea al frenar/acelerar
        if (dt > 0) {
          const v0 = Math.max(0, sm.spd || 0);
          const yr0 = sm.prevYaw2 == null ? 0 : Math.atan2(Math.sin(sm.yaw - sm.prevYaw2), Math.cos(sm.yaw - sm.prevYaw2)) / dt;
          sm.prevYaw2 = sm.yaw;
          const ax = sm.prevSpd == null ? 0 : (v0 - sm.prevSpd) / dt; sm.prevSpd = v0;
          const rollT = Math.max(-0.05, Math.min(0.05, (v0 * yr0) / 9.81 * 0.012));
          const pitchT = Math.max(-0.03, Math.min(0.03, (ax / 9.81) * 0.012));
          sm.roll = (sm.roll ?? 0) + (rollT - (sm.roll ?? 0)) * Math.min(1, dt * 5);
          sm.pitch = (sm.pitch ?? 0) + (pitchT - (sm.pitch ?? 0)) * Math.min(1, dt * 5);
          m.rotation.z = an ? 0 : sm.roll; m.rotation.x = an ? 0 : -sm.pitch;
        }
        m.visible = true;
        // Efectos de cada auto: agua con lluvia, humo al bloquear, chispas en las rectas rápidas, luz trasera con lluvia
        if (dt > 0 && props.current.prefs?.quality !== 'baja') {
          const v = Math.max(0, sm.spd || 0), fxx = Math.sin(sm.yaw), fxz = Math.cos(sm.yaw);
          const rx = m.position.x - fxx * 2.6, rz = m.position.z - fxz * 2.6, ry = m.position.y;
          if (wet && v > 25 && Math.random() < Math.min(1, v / 60) * dt * 40) for (let k = 0; k < 2; k++) fxEmit('spray', rx + (Math.random() - 0.5) * 1.6, ry + 0.4, rz + (Math.random() - 0.5) * 1.6, -fxx * v * 0.25 + (Math.random() - 0.5) * 2, 1.5 + Math.random() * 2, -fxz * v * 0.25 + (Math.random() - 0.5) * 2, 0.9);
          if ((lockFx.get(r.id) ?? 0) > now) for (let k = 0; k < 3; k++) fxEmit('smoke', m.position.x + fxx * 1.6 + (Math.random() - 0.5), ry + 0.3, m.position.z + fxz * 1.6 + (Math.random() - 0.5), (Math.random() - 0.5) * 1.5, 0.8 + Math.random(), (Math.random() - 0.5) * 1.5, 1.6);
          if (!wet && v > 72 && Math.random() < dt * 1.2) for (let k = 0; k < 8; k++) fxEmit('spark', m.position.x + (Math.random() - 0.5) * 0.8, ry + 0.05, m.position.z + (Math.random() - 0.5) * 0.8, -fxx * v * 0.6 + (Math.random() - 0.5) * 6, Math.random() * 2.5, -fxz * v * 0.6 + (Math.random() - 0.5) * 6, 0.35);
          // Luz roja trasera: prendida y titilando con lluvia
          if (!m.userData.rainLight) { const l = new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2020 })); l.position.set(0, 0.62, -2.45); m.add(l); m.userData.rainLight = l; }
          m.userData.rainLight.visible = !!wet && Math.floor(now / 160) % 2 === 0;
        }
        // Ruedas: giran según lo que avanza el auto y las delanteras doblan con la curva (modelo con ruedas sueltas)
        {
          const body = m.levels?.[0]?.object;
          if (body && body.userData.wh === undefined) {
            const w = ['wheel_fl', 'wheel_fr', 'wheel_bl', 'wheel_br'].map((nm) => body.getObjectByName(nm));
            body.userData.wh = w.every(Boolean) ? w : null;
            if (body.userData.wh) for (const o of body.userData.wh) o.rotation.order = 'YXZ';
          }
          const wh = body?.userData.wh;
          if (wh && dt > 0) {
            const v = Math.max(0, sm.spd || 0);
            sm.spin = ((sm.spin ?? 0) + (v * dt) / 0.36) % (Math.PI * 2);
            const yr = sm.prevYaw == null ? 0 : Math.atan2(Math.sin(sm.yaw - sm.prevYaw), Math.cos(sm.yaw - sm.prevYaw)) / dt;
            sm.prevYaw = sm.yaw;
            const steerT = v > 3 ? Math.max(-0.35, Math.min(0.35, Math.atan((yr * 3.6) / v))) : 0;
            sm.steer = (sm.steer ?? 0) + (steerT - (sm.steer ?? 0)) * Math.min(1, dt * 8);
            for (let q = 0; q < 4; q++) { wh[q].rotation.x = sm.spin; wh[q].rotation.y = q < 2 ? sm.steer : 0; }
          }
        }
        place[r.id] = { p: m.position, tan, s: r.s, i, spd: sm.spd };
      }
      for (const [id, pk] of parked) {
        if (now > pk.until) { parked.delete(id); pk.smoke?.forEach((x) => scene.remove(x)); continue; }
        if (seen.has(id)) continue;
        const m = getMesh(id); seen.add(id);
        const { p, tan } = at(pk.s);
        { const px2 = p.x - tan.z * pk.lat, pz2 = p.z + tan.x * pk.lat; m.position.set(px2, floorAt(px2, pz2, p.y) + 0.02, pz2); }
        if (pk.yaw == null) pk.yaw = Math.atan2(tan.x, tan.z) + (pk.crash ? 2.4 : 0.3);
        m.rotation.y = pk.yaw; m.visible = true;
        place[id] = { p: m.position, tan, s: pk.s, i: Math.floor((((pk.s / Lm) % 1) + 1) % 1 * N) % N, spd: 0 };
        // Humo
        if (!pk.smoke) pk.smoke = Array.from({ length: 6 }, (_, n) => { const sm2 = new THREE.Mesh(smokeGeo, smokeMat); sm2.userData.o = n; scene.add(sm2); return sm2; });
        pk.smoke.forEach((sm2) => { const ph = ((now / 1000 + sm2.userData.o * 0.5) % 3) / 3; sm2.position.set(m.position.x + ph * 2, m.position.y + 0.6 + ph * 5, m.position.z + ph * 1.5); sm2.scale.setScalar(0.6 + ph * 2.2); });
      }
      // ── Safety Car (modelo de kevin, CC BY 4.0): va 80 m delante del líder mientras dura; al terminar se va a boxes
      {
        const evs = props.current.events ?? [], st = props.current.simT;
        let fl = null;
        if (st != null) for (const e of evs) if (e.t <= st && ['sc', 'vsc', 'sc_end', 'vsc_end', 'restart', 'red', 'green'].includes(e.kind)) fl = e;
        const scOn = fl?.kind === 'sc' || fl?.kind === 'sc_end', scAway = fl?.kind === 'restart';
        const leadId = Object.keys(posOf).find((id) => posOf[id] === 1);
        const lp = leadId != null ? place[leadId] : null;
        if (scOn && !scCar.mesh) {
          scCar.mesh = new THREE.Group(); scene.add(scCar.mesh);
          loadModel('safety-car.glb', 0).then((mdl) => {
            if (!mdl || !scCar.mesh) return;
            const c = mdl.clone(true); c.scale.setScalar(4.47 / 5.6);
            c.traverse((o) => { if (o.material) o.material = Array.isArray(o.material) ? o.material.map((x) => x.clone()) : o.material.clone(); const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []; for (const mt of ms) if (/safety_light|light_red/i.test(mt.name ?? '')) { mt.emissive = mt.emissive ?? new THREE.Color(); scCar.lights.push(mt); } });
            scCar.mesh.add(c);
          });
        }
        if (scOn && lp) {
          const want = lp.s + 80;
          if (scCar.s == null) { scCar.s = want; scCar.latS = null; }
          scCar.s = ((scCar.s + Math.max(0, wrapD(want - scCar.s, Lm)) * Math.min(1, dt * 1.5)) % Lm + Lm) % Lm;
          scCar.leaving = false; scCar.until = 0;
        } else if (!scOn && scCar.s != null) {
          // En la relanzada se adelanta y entra a boxes al final de la vuelta; si no, sale enseguida
          const far = scAway && !scCar.until && scCar.s / Lm < 0.93;
          if (!far && !scCar.until) scCar.until = now + 7000;
          scCar.s = (scCar.s + (far ? 68 : 30) * dt) % Lm; scCar.leaving = !far;
          if (now > scCar.until) scCar.s = null;
        }
        if (scCar.mesh) {
          scCar.mesh.visible = scCar.s != null;
          if (scCar.s != null) {
            const { p, tan, i, roff } = at(scCar.s);
            const lt = scCar.leaving ? pitLat[i] : roff;
            scCar.latS = scCar.latS == null ? lt : scCar.latS + (lt - scCar.latS) * Math.min(1, dt * 1.2);
            const x = p.x - tan.z * scCar.latS, z = p.z + tan.x * scCar.latS;
            scCar.mesh.position.set(x, floorAt(x, z, p.y) + 0.02, z);
            scCar.mesh.rotation.y = Math.atan2(tan.x, tan.z);
            const on = Math.floor(now / 260) % 2 === 0; // barra de luces que titila
            for (const mt of scCar.lights) mt.emissiveIntensity = on ? 2.2 : 0.15;
          }
        }
      }
      {
        const arr = [];
        for (let n = sparks.length - 1; n >= 0; n--) {
          const sp = sparks[n], age = (now - sp.at) / 1000, m = meshes.get(sp.id);
          if (age > 0.7 || !m) { sparks.splice(n, 1); continue; }
          for (const q of sp.pts) arr.push(m.position.x + q[0] + q[3] * age, m.position.y + 0.3 + q[1] + q[4] * age - 4.9 * age * age, m.position.z + q[2] + q[5] * age);
        }
        setPoints(sparkGeo, arr);
        sparkPts.visible = arr.length > 0;
      }
      for (const kind of ['smoke', 'spray', 'spark']) {
        const a = fx[kind], pos = [];
        for (let n = a.length - 1; n >= 0; n--) {
          const q = a[n]; q[6] += dt;
          if (q[6] > q[7]) { a.splice(n, 1); continue; }
          const drag = kind === 'spark' ? 0.98 : 0.9;
          q[3] *= drag; q[5] *= drag; q[4] -= (kind === 'spark' ? 9.8 : kind === 'spray' ? 2 : -0.3) * dt;
          q[0] += q[3] * dt; q[1] += q[4] * dt; q[2] += q[5] * dt;
          pos.push(q[0], q[1], q[2]);
        }
        setPoints(fxObj[kind].g, pos);
        fxObj[kind].pts.visible = pos.length > 0;
      }
      for (const [id, m] of meshes) if (!seen.has(id)) m.visible = false;
      lineGroup.visible = !!props.current.line;
      { const lead = (cr.current ?? []).reduce((m, c) => Math.max(m, Number(c.prog) || 0), 0); rubberMat.opacity = wet ? 0.04 : Math.min(0.3, 0.05 + lead * 0.006); }
      treeMesh.visible = props.current.prefs?.trees !== false;

      // ── Cámara
      let camMode = md, target = fid;
      if (md === 'director') { pickDirector(now, wanted, posOf); target = dir.target; camMode = dir.cam; }
      if (target == null || !place[target]) target = wanted.slice().sort((a, b) => (posOf[a.id] ?? 99) - (posOf[b.id] ?? 99))[0]?.id;
      const me = place[target];
      const cut = camMode !== lastMode; lastMode = camMode;
      const swap = target !== lastTarget; lastTarget = target;
      const k = (x) => 1 - Math.exp(-dt * x); // suavizado que no depende de los cuadros por segundo
      let fov = 50;
      if (camMode === 'overview' || !me) {
        const cp = new THREE.Vector3(center.x + Math.sin(orbit.yaw) * Math.cos(orbit.pitch) * orbit.dist, Math.sin(orbit.pitch) * orbit.dist, center.z + Math.cos(orbit.yaw) * Math.cos(orbit.pitch) * orbit.dist);
        if (!orbit.drag) orbit.yaw += dt * 0.03;
        camPos.lerp(cp, cut ? 1 : k(3)); camLook.lerp(center, cut ? 1 : k(3)); fov = 45;
      } else if (camMode === 'tv') {
        // Cámara más cercana por delante del auto (con histéresis)
        let bestI = tvIdx, bestD = Infinity;
        for (let j = 0; j < tvCams.length; j++) {
          const ahead = ((tvCams[j].i - me.i + N) % N);
          if (ahead < N * 0.12) { const d = ahead; if (d < bestD) { bestD = d; bestI = j; } }
        }
        const prev = tvCams[tvIdx];
        if (bestI !== tvIdx && (cut || prev.pos.distanceTo(me.p) > 130 || ((me.i - prev.i + N) % N) > N * 0.04)) tvIdx = bestI;
        camPos.copy(tvCams[tvIdx].pos);
        // Apunta clavada en el auto; sólo al cambiar de auto se corre suave. (Antes lo perseguía con atraso, y con el zoom
        // de la tele cada cuadro irregular se veía como un tirón.)
        v.set(me.p.x, me.p.y + 0.8, me.p.z);
        if (cut || tvIdx !== lastTv) relLook.set(0, 0, 0); else if (swap) relLook.copy(camLook).sub(v);
        if (relLook.length() > 250) relLook.set(0, 0, 0);
        relLook.multiplyScalar(1 - k(5));
        camLook.copy(v).add(relLook);
        const dist = camPos.distanceTo(me.p);
        fov = Math.max(3.5, Math.min(55, THREE.MathUtils.radToDeg(2 * Math.atan(9 / dist))));
      } else if (camMode === 'chase') {
        // Atada al auto (su rumbo ya está suavizado): no se queda atrás aunque el video vaya a saltos
        const car = meshes.get(target); car.updateMatrixWorld();
        // El rumbo de la cámara gira un poco después que el auto: se lo ve doblar en vez de girar el mundo de golpe
        const yw = car.rotation.y;
        if (cut || swap || camYaw.v == null) camYaw.v = yw;
        const dy = Math.atan2(Math.sin(yw - camYaw.v), Math.cos(yw - camYaw.v));
        camYaw.v = Math.abs(dy) > 1.2 ? yw : camYaw.v + dy * k(7);
        const sx = Math.sin(camYaw.v), sz = Math.cos(camYaw.v), P1 = car.position;
        camPos.set(P1.x - sx * 10.5, P1.y + 3.4, P1.z - sz * 10.5);
        camLook.set(P1.x + sx * 10, P1.y + 0.9, P1.z + sz * 10); fov = 60;
      } else if (camMode === 'onboard') {
        // T-cam: arriba de la toma de aire, detrás de la cabeza del piloto; se ven la trompa, el halo y las ruedas delanteras
        const car = meshes.get(target);
        car.updateMatrixWorld();
        const shake = props.current.prefs?.shake === false ? 0 : Math.sin(now * 0.07) * 0.004 + Math.sin(now * 0.031) * 0.003;
        const oc = { ...ONB_DEFAULT, ...(props.current.prefs?.onb ?? {}) };
        camPos.copy(car.localToWorld(v.set(oc.x, oc.y + shake, oc.z)));
        // Mira derecho por el auto, inclinada hacia abajo según la preferencia (con un poco hacia donde va la pista)
        const ahead = at(me.s + 25).p;
        const fwd = car.localToWorld(v.set(oc.x, oc.y - Math.tan(THREE.MathUtils.degToRad(oc.tilt)) * 14, oc.z + 14)).clone();
        camLook.copy(fwd.lerp(new THREE.Vector3(ahead.x, ahead.y + 0.6, ahead.z), 0.1));
        fov = oc.fov;
      } else if (camMode === 'heli') {
        // Vuela pegado al auto: lo que se suaviza es el lugar relativo, no la persecución (que iba a tirones)
        const cp = v.set(-me.tan.x * 45 - me.tan.z * 30, 65, -me.tan.z * 45 + me.tan.x * 30);
        if (cut) { rel.copy(cp); relLook.set(0, 0, 0); } else if (swap) { rel.copy(camPos).sub(me.p); relLook.copy(camLook).sub(me.p); if (rel.length() > 600) { rel.copy(cp); relLook.set(0, 0, 0); } }
        rel.lerp(cp, k(1.2)); relLook.multiplyScalar(1 - k(4));
        camPos.copy(me.p).add(rel); camLook.copy(me.p).add(relLook); fov = 38;
      }
      const wide = camMode === 'overview' || camMode === 'heli';
      const fogNear = wide ? span * 2 : wet ? 120 : 300;
      if (scene.fog.near !== fogNear) { scene.fog.near = fogNear; scene.fog.far = wide ? span * 5 : Math.max(2500, span * 2.2); }
      // Plano cercano según la cámara: así no parpadean el asfalto y el pasto vistos de lejos
      const near = camMode === 'onboard' || camMode === 'chase' ? 0.2 : camMode === 'overview' ? 20 : camMode === 'heli' ? 8 : 2;
      if (camera.near !== near) { camera.near = near; camera.updateProjectionMatrix(); }
      if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = cut || (camMode === 'tv' && tvIdx !== lastTv) ? fov : camera.fov + (fov - camera.fov) * k(4); camera.updateProjectionMatrix(); }
      lastTv = camMode === 'tv' ? tvIdx : -1;
      camera.position.copy(camPos);
      camera.lookAt(camLook);
      // Nivel de detalle según el zoom: con el teleobjetivo de TV un auto lejano se ve grande y tiene que ser el modelo completo
      const lodD = 140 * Math.max(1, 50 / camera.fov);
      for (const m of meshes.values()) if (m.levels?.[1] && Math.abs(m.levels[1].distance - lodD) > 1) m.levels[1].distance = lodD;
      // En onboard no se ve el auto propio
      // Lejos de la cámara no se dibujan (rendimiento en celulares), salvo en la vista general
      if (camMode !== 'overview') for (const m of meshes.values()) if (m.visible && m.position.distanceTo(camera.position) > 1600) m.visible = false;
      renderer.render(scene, camera);

      // ── Sonido: el auto seguido y los más cercanos a la cámara
      if (props.current.sound && audio.current) {
        const camR = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
        const list = [];
        const voice = (id, main) => {
          const pl = place[id]; if (!pl) return;
          const sm = smooth.get(id); if (!sm) return;
          const kmh = pl.spd * 3.6;
          const ph = drive.phase[pl.i];
          const thr = ph === 1 ? 1 : ph === 0 ? 0.5 : 0.04;
          // Caja de 8 marchas con memoria: sube cerca del corte y baja (con "blip") al frenar
          const g = sm.gear ?? gearRpm(kmh).gear;
          const rpmIn = (gg) => { const lo = GEAR_LO[gg - 1], hi = GEAR_LO[gg] ?? 345; return 8200 + ((kmh - lo) / Math.max(1, hi - lo)) * 4100; };
          let gear = g;
          if (rpmIn(gear) > 12100 && gear < 8) { gear += 1; sm.cutUntil = now + 70; }
          else if (gear > 1 && rpmIn(gear - 1) < 11300) { gear -= 1; sm.blipUntil = now + 120; } // rebaja sólo si la marcha de abajo no queda al corte
          sm.gear = gear;
          let rpm = Math.max(4200, Math.min(12500, rpmIn(gear)));
          if (now < (sm.blipUntil ?? 0)) rpm = Math.min(12800, rpm + 900);
          const dist = Math.max(1, pl.p.distanceTo(camera.position));
          // Doppler: cuánto se acerca (o aleja) de la cámara
          const dPrev = sm.camDist ?? dist; sm.camDist = dist;
          const vr = dt > 0 ? (dist - dPrev) / dt : 0;
          const inside = main && camMode === 'onboard';
          const dop = inside || props.current.prefs?.doppler === false ? 1 : Math.max(0.8, Math.min(1.25, 343 / (343 + Math.max(-120, Math.min(120, vr)))));
          const gain = inside ? 0.9 : Math.min(main ? 0.8 : 0.55, 28 / dist);
          const dir2 = pl.p.clone().sub(camera.position).normalize();
          list.push({ rpm, thr, gain, inside, pan: inside ? 0 : dir2.dot(camR) * 0.85, cut: now < (sm.cutUntil ?? 0), dop, dist: inside ? 0 : dist });
        };
        if (target != null && camMode !== 'overview') voice(target, true);
        out.map((r) => r.id).filter((id) => id !== target && place[id]).sort((a, b) => place[a].p.distanceTo(camera.position) - place[b].p.distanceTo(camera.position)).slice(0, Math.max(0, (props.current.prefs?.voices ?? 4) - 1)).forEach((id) => voice(id, false));
        audio.current.update(list, now / 1000);
      }

      // ── Etiquetas
      const shownL = new Set();
      if (nm) {
        const w = view.w, h = view.h;
        const maxD = camMode === 'overview' ? Infinity : camMode === 'heli' ? 900 : camMode === 'tv' ? 700 : 260;
        for (const r of out) {
          if (camMode === 'onboard' && r.id === target) continue;
          const m = meshes.get(r.id);
          if (!m?.visible) continue;
          v.copy(m.position); v.y += 1.7;
          if (v.distanceTo(camera.position) > maxD) continue;
          v.project(camera);
          if (v.z > 1 || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05) continue;
          const l = labelFor(r.id);
          const lp = props.current.prefs?.labels ?? 'apellido';
          if (lp === 'ninguno') continue;
          const dd = props.current.info[r.id];
          const txt = lp === 'posicion' ? (posOf[r.id] ? `P${posOf[r.id]} ${surname(dd)}` : surname(dd)) : nameAs(dd, lp === 'nombre' ? 'apellido' : lp);
          if (l.textContent !== txt) l.textContent = txt;
          if (l.style.display !== 'block') l.style.display = 'block';
          shownL.add(l);
          l.classList.toggle('on', r.id === target);
          l.style.transform = `translate(-50%, -100%) translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px)`;
        }
      }
      for (const l of labels.values()) if (!shownL.has(l) && l.style.display !== 'none') l.style.display = 'none';
      // ── HUD de la transmisión
      const H = huds.current, pf = props.current.prefs ?? {};
      if (H) {
        const d = props.current.info[target];
        const show = !!me && camMode !== 'overview';
        let tele = null;
        if (show) {
          const smT = smooth.get(target) ?? {};
          const kmh = Math.min(360, me.spd * 3.6), ph = drive.phase[me.i];
          const g = smT?.gear ?? gearRpm(kmh).gear;
          const lo = GEAR_LO[g - 1] ?? 0, hi = GEAR_LO[g] ?? 345;
          const order = Object.entries(posOf).filter(([, p]) => p != null).sort((a, b) => a[1] - b[1]).map(([id]) => Number(id));
          const k = order.indexOf(Number(target));
          const ahead = k > 0 ? props.current.info[order[k - 1]] : null, behind = k >= 0 && k < order.length - 1 ? props.current.info[order[k + 1]] : null;
          // Batería: se carga frenando y se gasta acelerando (estimada, para el halo)
          smT.ers = Math.max(5, Math.min(100, (smT.ers ?? 70) + (ph === -1 ? 9 : ph === 1 ? -2.2 : 0.5) * dt));
          // Curva cercana (para la flecha del halo): la curvatura de la trazada un poco más adelante
          const ia = (me.i + Math.round(N * 60 / Lm)) % N;
          const turnSign = curv[ia];
          tele = { speedKmh: kmh, gear: kmh < 3 ? 0 : g, rpm: Math.max(4000, Math.min(12500, 8200 + ((kmh - lo) / Math.max(1, hi - lo)) * 4100)),
            throttle: ph === 1 ? 1 : ph === 0 ? 0.45 : 0, brake: ph === -1 ? 1 : 0, drsOpen: false, ersBatteryPct: smT.ers,
            ersDeploying: ph === 1, ersRecharging: ph === -1, turnNumber: null, turnDirection: Math.abs(turnSign) > 0.06 ? (turnSign > 0 ? 'left' : 'right') : 'straight',
            driverName: (d?.name ?? '').split(' ').pop().toUpperCase(), driverPosition: posOf[target] ?? null, teamColor: d?.color,
            driverAheadName: ahead ? (ahead.name ?? '').split(' ').pop().toUpperCase() : null, driverAheadPosition: k > 0 ? k : null,
            driverBehindName: behind ? (behind.name ?? '').split(' ').pop().toUpperCase() : null, driverBehindPosition: behind ? k + 2 : null };
        }
        const editingNow = box.current?.classList.contains('editing');
        if (editingNow && !tele) tele = { speedKmh: 287, gear: 7, rpm: 11200, throttle: 1, brake: 0, drsOpen: false, ersBatteryPct: 64, turnNumber: null, turnDirection: 'straight', driverName: surname(d).toUpperCase(), driverPosition: posOf[target] ?? 1 };
        const halo = ((show && camMode === 'onboard') || editingNow) && pf.halo !== false;
        H.halo.setVisible(halo); if (halo) H.halo.setTelemetry(tele, dt);
        const dialOn = ((show && !halo) || editingNow) && pf.dial !== false;
        H.dial.setVisible(dialOn); if (dialOn) H.dial.setTelemetry(tele, dt);
        H.fastest.update(dt); H.radio.update(dt); H.rc.update(dt); H.victory.update(dt);
        // Vuelta rápida de la carrera: se muestra una vez, después del cartel del ganador
        if (loop.flEndAt && now > loop.flEndAt) {
          loop.flEndAt = 0;
          const f = loop.fastest, d = f && props.current.info[f.id], parts = (d?.name ?? '').split(' ');
          if (f && pf.fastest !== false) H.fastest.showFastestLap({ firstName: parts.length > 1 ? parts.slice(0, -1).join(' ') : '', lastName: (parts.at(-1) ?? '').toUpperCase(), driverCode: codeOf(d), teamId: String(d?.team?.id ?? 'liga'), lapTimeSec: f.sec, durationSec: 8, sessionType: 'race', driverPhotoUrl: d?.photo ?? null });
        }
        // Semáforo (pack v4) al ritmo de la transmisión: una luz por segundo en los últimos 5 y se apagan juntas
        {
          const lo = props.current.lightsOutAt, left = lo ? lo - Date.now() : null;
          if (left != null && left < 6000 && left > -1500 && pf.lights !== false) {
            const lit = left > 0 ? Math.min(5, Math.floor((6000 - left) / 1000) + 1) : 0;
            if (!H.lights.__on) { H.lights.setVisible(true, true); H.lights.__on = true; loop.lit = -1; }
            if (lit !== loop.lit) { H.lights.setLights(lit, left <= 0); if (lit > loop.lit && lit > 0) hudAudio.playBuiltin('start_light'); loop.lit = lit; }
          } else if (H.lights.__on) { H.lights.setVisible(false, true); H.lights.__on = false; }
        }
        // Neumáticos del auto seguido (pack v4): 8 s al cambiar de auto, al salir de boxes y cada 6 vueltas del juego
        {
          const tc = (cr.current ?? []).find((c) => c.id === target);
          if (target !== loop.tpTarget) { loop.tpTarget = target; loop.tpFrom = now + 2500; loop.tpUntil = now + 10500; loop.tpAge = tc?.age; }
          else if (tc?.age != null && tc.age !== loop.tpAge) { if (loop.tpAge != null && (tc.age === 0 || tc.age % 6 === 0)) { loop.tpFrom = now; loop.tpUntil = now + 8000; } loop.tpAge = tc.age; }
          const on = pf.tyres !== false && tc && tc.age != null && TYRES_OK.has(tc.tyre) && camMode !== 'overview' && tc.kind !== 'garage' && tc.kind !== 'dnf' && now >= loop.tpFrom && now < loop.tpUntil;
          if (on) {
            // Duración cargada en Panel → Circuitos (fracción de la carrera) × vueltas de la carrera, también en prácticas y qualy
            const tl = props.current.tyreLife, lifeFr = Number(tl?.[tc.tyre]) || { S: 0.3, M: 0.5, H: 0.72, I: 0.6, W: 0.8 }[tc.tyre];
            const lifeLaps = Math.max(4, (lifeFr > 5 ? lifeFr / 100 : lifeFr) * (props.current.totalLaps || 50));
            const w = Math.min(100, (tc.age * 70) / lifeLaps), cl = (x) => Math.max(0, Math.min(100, x));
            const d = props.current.info[tc.id];
            if (!H.tyres.__on) { H.tyres.setVisible(true, true); H.tyres.__on = true; loop.tpAt = 0; }
            if (now - (loop.tpAt ?? 0) > 1000) { loop.tpAt = now; try { H.tyres.setData({ driverName: surname(d).toUpperCase(), teamId: String(d?.team?.id ?? 'liga'), compound: tc.tyre, laps: tc.age, wearPct: { fl: cl(w * 1.06), fr: cl(w * 0.98), rl: cl(w * 0.95), rr: cl(w * 1.01) } }); } catch { /* sin datos */ } }
          } else if (H.tyres.__on) { H.tyres.setVisible(false, true); H.tyres.__on = false; }
        }
        if (loop.startUntil && now > loop.startUntil) { H.start.setVisible(false); loop.startUntil = 0; }
        // Bandera de la pista en la torre (Safety Car, VSC, roja y verde por unos segundos)
        {
          const evs = props.current.events ?? [], st = props.current.simT;
          let fl = null;
          if (st != null) for (const e of evs) if (e.t <= st && ['sc', 'vsc', 'sc_end', 'vsc_end', 'restart', 'red', 'green'].includes(e.kind)) fl = e;
          const ft = !fl ? 'none' : fl.kind === 'sc' ? 'safety_car' : fl.kind === 'vsc' ? 'vsc' : fl.kind === 'vsc_end' ? 'vsc_end' : ['sc_end', 'restart'].includes(fl.kind) ? 'safety_car_ending' : fl.kind === 'red' ? 'red_flag' : st - fl.t < 8000 ? 'green_flag' : 'none';
          if (ft !== loop.flagType) { loop.flagType = ft; try { H.board.setTrackFlag(ft === 'none' ? null : ft === 'vsc_end' ? { type: 'safety_car_ending', subtext: 'Safety Car' } : { type: ft }); } catch { /* sin bandera */ } }
        }
        // Pelea: el auto seguido a menos de 1 s del de adelante (verde si achica, amarillo si se aleja)
        {
          const list = (cr.current ?? []).filter((c) => c.pos != null);
          const me2 = list.find((c) => c.id === target), ahead = me2 && list.find((c) => c.pos === me2.pos - 1);
          const on = pf.battle !== false && camMode !== 'overview' && me2 && ahead && me2.intMs != null && me2.intMs < 1000 && me2.kind !== 'pit' && ahead.kind !== 'pit';
          if (on) {
            const dd = (id) => props.current.info[id], nm = (x) => (x?.name ?? '').split(' ');
            const mk = (c) => { const x = dd(c.id), p = nm(x); return { position: c.pos, firstName: p.length > 1 ? p.slice(0, -1).join(' ') : '', lastName: (p.at(-1) ?? '').toUpperCase(), teamId: String(x?.team?.id ?? 'liga'), teamName: (x?.team?.name ?? '').toUpperCase() }; };
            if (!H.battle.__on) { H.battle.setVisible(true); H.battle.__on = true; }
            H.battle.setData({ defender: mk(ahead), challenger: mk(me2), gapSec: me2.intMs / 1000, caption: 'DIFERENCIA' }, dt);
          } else if (H.battle.__on) { H.battle.setVisible(false); H.battle.__on = false; }
        }
        // Calle de boxes: quién está en boxes, cuánto lleva y cuánto duró la parada (del aviso de la transmisión)
        if (now - (loop.pitAt ?? 0) > 100) {
          loop.pitAt = now;
          loop.pitIn ??= new Map();
          const list = (cr.current ?? []).filter((c) => c.kind === 'pit');
          for (const id of [...loop.pitIn.keys()]) if (!list.some((c) => c.id === id)) loop.pitIn.delete(id);
          for (const c of list) if (!loop.pitIn.has(c.id)) loop.pitIn.set(c.id, now);
          const evs = props.current.events ?? [], st = props.current.simT ?? 0;
          const entries = pf.pit === false || camMode === 'overview' ? [] : list.slice(0, 6).map((c) => {
            const x = props.current.info[c.id];
            let stop = 0; for (const e of evs) if (e.kind === 'pit' && e.t <= st && (e.drivers ?? [])[0] === c.id) { const m = (e.text ?? '').match(/\((\d+(?:\.\d+)?) s\)/); if (m) stop = Number(m[1]); }
            const el = (now - loop.pitIn.get(c.id)) / 1000;
            return { position: c.pos ?? 0, lastName: (x?.name ?? '').split(' ').pop().toUpperCase(), teamId: String(x?.team?.id ?? 'liga'), status: el > 12 && stop ? 'stopped' : 'in_pit', pitLaneTimeSec: el, stationaryTimeSec: stop || 0 };
          });
          if (entries.length) { if (!H.pit.__on) { H.pit.setVisible(true); H.pit.__on = true; } H.pit.setData({ title: 'CALLE DE BOXES', entries }); }
          else if (H.pit.__on) { H.pit.setVisible(false); H.pit.__on = false; }
        }
        // Torre de posiciones + tarjeta de sectores del auto seguido (5 veces por segundo)
        if (now - (loop.towerAt ?? 0) > 200) {
          loop.towerAt = now;
          const list = (cr.current ?? []).filter((c) => c.pos != null);
          const hasGaps = list.some((c) => c.gapMs != null || c.intMs != null);
          const towerOn = pf.tower !== false && list.length > 0; // sin tiempos todavía (arranque de una práctica) igual se ve el orden
          H.board.setVisible(towerOn);
          // Tarjeta de sectores del auto seguido: independiente de la torre
          const tc = list.find((c) => c.id === target);
          let secT = null;
          if ((pf.sector !== false && tc && camMode !== 'overview') || (editingNow && tc)) {
            const f = (((tc.prog ?? 0) % 1) + 1) % 1, sct = Math.min(2, Math.floor(f * 3));
            secT = ({ driverName: (d?.name ?? '').split(' ').pop().toUpperCase(), driverCode: codeOf(d), teamId: String(d?.team?.id ?? 'liga'), position: tc.pos,
              tyre: TYRES_OK.has(tc.tyre) ? tc.tyre : 'M', currentLapTimeSec: f * (Number(baseLapMs) || 90000) / 1000, activeSector: sct + 1, sectorProgress01: f * 3 - sct,
              sectors: [0, 1, 2].map((q) => (q < sct ? 'green' : 'none')) });
          }
          if (towerOn) {
            const lead = list.reduce((a, c) => (c.pos < a.pos ? c : a), list[0]);
            const lap = Math.max(1, Math.floor(Number(lead.prog ?? lead.frac ?? 0) || 0) + 1);
            const col = pf.towerGap === 'gap' ? 'leader' : pf.towerGap === 'tyre' ? 'tyre_age' : 'interval';
            H.board.setData({ sessionType: 'race', lap: Math.min(lap, props.current.totalLaps || lap), totalLaps: props.current.totalLaps || lap, displayColumn: col,
              fastestLapDriverCode: fastestId != null ? `D${fastestId}` : null,
              entries: list.slice(0, 22).map((c) => { const dd = props.current.info[c.id]; return {
                code: `D${c.id}`, label: nameAs(dd, pf.towerNames ?? 'apellido'), fullName: dd?.name ?? '', teamId: String(dd?.team?.id ?? 'liga'), position: c.pos,
                tyre: TYRES_OK.has(c.tyre) ? c.tyre : 'M', tyreAgeLaps: c.age ?? 0,
                intervalSec: c.intMs != null ? c.intMs / 1000 : undefined, gapToLeaderSec: c.gapMs != null ? c.gapMs / 1000 : undefined,
                lapsDown: col === 'leader' ? c.down ?? 0 : c.downInt ?? 0, inPit: c.kind === 'pit' || c.kind === 'garage', retired: c.kind === 'dnf', isPlayer: c.id === target }; }) });
          }
          // Clasificación: la tarjeta de sectores del pack v4 (diferencia con la mejor vuelta de la tanda al cerrar cada sector)
          const q = props.current.quali;
          if (props.current.session === 'clasificacion' && q) {
            const qsT = tc?.qs && ((pf.sector !== false && camMode !== 'overview') || editingNow) ? (() => {
              const bd = q.benchId != null ? props.current.info[q.benchId] : null;
              return { driverName: (d?.name ?? '').split(' ').pop().toUpperCase(), driverCode: codeOf(d), teamId: String(d?.team?.id ?? 'liga'), position: tc.pos ?? 0,
                tyre: TYRES_OK.has(tc.tyre) ? tc.tyre : 'S', currentLapTimeSec: tc.qs.lapMs / 1000, activeSector: tc.qs.active, sectorProgress01: tc.qs.prog, sectors: tc.qs.colors,
                benchmarkTimeSec: q.benchMs != null ? q.benchMs / 1000 : null, benchmarkDriverName: bd ? (bd.name ?? '').split(' ').pop().toUpperCase() : null,
                deltaSec: tc.qs.deltaMs != null ? tc.qs.deltaMs / 1000 : null, ...(tc.qs.deltaColor && tc.qs.deltaMs != null ? { deltaStatus: tc.qs.deltaColor } : {}) };
            })() : null;
            H.qsec.setVisible(!!qsT); H.qsec.setSectorTimings(qsT ? [qsT] : [], (q.seg ?? 'Q1').toLowerCase());
            if (qsT) secT = null; // en la clasificación manda la tarjeta nueva
          } else H.qsec.setVisible(false);
          // La torre nueva redibuja la tarjeta de sectores al actualizarse: se carga después
          H.board.setSectorTiming(secT);
        }
      }
      // ── Placa de TV
      if (now - hudAt > 150) {
        hudAt = now;
        const d = props.current.info[target];
        if (hudName.current) hudName.current.parentElement.parentElement.style.display = props.current.prefs?.plate === false ? 'none' : '';
        box.current?.classList.toggle('cam-onboard', camMode === 'onboard');
        if (hudName.current) {
          hudName.current.textContent = camMode === 'overview' ? 'VISTA GENERAL' : d ? `${posOf[target] ? `P${posOf[target]}  ` : ''}${d.name.toUpperCase()}` : '';
          hudName.current.parentElement.style.setProperty('--team', d?.color ?? '#e10600');
        }
        if (hudSub.current) {
          const kmh = me ? Math.round(me.spd * 3.6) : 0;
          const t = camMode === 'onboard' && me && kmh > 5 ? { speed: kmh, gear: gearRpm(kmh).gear } : null;
          const camName = CAMS.find(([kk]) => kk === camMode)?.[1] ?? '';
          hudSub.current.textContent = camMode === 'overview' ? '' : [d?.team?.name, t ? `${t.speed} km/h · ${t.gear}ª` : null, md === 'director' ? `Cámara: ${camName}` : null].filter(Boolean).join(' · ');
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      disposed = true;
      for (const h of loaded) h.traverse((o) => { o.geometry?.dispose?.(); const mt = o.material; if (mt) (Array.isArray(mt) ? mt : [mt]).forEach((x) => { for (const v of Object.values(x)) if (v?.isTexture) v.dispose(); x.dispose?.(); }); });
      cancelAnimationFrame(raf); ro.disconnect();
      window.removeEventListener('resize', resize);
      document.removeEventListener('fullscreenchange', resize);
      renderer.domElement.removeEventListener('dblclick', onDbl);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      delete el.__probe;
      for (const l of labels.values()) l.remove();
      for (const o of statics) { o.geometry?.dispose?.(); const mt = o.material; if (mt) (Array.isArray(mt) ? mt : [mt]).forEach((x) => x.dispose?.()); }
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove(); // libera ya toda la memoria de video (autos, SC, trazada)
    };
  }, [track.d, lengthKm, height, circuitSlug, baseLapMs]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pantalla completa: la del navegador si se puede; si no (iPhone), el mapa tapa toda la ventana
  const [full, setFull] = useState(false);
  const wrapRef = useRef(null);
  const toggleFull = () => {
    const w = wrapRef.current;
    if (!w) return;
    if (full) {
      if (document.fullscreenElement) document.exitFullscreen?.();
      setFull(false);
      return;
    }
    setFull(true);
    if (w.requestFullscreen) w.requestFullscreen({ navigationUI: 'hide' }).then(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
  };
  const toggleFullRef = useRef(null);
  toggleFullRef.current = toggleFull;
  useEffect(() => {
    const onChange = () => { if (!document.fullscreenElement) setFull(false); };
    const onKey = (e) => { if (e.key === 'Escape') setFull(false); };
    document.addEventListener('fullscreenchange', onChange);
    window.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('fullscreenchange', onChange); window.removeEventListener('keydown', onKey); };
  }, []);
  useEffect(() => {
    document.body.classList.toggle('no-scroll', full);
    window.dispatchEvent(new Event('resize'));
    return () => document.body.classList.remove('no-scroll');
  }, [full]);
  const ids = Object.keys(info).map(Number).sort((a, b) => (info[a].name ?? '').localeCompare(info[b].name ?? '', 'es'));

  if (err) return <p className="msg err">{err}</p>;
  return (
    <div className={'map3d' + (full ? ' map3d-full' : '')} ref={wrapRef}>
      <div className="map3d-bar" hidden={prefs.showBar === false}>
        <div className="seg" role="group" aria-label="Cámara">
          {CAMS.map(([kk, l]) => <button key={kk} type="button" className={mode === kk ? 'on' : ''} aria-pressed={mode === kk} onClick={() => setMode(kk)}>{l}</button>)}
        </div>
        <label className="map3d-follow">Seguir:
          <select value={focus ?? ''} onChange={(e) => { const id = e.target.value ? Number(e.target.value) : null; setFocus(id); onFollow?.(id); }}>
            <option value="">{mode === 'director' ? 'Lo que elija el director' : 'El líder'}</option>
            {ids.map((id) => <option key={id} value={id}>{info[id].name}</option>)}
          </select>
        </label>
        <button type="button" className={'btn small ' + (showPrefs ? '' : 'ghost')} onClick={() => setShowPrefs(!showPrefs)} aria-expanded={showPrefs}>⚙ Personalizar</button>
        <label className="check"><input type="checkbox" checked={names} onChange={(e) => setNames(e.target.checked)} /> Nombres</label>
        <label className="check" title="Trazada ideal: rojo frena, amarillo a medio acelerador, verde a fondo"><input type="checkbox" checked={line} onChange={(e) => setLine(e.target.checked)} /> Trazada y frenadas</label>
        <span className="map3d-sound">
          <button type="button" className={'btn small ' + (sound ? '' : 'ghost')} onClick={toggleSound} aria-pressed={sound}>{sound ? '🔊 Motor' : '🔇 Motor'}</button>
          {sound && <input type="range" min="0" max="1" step="0.05" value={vol} onChange={(e) => setVol(Number(e.target.value))} aria-label="Volumen del motor" />}
        </span>
        <button type="button" className="btn small ghost" onClick={toggleFull}>{full ? 'Salir de pantalla completa' : 'Pantalla completa'}</button>
      </div>
      <div className="pov-view map3d-view" ref={box}>
        <div className="hud-slot slot-plate" data-slot="plate" data-label={SLOTS.plate}><div className="map3d-plate"><b ref={hudName} /><span ref={hudSub} /></div></div>
        {showPrefs && (
          <div className="map3d-prefs" role="dialog" aria-label="Personalizar la transmisión 3D">
            <div className="prefs-head"><b>Personalizar</b><button type="button" onClick={() => setShowPrefs(false)} aria-label="Cerrar">✕</button></div>
            <fieldset><legend>En pantalla</legend>
              {[['tower', 'Torre de posiciones'], ['sector', 'Tarjeta de sectores del auto seguido'], ['rc', 'Carteles de dirección de carrera (sanciones)'], ['battle', 'Pelea: diferencia con el de adelante'], ['pit', 'Calle de boxes'], ['start', 'Análisis de largada (tiempos de reacción)'], ['lights', 'Semáforo de largada'], ['tyres', 'Neumáticos del auto seguido'], ['victory', 'Cartel del ganador'], ['halo', 'Halo con velocidad y marchas (onboard)'], ['dial', 'Velocímetro circular (otras cámaras)'], ['plate', 'Placa del piloto'], ['fastest', 'Cartel de vuelta rápida'], ['radio', 'Radio del equipo']].map(([k, l]) => (
                <label key={k} className="check"><input type="checkbox" checked={!!prefs[k]} onChange={(e) => setPref(k, e.target.checked)} /> {l}</label>
              ))}
              <label className="check"><input type="checkbox" checked={!mini.hidden} onChange={(e) => saveMini({ ...mini, hidden: !e.target.checked })} /> Minimapa</label>
              <label className="check"><input type="checkbox" checked={prefs.miniBtn !== false} onChange={(e) => setPref('miniBtn', e.target.checked)} /> Botón para volver a abrir el minimapa</label>
              <label className="check"><input type="checkbox" checked={prefs.showBar !== false} onChange={(e) => setPref('showBar', e.target.checked)} /> Botones de arriba (cámaras, seguir, motor…)</label>
              {prefs.showBar === false && <p className="faint" style={{ margin: 0, fontSize: '0.78rem' }}>Con los botones escondidos, abrí este panel con el ⚙ de arriba a la derecha del mapa.</p>}
              <button type="button" className={'btn small ' + (editing ? '' : 'ghost')} onClick={() => { const n = !editing; setEditing(n); if (n) setShowPrefs(false); }}>{editing ? '✓ Listo, guardar diseño' : '✥ Mover, achicar y agrandar los HUD'}</button>
              {editing && <p className="faint" style={{ margin: 0, fontSize: '0.78rem' }}>Arrastrá cada recuadro amarillo a donde quieras y usá − / + para el tamaño. Se guarda solo.</p>}
              <label>Torre: <select value={prefs.towerGap} onChange={(e) => setPref('towerGap', e.target.value)}><option value="int">Intervalo</option><option value="gap">Diferencia con el líder</option><option value="tyre">Vueltas del neumático</option></select></label>
              <label>Nombres en la torre: <select value={prefs.towerNames} onChange={(e) => setPref('towerNames', e.target.value)}><option value="apellido">Apellido</option><option value="completo">Nombre completo</option><option value="codigo">Abreviatura (3 letras)</option><option value="numero">Número</option></select></label>
              <label>Largo de la torre: {prefs.towerRows >= 22 ? 'todos' : `${prefs.towerRows} puestos`}<input type="range" min="3" max="22" value={prefs.towerRows} onChange={(e) => setPref('towerRows', Number(e.target.value))} /></label>
              <label>Ancho de la torre: {prefs.towerWidth} px<input type="range" min="170" max="380" step="10" value={prefs.towerWidth} onChange={(e) => setPref('towerWidth', Number(e.target.value))} /></label>
              <label>Etiquetas de los autos: <select value={prefs.labels} onChange={(e) => setPref('labels', e.target.value)}><option value="apellido">Apellido</option><option value="completo">Nombre completo</option><option value="codigo">Abreviatura (3 letras)</option><option value="numero">Número</option><option value="posicion">Posición y apellido</option><option value="ninguno">Ninguna</option></select></label>
            </fieldset>
            <fieldset><legend>Cámaras</legend>
              <label>Director: <select value={prefs.director} onChange={(e) => setPref('director', e.target.value)}><option value="rapido">Cambia seguido</option><option value="normal">Normal</option><option value="lento">Tomas largas</option></select></label>
              <label className="check"><input type="checkbox" checked={!!prefs.shake} onChange={(e) => setPref('shake', e.target.checked)} /> Vibración en la onboard</label>
              <label>Frenadas: <select value={prefs.brakes ?? 'normal'} onChange={(e) => setPref('brakes', e.target.value)}><option value="suaves">Suaves</option><option value="normal">Normales</option><option value="real">Como en la realidad (fuertes)</option></select> <small className="faint">(se aplica al volver a abrir el mapa)</small></label>
              <p style={{ margin: '6px 0 0', fontWeight: 600 }}>Cámara onboard <span className="faint" style={{ fontWeight: 400 }}>(se guarda en este navegador)</span></p>
              {[['y', 'Altura', 0.75, 1.6, 0.01, 'm'], ['z', 'Adelante / atrás', -1.2, 0.6, 0.01, 'm'], ['x', 'Costado', -0.4, 0.4, 0.01, 'm'], ['tilt', 'Inclinación hacia abajo', -5, 30, 0.5, '°'], ['fov', 'Ángulo de visión', 35, 95, 1, '°']].map(([k, l, a, b, st, u]) => {
                const val = { ...ONB_DEFAULT, ...(prefs.onb ?? {}) }[k];
                return <label key={k}>{l}: {Number(val).toFixed(st < 1 ? 2 : 0)} {u}<input type="range" min={a} max={b} step={st} value={val} onChange={(e) => setPref('onb', { ...(prefs.onb ?? {}), [k]: Number(e.target.value) })} /></label>;
              })}
              <div className="btn-row" style={{ gap: 6 }}>
                <button type="button" className="btn small ghost" onClick={() => { setMode('onboard'); }}>Ver la onboard</button>
                <button type="button" className="btn small ghost" onClick={() => setPref('onb', undefined)}>Onboard de fábrica</button>
              </div>
            </fieldset>
            <fieldset><legend>Imagen</legend>
              <label>Calidad: <select value={prefs.quality} onChange={(e) => setPref('quality', e.target.value)}><option value="auto">Automática</option><option value="baja">Baja (celulares viejos)</option><option value="media">Media</option><option value="alta">Alta</option></select></label>
              <label className="check"><input type="checkbox" checked={!!prefs.trees} onChange={(e) => setPref('trees', e.target.checked)} /> Árboles (pista simple)</label>
            </fieldset>
            <fieldset><legend>Sonido</legend>
              <label>Autos que se escuchan: <select value={prefs.voices} onChange={(e) => setPref('voices', Number(e.target.value))}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n === 1 ? 'Sólo el que sigo' : n}</option>)}</select></label>
              <label className="check"><input type="checkbox" checked={!!prefs.doppler} onChange={(e) => setPref('doppler', e.target.checked)} /> Efecto Doppler al pasar</label>
            </fieldset>
            <div className="btn-row">
              <button type="button" className="btn small ghost" onClick={() => setPref('layout', {})}>HUD a su lugar original</button>
              <button type="button" className="btn small ghost" onClick={() => { setPrefs({ ...DEFAULT_PREFS }); try { localStorage.removeItem(PREF_KEY); } catch { /* sin storage */ } }}>Volver todo a lo de fábrica</button>
            </div>
          </div>
        )}
        {!mini.hidden ? (
          <div className="map3d-minimap" style={miniStyle}>
            <div className="map3d-minimap-head" onPointerDown={startMiniDrag} title="Arrastrá para mover el minimapa">
              <span>🗺️ Minimapa</span>
              <span className="map3d-mini-btns" onPointerDown={(e) => e.stopPropagation()}>
                {[['br', '↘'], ['tr', '↗'], ['bl', '↙'], ['tl', '↖']].map(([m, ico]) => (
                  <button key={m} type="button" onClick={() => saveMini({ ...mini, mode: m, x: null, y: null })} aria-label={`Minimapa ${m === 'br' ? 'abajo a la derecha' : m === 'tr' ? 'arriba a la derecha' : m === 'bl' ? 'abajo a la izquierda' : 'arriba a la izquierda'}`} title="Anclar en una esquina">{ico}</button>
                ))}
                <button type="button" onClick={() => saveMini({ ...mini, hidden: true })} aria-label="Ocultar minimapa" title="Ocultar minimapa">✕</button>
              </span>
            </div>
            <svg viewBox={miniTrack.viewBox} className="map3d-mini-svg" aria-hidden="true">
              <path ref={miniPath} d={miniTrack.d} className="mini-track" />
              {Object.keys(info).map((id) => (
                <circle key={id} ref={(el) => { if (el) miniDots.current.set(Number(id), el); else miniDots.current.delete(Number(id)); }} r="15" fill={info[id]?.color ?? '#888'} stroke="#fff" strokeWidth="3" />
              ))}
            </svg>
          </div>
        ) : (
          prefs.miniBtn !== false && <button type="button" className="btn small dark map3d-mini-show" onClick={() => saveMini({ ...mini, hidden: false })}>🗺️ Minimapa</button>
        )}
        {editing && <div className="map3d-editbar"><span>Arrastrá cada recuadro · − / + para el tamaño</span><button type="button" className="btn small" onClick={() => setEditing(false)}>✓ Listo</button></div>}
        {prefs.showBar === false && <button type="button" className="map3d-gear" onClick={() => setShowPrefs(!showPrefs)} aria-label="Personalizar" title="Personalizar">⚙</button>}
        <button type="button" className="map3d-fs" onClick={toggleFull} aria-label={full ? 'Salir de pantalla completa' : 'Pantalla completa'} title={full ? 'Salir (Esc)' : 'Pantalla completa (o doble clic)'}>{full ? '✕' : '⛶'}</button>
        {circ?.status === 'cargando' && <div className="map3d-loading" role="status">Cargando el circuito en 3D{circ.mb ? ` (${circ.mb} MB)` : ''}…</div>}
      </div>
      <p className="faint" style={{ fontSize: '0.78rem', margin: '6px 0 0' }}>
        Tocá la etiqueta de un auto para seguirlo. En la vista general arrastrá para girar y usá la rueda para acercar.
        Modelo 3D del auto: «<a href="https://sketchfab.com/3d-models/am26-f1-25f1-2026-dlc-cbb8d4752e6d42b98b5a3eb23e4831a4" target="_blank" rel="noreferrer">AM26 - F1 25/F1 2026 DLC</a>» (Sketchfab, DeX), con las liveries de CM'S F1. HUD de transmisión: Chromatic Studios - Gael Graff (Chromatic Studios / TyC Real).
        {' '}Safety Car: «<a href="https://sketchfab.com/3d-models/2021-aston-martin-vantage-f1-safety-car-7536711b006a425ba1125931c3fde75d" target="_blank" rel="noreferrer">2021 Aston Martin Vantage F1 Safety Car</a>» (kevin, Sketchfab, CC BY 4.0), sin logos.
        {circ?.credit && <> Circuito: «<a href={circ.credit.url} target="_blank" rel="noreferrer">{circ.credit.title}</a>» ({circ.credit.author ? `${circ.credit.author}, ` : ''}{circ.credit.site}{circ.credit.license ? `, ${circ.credit.license}` : ''}).</>}
      </p>
    </div>
  );
}
