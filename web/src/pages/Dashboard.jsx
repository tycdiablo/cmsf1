import { cover } from '../lib/cover';
import { WALL, simDrivers } from '../lib/deleg';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { lazyPage } from '../lib/lazyPage';
import { Link, useParams } from 'react-router-dom';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { findSim, useLiveRefresh, useLivePositions, livePlace, freezeT, liveLap, useFeed, lapsByDriver, carStates, BROADCAST_DELAY_MS, raceLapAt, sessionTower, redFlagNow, pitParkFrac, liveTower, replayPositions } from '../lib/sim';
import { trackFor, trackPoint, pitLanePath, lapFrac } from '../lib/track';
import { buildSchedule, locate } from '../lib/stints';
import { smoothTrail, lapPath } from '../lib/glide';
import { MICRO, trackProfile, sessionSectors, sectorClass, telemetryAt } from '../lib/telemetry';
import { useFlags } from '../lib/features';
import { useMapView } from '../lib/mapview';
import { isLight } from '../lib/format';
import { Loading, ErrorBox, Name } from '../components/ui';
import MapControls from '../components/MapControls';
import { sessionClock, segments, redPeriods, withReds } from '../lib/sessionClock';
import DriverTelemetry from '../components/DriverTelemetry';
import SectorPanel from '../components/SectorPanel';
import { SESSION_LABEL, isRaceSession } from './SessionLive';
import DrsZones from '../components/DrsZones';
import { circuitForSim } from '../lib/circuit';
import { carAlerts } from '../lib/carAlerts';
import LapCompare from '../components/LapCompare';
import SessionChat from '../components/SessionChat';
import BossPanel from '../components/BossPanel';
import SetupEditor from '../components/SetupEditor';
import { useAuth } from '../lib/auth';
import TimingBoard, { StatusStrip } from '../components/TimingBoard';
import { useRainOutlook } from '../components/RainRadar';
import DashFeed, { RaceSummary } from '../components/DashFeed';
import Highlights from '../components/Highlights';
import RainOverlay from '../components/RainOverlay';
import RainAlert from '../components/RainAlert';
import { Lights, PreviaHost, usePrevia } from '../components/PreRace';
import { FORMATION_MS, startGrid, formationCars } from '../lib/prerace';
import PoleGhost from '../components/PoleGhost';
import Stints from '../components/Stints';

const Map3D = lazyPage(() => import('../components/Map3D'));
// Línea de tiempo de la repetición: qué eventos se marcan y con qué color
const TL_KINDS = { overtake: '#64748b', pit: '#f59e0b', crash: '#ef4444', collision: '#ef4444', spin: '#f97316', sc: '#eab308', vsc: '#eab308', red: '#dc2626', penalty: '#facc15', fastest: '#a855f7', finish: '#fff', start: '#22c55e', lockup: '#fb923c', dnf: '#ef4444' };

const CATS = {
  radios: ['radio'],
  incidents: ['crash', 'collision', 'spin', 'error', 'red', 'sc', 'vsc', 'dnf', 'penalty'],
  pits: ['pit'],
  limits: ['limits'],
};
// Qué se dibuja sobre el mapa (el minuto a minuto tiene sus propios filtros)
const OPTS = [['names', 'Nombres en pista'], ['micro', 'Microsectores'], ['incidents', 'Aviso de incidentes'], ['pits', 'Cartel BOX'], ['limits', 'Aviso de límites de pista']];
const mmss = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600); return `${h ? h + ':' : ''}${String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`; };
const code = (name) => { const w = (name ?? '').trim().split(/\s+/); return (w[w.length - 1] ?? '').slice(0, 3).toUpperCase(); };

export default function Dashboard() {
  const { simId } = useParams();
  const flags = useFlags();
  const sim = useQuery(`dashsim:${simId ?? 'auto'}`, () => findSim(simId), [simId]);
  useLiveRefresh(sim);
  if (flags.loading || sim.loading) return <div className="wrap section"><Loading rows={8} /></div>;
  if (!flags.data?.race_dashboard?.enabled) {
    return <div className="wrap section"><h1 className="display h2">Dashboard no disponible</h1><p className="muted">Esta función está desactivada por los admins.</p><Link className="btn" to="/vivo">Ir a la transmisión</Link></div>;
  }
  if (sim.error) return <div className="wrap section"><ErrorBox error={sim.error} /></div>;
  if (!sim.data) return <div className="wrap section"><h1 className="display h2">Dashboard</h1><p className="muted">No hay ninguna sesión para mostrar todavía.</p></div>;
  return <DashboardInner key={sim.data.id} sim={sim.data} flags={flags.data} />;
}

function DashboardInner({ sim, flags }) {
  const { me } = useAuth();
  const base = useBase();
  const feed = useFeed(sim);
  // Radar de lluvia (sólo en vivo): la tarjeta de clima lo usa si ya ve lluvia en camino
  const outlook = useRainOutlook(sim.status === 'en_vivo' ? sim.id : null);
  const extra = useQuery(`dashextra:${sim.id}`, async () => ({
    circuit: await circuitForSim(sim),
  }), [sim.id]);
  const isRace = isRaceSession(sim.session);
  const startMs = new Date(sim.starts_at).getTime(), endMs = new Date(sim.ends_at).getTime();
  const instant = endMs - startMs < 30000;

  // ── Opciones elegidas por el usuario (se recuerdan)
  const [opts, setOpts] = useState(() => { try { return { names: true, micro: true, radios: true, incidents: true, pits: true, limits: true, theme: '', ink: 'auto', inkCustom: '#ffffff', layout: 'clasico', showFeed: true, showWall: true, showSum: true, showChat: true, ...JSON.parse(localStorage.getItem('cmsf1-dash') ?? '{}') }; } catch { return { names: true, micro: true, radios: true, incidents: true, pits: true, limits: true, theme: '', ink: 'auto', inkCustom: '#ffffff', layout: 'clasico', showFeed: true, showWall: true, showSum: true, showChat: true }; } });
  const toggle = (k) => setOpts((o) => { const n = { ...o, [k]: !o[k] }; try { localStorage.setItem('cmsf1-dash', JSON.stringify(n)); } catch { /* sin storage */ } return n; });
  const setOpt = (k, v) => setOpts((o) => { const n = { ...o, [k]: v }; try { localStorage.setItem('cmsf1-dash', JSON.stringify(n)); } catch { /* sin storage */ } return n; });
  const [picked, setPicked] = useState(null);
  const [mapMode, setMapModeRaw] = useState(() => { try { return localStorage.getItem('cmsf1-dash-map') ?? '2d'; } catch { return '2d'; } });
  const setMapMode = (m) => { setMapModeRaw(m); try { localStorage.setItem('cmsf1-dash-map', m); } catch { /* sin storage */ } };
  const [tab, setTab] = useState('tele');
  // Panel de la derecha: minuto a minuto, resumen, neumáticos, piloto o muro de boxes (se recuerda)
  const [side, setSideRaw] = useState(() => { if (new URLSearchParams(window.location.search).get('tab') === 'destacados') return 'hl'; try { return localStorage.getItem('cmsf1-dash-side') ?? ''; } catch { return ''; } });
  const setSide = (k) => { setSideRaw(k); try { localStorage.setItem('cmsf1-dash-side', k); } catch { /* sin storage */ } };
  const [fullTable, setFullTable] = useState(() => { try { return localStorage.getItem('cmsf1-dash-full') === '1'; } catch { return false; } });
  const toggleFull = () => setFullTable((v) => { try { localStorage.setItem('cmsf1-dash-full', v ? '0' : '1'); } catch { /* sin storage */ } return !v; });
  // Tema del dashboard a gusto del usuario: preset, colores de un equipo o variante metálica (se recuerda).
  // El color de las letras va con el fondo: en «automático» se aclara/oscurece según el panel
  // (los temas siempre oscurecen el fondo, así que en modo claro del sitio el texto va claro igual);
  // también se puede forzar claro, oscuro o un color a elección.
  const dashTheme = useMemo(() => {
    const th = opts.theme || '';
    const blend = (a, b, p) => {
      const A = [1, 3, 5].map((i) => parseInt(String(a).slice(i, i + 2), 16) || 0);
      const B = [1, 3, 5].map((i) => parseInt(String(b).slice(i, i + 2), 16) || 0);
      return '#' + A.map((v, i) => Math.round((v * p) / 100 + (B[i] * (100 - p)) / 100).toString(16).padStart(2, '0')).join('');
    };
    const lum = (hex) => {
      const c = [1, 3, 5].map((i) => { const s = (parseInt(String(hex).slice(i, i + 2), 16) || 0) / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    };
    const contrast = (a2, b2) => { const x = lum(a2), y = lum(b2); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
    let accent = '#e10600';
    const tinted = (c1, c2, metal) => {
      accent = c1;
      return {
        '--red': c1, '--red-ink': c1,
        '--bg': blend(c1, '#15151e', 16), '--panel': blend(c1, '#1f1f2b', 18), '--panel-2': blend(c1, '#282836', 18),
        '--line': blend(c1, '#3d3d55', 26),
        background: metal
          ? `linear-gradient(135deg, ${c1}99 0%, ${c2}59 45%, transparent 80%)`
          : `linear-gradient(160deg, ${c1}38 0%, transparent 55%, ${c2}2e 130%)`,
      };
    };
    let vars = {};
    if (th.startsWith('team:') || th.startsWith('teamM:')) {
      const team = (base.data?.teams ?? []).find((x) => x.id === Number(th.split(':')[1]));
      if (team) vars = tinted(team.color_primary, team.color_secondary, th.startsWith('teamM:'));
    } else if (th === 'f1') vars = tinted('#e10600', '#15151e', false);
    else if (th === 'carbon') { accent = '#9aa0a6'; vars = { '--red': '#9aa0a6', '--red-ink': '#c3cad4', '--bg': '#101016', '--panel': '#1b1b24', '--panel-2': '#23232f', '--line': '#2e2e3d', background: 'linear-gradient(160deg, #2a2a38, #15151e 60%)' }; }
    else if (th === 'hielo') vars = tinted('#2563eb', '#7dd3fc', false);
    const mode = opts.ink || 'auto';
    // Sin tema y en automático no se toca nada: ya manda el tema del sitio (claro u oscuro)
    if (mode === 'auto' && !vars['--panel']) return vars;
    const panelHex = vars['--panel'] || '#1f1f2b';
    let textCol, mutedCol, faintCol, redInk = vars['--red-ink'];
    if (mode === 'light') { textCol = '#f4f4f7'; mutedCol = '#b6b6c8'; faintCol = '#9090a6'; }
    else if (mode === 'dark') { textCol = '#15151e'; mutedCol = '#45455c'; faintCol = '#6f6f88'; }
    else if (mode === 'custom') {
      textCol = /^#[0-9a-f]{6}$/i.test(String(opts.inkCustom || '')) ? opts.inkCustom : '#ffffff';
      mutedCol = blend(textCol, panelHex, 68); faintCol = blend(textCol, panelHex, 45);
    } else {
      const darkBg = lum(panelHex) < 0.25;
      if (darkBg) { textCol = '#f4f4f7'; mutedCol = '#b6b6c8'; faintCol = '#9090a6'; }
      else { textCol = '#15151e'; mutedCol = '#45455c'; faintCol = '#6f6f88'; }
      redInk = accent;
      for (const p of [70, 55, 40, 25]) { if (contrast(redInk, panelHex) >= 3) break; redInk = blend(accent, darkBg ? '#ffffff' : '#15151e', p); }
    }
    return { ...vars, '--text': textCol, '--muted': mutedCol, '--faint': faintCol, ...(redInk ? { '--red-ink': redInk } : {}), color: textCol };
  }, [opts.theme, opts.ink, opts.inkCustom, base.data]);

  // ── Reloj: en vivo o repetición
  const finished = sim.status === 'terminada' || Date.now() > endMs + BROADCAST_DELAY_MS || instant;
  const [replay, setReplay] = useState(finished);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(finished ? 16 : 4);
  const [t, setT] = useState(replay ? 0 : -1);
  const rt = useRef(0), rtAt = useRef(performance.now());
  // Momentos destacados: cada uno salta 7 s antes y sigue al protagonista; "Ver todos" los pasa uno detrás del otro
  const [hl, setHl] = useState(null); // { list, i }
  // ?t=<ms> (desde el minuto a minuto de En vivo): arranca la repetición en ese momento siguiendo al protagonista
  const startAt = useRef((() => { const q = new URLSearchParams(window.location.search); const v = Number(q.get('t')); return Number.isFinite(v) && q.has('t') ? { t: v, id: Number(q.get('d')) || null } : null; })());
  const playAt = (e) => {
    rt.current = Math.max(0, e.t - 7000); setT(rt.current);
    setReplay(true); setPlaying(true); setSpeed(1); setMapModeRaw('3d');
    const id = (e.drivers ?? [])[0]; if (id != null) setPicked(id);
  };
  useEffect(() => {
    if (!hl || !replay) return;
    const cur = hl.list[hl.i];
    if (cur && t > cur.t + 8000) {
      const nx = hl.i + 1;
      if (nx < hl.list.length) { setHl({ ...hl, i: nx }); playAt(hl.list[nx]); } else setHl(null);
    }
  }, [t]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = useRef({ offset: 0, maxT: 0, speed, playing, replay });
  const maxT = useMemo(() => { let m = 0; for (const r of feed.laps.values()) if (r.total_ms > m) m = r.total_ms; return m; }, [feed.laps]);
  useEffect(() => {
    if (!startAt.current || !maxT) return;
    const x = startAt.current; startAt.current = null;
    playAt({ t: x.t, drivers: x.id ? [x.id] : [] });
  }, [maxT]); // eslint-disable-line react-hooks/exhaustive-deps
  live.current = { offset: feed.offset, maxT, speed, playing, replay, map3d: mapMode === '3d' };
  // Reloj para el 3D: lo que se está viendo en este instante, entre un dibujo de la página y el siguiente
  const clock3d = () => {
    const L = live.current;
    if (!L.replay) return { t: Date.now() + L.offset - startMs - BROADCAST_DELAY_MS, rate: 1 };
    const run = L.playing && rt.current < (finished ? L.maxT : Infinity);
    return { t: rt.current + (run ? Math.min(1000, performance.now() - rtAt.current) * L.speed : 0), rate: run ? L.speed : 0 };
  };
  useEffect(() => {
    let raf, lastSet = performance.now();
    const loop = (ts) => {
      const L = live.current, dt = ts - lastSet; // todo lo que pasó desde el último dibujo (sumar sólo un cuadro hacía la repetición 6 veces más lenta)
      if (dt > (cover.on ? 500 : L.map3d ? 200 : 100)) { // 10 por segundo (5 con el 3D, que lleva su propio reloj): alcanza y no traba la página
        lastSet = ts; rtAt.current = performance.now();
        if (L.replay) {
          const liveT = finished ? L.maxT : Date.now() + L.offset - startMs - BROADCAST_DELAY_MS;
          if (L.playing) rt.current = Math.min(Math.min(liveT, finished ? L.maxT : liveT), rt.current + Math.min(1000, dt) * L.speed);
          setT(rt.current);
        } else setT(Date.now() + L.offset - startMs - BROADCAST_DELAY_MS);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [finished, startMs]);

  // Cuando termina, pasa a la repetición parada en el final (antes el reloj seguía corriendo sin sesión)
  useEffect(() => { if (finished && !replay) { rt.current = Math.max(0, t); setReplay(true); setPlaying(true); setSpeed(1); } }, [finished]); // eslint-disable-line react-hooks/exhaustive-deps

  const b = base.data;
  const circuit = extra.data?.circuit;
  const track = useMemo(() => trackFor(circuit), [circuit]);
  const prof = useMemo(() => (circuit !== undefined ? trackProfile(track, { lengthKm: circuit?.length_km, baseLapMs: sim.input.circuit.base_lap_ms }) : null), [track, circuit]); // eslint-disable-line react-hooks/exhaustive-deps
  const info = useMemo(() => {
    if (!b) return {};
    const season = b.season[sim.races.season_id];
    return Object.fromEntries(sim.input.drivers.map((d) => {
      const team = teamIn(b.team[d.team_id], season?.number);
      return [d.id, { ...d, helmet3d: b.driver[d.id]?.helmet_3d_url, photo: b.driver[d.id]?.photo_url ?? null, team, color: team?.color_primary ?? '#888', num: d.number ?? code(d.name).slice(0, 2), slug: team?.slug, code: code(d.name) }];
    }));
  }, [b, sim.id]);

  const gridIds = useMemo(() => (isRace && Array.isArray(sim.input.grid) && sim.input.grid.length ? startGrid(sim.input) : []), [sim.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const previa = usePrevia({ simId: sim.id, toStart: -(t + BROADCAST_DELAY_MS), ready: isRace && !replay && !finished && !!b && !!circuit && gridIds.length > 0 && t !== -1 });

  // ── Dónde está cada auto
  const byDriver = useMemo(() => lapsByDriver(feed.laps), [feed.laps]);
  const baseMs = sim.input.circuit.base_lap_ms;
  const ids = sim.input.drivers.map((d) => d.id);
  // Motor en vivo y mirando en vivo: la posición sale del estado actual de la sesión
  const positions = useLivePositions(sim, !replay && !finished);
  const lastSecs = useMemo(() => {
    const m = {};
    for (const r of feed.laps.values()) if (r.secs && (!m[r.driver_id] || r.total_ms > m[r.driver_id].t)) m[r.driver_id] = { t: r.total_ms, secs: r.secs };
    return m;
  }, [feed.laps]);
  // Última parada en boxes de cada auto (para dibujar la salida por la calle de boxes)
  const pitOut = useMemo(() => {
    const m = {};
    for (const e of feed.events) if (e.kind === 'pit' && e.t <= t) for (const id of e.drivers ?? []) m[id] = e.t;
    return m;
  }, [feed.events, Math.floor(t / 1000)]); // eslint-disable-line react-hooks/exhaustive-deps
  // Repetición: camino de cada auto (vueltas completas) y tandas de las prácticas, calculados una sola vez por dato nuevo
  const paths = useMemo(() => new Map(isRace ? ids.map((id) => [id, lapPath(byDriver.get(id) ?? [])]) : []), [byDriver, isRace]); // eslint-disable-line react-hooks/exhaustive-deps
  const schedules = useMemo(() => (isRace ? {} : Object.fromEntries(ids.map((id) => [id, buildSchedule(byDriver.get(id) ?? [], baseMs, id)]))), [byDriver, isRace, baseMs]); // eslint-disable-line react-hooks/exhaustive-deps
  const cars = useMemo(() => {
    if (t < 0) {
      // Antes de largar: la grilla formada, la vuelta de formación y otra vez a su cajón
      if (!isRace || replay || !gridIds.length) return [];
      return formationCars(gridIds, t + BROADCAST_DELAY_MS, circuit?.length_km, (sim.input.pit_start ?? []).map((x) => x.driver_id))
        .map((c, i) => ({ id: c.id, frac: c.progress, laps: -i * 1e-4, kind: 'run', lap: 0, pos: c.pos, side: c.side }));
    }
    if (positions && !replay) {
      const list = positions.cars.map((c) => {
        if (c.w === 'out' || (c.w === 'fin' && !(c.tr?.length && t < c.tr.at(-1)[1]))) return isRace ? { id: c.id, frac: 0, laps: c.lap, kind: c.w === 'out' ? 'dnf' : 'fin', lap: c.lap } : null;
        const at = livePlace(c, freezeT(positions, t), lastSecs[c.id]?.secs, baseMs, isRace ? pitOut[c.id] ?? null : null);
        if (!at) return null;
        return { id: c.id, frac: at.progress, laps: isRace && at.laps != null ? at.laps : c.lap + at.progress, kind: isRace ? 'run' : at.kind, lap: isRace && at.laps != null ? Math.floor(at.laps) + 1 : c.lap + 1, pit: !!at.pit, ...(c.tr?.length ? { at: (x) => smoothTrail(c.tr, freezeT(positions, x)) } : {}), s: c.s ?? 0, t0: c.t0 != null ? Number(c.t0) : null };
      }).filter(Boolean);
      // Bandera roja (carrera): en el mapa esperan formados en la calle de boxes, en el orden de carrera
      if (isRace && redFlagNow(feed.events, t)) {
        const order = list.filter((c) => c.kind === 'run').sort((a, b) => b.laps - a.laps);
        order.forEach((c, i) => { c.frac = pitParkFrac(i + 1); c.pit = true; delete c.at; });
      }
      return list;
    }
    if (isRace) return carStates(byDriver, t, ids).map((c) => ({ id: c.id, at: paths.get(c.id), frac: ((c.progress % 1) + 1) % 1, laps: c.progress, kind: c.status === 'dnf' ? 'dnf' : c.status === 'fin' ? 'fin' : 'run', lap: c.lap }));
    return ids.map((id) => {
      const sch = schedules[id], at = locate(sch, t);
      return at ? { id, at: (x) => locate(sch, x)?.progress ?? null, frac: ((at.progress % 1) + 1) % 1, laps: at.progress, kind: at.kind } : null;
    }).filter(Boolean);
  }, [byDriver, t, isRace, positions, replay, lastSecs, pitOut, feed.events, gridIds, circuit]);

  // Vuelta en curso de cada auto (sectores en tiempo real en la tabla)
  // Pilotos del equipo del jefe (para el setup desde el dashboard)
  const myDrivers = simDrivers(me, sim, WALL);
  const setupDrivers = simDrivers(me, sim, ['setup']);
  const liveTyres = positions && !replay ? Object.fromEntries(positions.cars.filter((c) => c.tyre).map((c) => [c.id, c.tyre])) : null;
  const liveLaps = positions && !replay && t >= 0 ? Object.fromEntries(positions.cars.map((c) => [c.id, liveLap(c, t)])) : null;

  const pathRef = useRef(null);
  const [len, setLen] = useState(0);
  useEffect(() => { if (pathRef.current) setLen(pathRef.current.getTotalLength()); }, [track.d]);
  const vb = track.viewBox.split(/[\s,]+/).map(Number);
  const scale = Math.max(vb[2], vb[3]) / 1000;
  const dots = len ? cars.filter((c) => c.kind !== 'dnf').map((c) => {
    const p = trackPoint(pathRef.current, len, t >= 0 && positions && !replay ? lapFrac(c.frac, sim.input.circuit.sectors) : c.frac, c.pit ? 22 * scale : (c.side ?? 0) * 5 * scale);
    return { ...c, x: p.x, y: p.y };
  }) : [];
  const view = useMapView(track.viewBox, dots, !!flags.map_zoom?.enabled);
  const dz = view.dz;

  // ── Microsectores del piloto elegido (o del líder)
  const sec = useMemo(() => (prof ? sessionSectors(feed.laps, prof) : null), [feed.laps, prof]);
  // Cronometraje en vivo continuo (carrera): orden y diferencias se mueven todo el tiempo, igual que el mapa
  // En la repetición y al terminar se arma con las vueltas publicadas: mismo criterio, y en la meta manda el resultado
  const slots = useMemo(() => [...gridIds, ...ids.filter((id) => !gridIds.includes(id))], [gridIds]); // eslint-disable-line react-hooks/exhaustive-deps
  const timing = useMemo(() => (isRace && t >= 0 ? liveTower(positions && !replay ? positions : replayPositions(byDriver, t, slots), byDriver, t, slots) : null), [isRace, positions, replay, byDriver, t, slots]);
  // Prácticas y clasificación: posiciones de la tanda (los eliminados quedan atrás, con el tiempo de su tanda)
  const tSec = t < 0 ? -1 : Math.floor(t / 1000);
  const sessTower = useMemo(() => (isRace || t < 0 ? null : sessionTower(feed.laps.values(), ids, t, withReds(segments(sim), redPeriods(feed.events, t)), feed.events)),
    [isRace, feed.laps, feed.events, tSec]); // eslint-disable-line react-hooks/exhaustive-deps
  const order = useMemo(() => {
    if (isRace && timing?.size) return [...timing.entries()].sort((a, c) => a[1].pos - c[1].pos).map(([id]) => id);
    if (isRace) return [...cars].sort((a, c) => {
      // Orden por datos duros del estado (vuelta, sector y hora de inicio de sector): no salta con la
      // interpolación del mapa, que bajo SC (autos pegados) invertía vecinos hasta el cruce de la línea.
      if (a.t0 != null && c.t0 != null) return c.lap - a.lap || (c.s ?? 0) - (a.s ?? 0) || a.t0 - c.t0 || a.id - c.id;
      return c.laps - a.laps || a.id - c.id;
    }).map((c) => c.id);
    return sessTower ? [...sessTower.keys()] : ids;
  }, [cars, isRace, timing, sessTower]); // eslint-disable-line react-hooks/exhaustive-deps
  // Intervalo en vivo con el de adelante: se estima del sector en curso (inicio + fracción recorrida)
  // para que la distancia se mueva en tiempo real y no recién al cruzar la línea.
  const liveInt = useMemo(() => {
    const m = {};
    if (!isRace || replay || t < 0 || !positions) return m;
    const byId = Object.fromEntries(cars.map((c) => [c.id, c]));
    const SPLIT = sim.input.circuit.sectors ?? [0.33, 0.35, 0.32];
    for (let i = 1; i < order.length; i++) {
      const A = byId[order[i - 1]], B = byId[order[i]];
      const la = A && liveLaps?.[A.id], lb = B && liveLaps?.[B.id];
      if (!A || !B || !la || !lb || A.lap !== B.lap || la.proj == null || lb.proj == null) continue;
      const startA = t - la.elapsed, startB = t - lb.elapsed;
      let gap = null;
      if (la.cur === lb.cur) gap = (startB + lb.proj * la.frac) - (startA + la.proj * la.frac);
      else if (la.cur === lb.cur + 1) {
        const projNext = lb.proj * (SPLIT[la.cur] / Math.max(0.01, SPLIT[lb.cur]));
        gap = (startB + lb.proj + projNext * la.frac) - (startA + la.proj * la.frac);
      }
      if (gap != null && Number.isFinite(gap) && gap >= -2000) m[B.id] = Math.round(Math.max(0, gap));
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cars, liveLaps, order, isRace, replay, positions, Math.floor(t / 500)]); // eslint-disable-line react-hooks/exhaustive-deps
  const focus = picked ?? order.find((id) => liveLaps?.[id] && !['in', 'out'].includes(liveLaps[id].kind)) ?? order[0] ?? null;
  const liveFocus = liveLaps?.[focus];
  const microColors = useMemo(() => {
    if (!sec || focus == null || t < 0) return null;
    // Motor en vivo: la vuelta en curso todavía no está publicada; se arma con los sectores que ya cerró
    // (y lo recorrido del que está corriendo), repartidos en sus microsectores según el trazado.
    if (liveFocus && prof && !['in', 'out'].includes(liveFocus.kind)) {
      const per = MICRO / 3;
      const pbs = sec.byDriver.get(focus)?.filter((r) => r.micro) ?? [];
      return Array.from({ length: MICRO }, (_, m) => {
        const k = Math.floor(m / per);
        const total = liveFocus.done[k] ?? (k === liveFocus.cur ? liveFocus.proj : null);
        if (total == null) return null;
        if (k === liveFocus.cur && m - k * per >= Math.floor(liveFocus.frac * per)) return null;
        const w = prof.share.slice(k * per, (k + 1) * per), sum = w.reduce((a, b) => a + b, 0);
        const ms = (prof.share[m] / sum) * total;
        const pb = Math.min(...pbs.map((r) => r.micro[m]), Infinity);
        return sectorClass(ms, sec.bestMicro[m], pb) || 'yellow';
      });
    }
    const rows = byDriver.get(focus) ?? [];
    const row = rows.find((r) => r.lap_ms && r.total_ms - r.lap_ms <= t && t < r.total_ms);
    if (!row) return null;
    const mine = sec.byDriver.get(focus)?.find((r) => r.lap === row.lap && r.micro);
    if (!mine) return null;
    const upTo = Math.floor(((t - (row.total_ms - row.lap_ms)) / row.lap_ms) * MICRO);
    const pbs = sec.byDriver.get(focus)?.filter((r) => r.micro && r.total_ms < row.total_ms) ?? [];
    return Array.from({ length: MICRO }, (_, m) => {
      if (m >= upTo) return null;
      const pb = Math.min(...pbs.map((r) => r.micro[m]), Infinity);
      return sectorClass(mine.micro[m], sec.bestMicro[m], pb) || 'yellow';
    });
  }, [sec, focus, byDriver, prof, liveFocus?.cur, liveFocus?.done.join(), t < 0 ? -1 : Math.floor(t / 400)]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Eventos
  const shown = feed.events.filter((e) => t >= 0 && e.t <= t);
  const recent = (cat, ms) => new Set(shown.filter((e) => CATS[cat].includes(e.kind) && e.t > t - ms).flatMap((e) => e.drivers ?? []));
  const pitting = opts.pits ? recent('pits', 25000) : new Set();
  const alerts = carAlerts(feed.events, t);
  const warned = opts.incidents ? new Set([...recent('incidents', 30000)]) : new Set();
  const limited = opts.limits ? recent('limits', 15000) : new Set();

  // ── Para la cámara delantera (se lee cada cuadro, sin renderizar React)
  const carsRef = useRef([]);
  carsRef.current = (t < 0 ? [] : cars).map((c) => { const tm = timing?.get(c.id) ?? sessTower?.get(c.id); return { id: c.id, at: c.at, frac: c.frac, prog: Math.floor(c.laps ?? 0) + (c.frac ?? 0), kind: c.pit ? 'pit' : c.kind, pos: tm?.pos ?? c.pos,
    gapMs: tm?.gapMs, intMs: tm?.intMs, down: tm?.lapsDown ?? 0, downInt: tm?.lapsDownInt ?? 0, tyre: liveTyres?.[c.id] }; });
  // Torre completa: los que están en el garaje (prácticas/qualy) también figuran, marcados en boxes
  if (!isRace) for (const id of order) if (!carsRef.current.some((c) => c.id === id)) { const tm = sessTower?.get(id); carsRef.current.push({ id, kind: 'garage', pos: tm?.pos, gapMs: tm?.gapMs, intMs: tm?.intMs, tyre: liveTyres?.[id] }); }

  if (base.error) return <div className="wrap section"><ErrorBox error={base.error} /></div>;
  if (!b || !prof) return <div className="wrap section"><Loading rows={8} /></div>;

  const label = SESSION_LABEL[sim.session] ?? sim.session;
  const sel = picked != null ? info[picked] : null;
  const selCar = cars.find((c) => c.id === picked);
  const showTele = flags.dashboard_telemetry?.enabled, showPov = flags.dashboard_pov?.enabled, showSec = flags.sector_times?.enabled && !isRace;
  const maxSlider = finished ? maxT : Math.max(0, Date.now() + feed.offset - startMs - BROADCAST_DELAY_MS);
  const lapAt = raceLapAt(feed.laps);
  const myTeam = new Set(me?.team_id ? [me.team_id] : []);
  const isBoss = !replay && !finished && myDrivers.length > 0;
  // Pestañas del panel de la derecha (la primera vez: el muro si sos jefe y la sesión está en vivo; si no, el minuto a minuto)
  const TABS = [
    ...(isBoss && opts.showWall !== false ? [['wall', 'Muro de boxes']] : []),
    ...(opts.showFeed !== false ? [['feed', 'Minuto a minuto']] : []),
    ...(opts.showSum !== false ? [['sum', isRace ? 'Resumen' : 'Dirección']] : []),
    ...(finished ? [['hl', 'Destacados']] : []),
    ...(isRace ? [['tyres', 'Neumáticos']] : []),
    ['driver', picked != null ? `Piloto · ${code(sel?.name)}` : 'Piloto'],
  ];
  const sideTab = TABS.some(([k]) => k === side) ? side : TABS[0][0];
  // Comienzo de cada vuelta del líder (para saltar de a vueltas en la repetición)
  const lapStarts = () => { const m = new Map(); for (const r of feed.laps.values()) if (r.total_ms && r.lap_ms && (!m.has(r.lap) || r.total_ms < m.get(r.lap))) m.set(r.lap, r.total_ms); return [0, ...[...m.values()].sort((x, y) => x - y)]; };
  const pick = (id) => { const next = picked === id ? null : id; setPicked(next); if (next != null) setSide('driver'); };

  // Lluvia de este momento (también en la repetición): en carrera va por vuelta, como la tarjeta del clima
  const wxLap = cars.length && t >= 0 ? Math.floor(Math.max(...cars.map((c) => c.laps))) + 1 : 1;
  const rainNow = (isRace ? feed.weather.filter((w) => w.lap <= wxLap).at(-1) ?? feed.weather[0] : feed.weather.filter((w) => (w.t ?? 0) <= t).at(-1))?.rain ?? 0;

  const layout = opts.layout || 'clasico';
  const sideHidden = layout === 'solo';
  return (
    <div className={'live dash' + (opts.theme ? ' dash-themed' : '') + ((opts.ink === 'dark' || (opts.ink === 'custom' && opts.inkCustom && !isLight(opts.inkCustom))) ? ' dash-ink-dark' : '')} style={dashTheme}>
      <PreviaHost previa={previa} sim={sim} circuit={circuit} grid={gridIds} info={info} />
      <header className="live-head dash-head">
        <div className="wrap">
          <div>
            <p className="kicker">Dashboard · {b.season[sim.races.season_id]?.name}{circuit ? ` · ${circuit.name}` : ''}</p>
            <h1 className="h3" data-title={`Dashboard · ${label} · ${sim.races.name}`}>{label} · {sim.races.name}</h1>
          </div>
          <div className="btn-row">
            <Link className="btn small dark" to={`/vivo?sim=${sim.id}`}>Transmisión</Link>
            <button type="button" className="btn small dark" onClick={() => window.dispatchEvent(new Event('cmsf1-open-chat'))}>💬 Chat</button>
            <details className="dash-theme">
              <summary className="btn small dark">🎨 Personalizar</summary>
              <div className="panel pad dash-theme-panel">
                <div className="field">
                  <label htmlFor="dth">Tema</label>
                  <select id="dth" value={opts.theme || ''} onChange={(e) => setOpt('theme', e.target.value)}>
                    <option value="">Tema de CM'S F1</option>
                    <optgroup label="Temas">
                      <option value="f1">Fórmula 1</option>
                      <option value="carbon">Carbón</option>
                      <option value="hielo">Hielo</option>
                    </optgroup>
                    <optgroup label="Equipos">
                      {b.teams.map((t) => <option key={t.id} value={`team:${t.id}`}>{t.name}</option>)}
                    </optgroup>
                    <optgroup label="Equipos metálicos">
                      {b.teams.map((t) => <option key={'m' + t.id} value={`teamM:${t.id}`}>{t.name} metálico</option>)}
                    </optgroup>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="dink">Color de las letras</label>
                  <select id="dink" value={opts.ink || 'auto'} onChange={(e) => setOpt('ink', e.target.value)}>
                    <option value="auto">Automático (según el tema)</option>
                    <option value="light">Claro</option>
                    <option value="dark">Oscuro</option>
                    <option value="custom">A elección</option>
                  </select>
                  {(opts.ink || 'auto') === 'custom' && (
                    <input type="color" aria-label="Color de las letras a elección" value={/^#[0-9a-f]{6}$/i.test(String(opts.inkCustom || '')) ? opts.inkCustom : '#ffffff'} onChange={(e) => setOpt('inkCustom', e.target.value)} style={{ width: '100%', height: 36, marginTop: 6, padding: 0, border: '1px solid var(--line)', borderRadius: 6, background: 'var(--panel-2)' }} />
                  )}
                  <p className="hint" style={{ margin: '4px 0 0' }}>En automático las letras se aclaran u oscurecen para que se lean sobre el fondo del tema.</p>
                </div>
                <div className="field">
                  <label htmlFor="dlay">Distribución</label>
                  <select id="dlay" value={layout} onChange={(e) => setOpt('layout', e.target.value)}>
                    <option value="clasico">Clásico (mapa y tabla a la izquierda)</option>
                    <option value="invertido">Panel a la izquierda</option>
                    <option value="apilado">Apilado (mapa, tabla y panel abajo)</option>
                    <option value="solo">Solo mapa y tabla</option>
                  </select>
                </div>
                <p className="faint" style={{ margin: '4px 0', fontSize: '0.82rem' }}>Qué se muestra:</p>
                <label className="check"><input type="checkbox" checked={opts.showFeed !== false} onChange={() => toggle('showFeed')} /> Minuto a minuto</label>
                <label className="check"><input type="checkbox" checked={opts.showSum !== false} onChange={() => toggle('showSum')} /> Resumen y sanciones</label>
                {isBoss && <label className="check"><input type="checkbox" checked={opts.showWall !== false} onChange={() => toggle('showWall')} /> Muro de boxes</label>}
                <label className="check"><input type="checkbox" checked={opts.showChat !== false} onChange={() => toggle('showChat')} /> Chat</label>
              </div>
            </details>
          </div>
        </div>
      </header>

      <div className="wrap section dash-wrap">
        {/* Arriba, siempre a la vista: estado de pista, vuelta, clima y el reloj */}
        <div className="dash-top">
          <StatusStrip events={feed.events} weather={feed.weather} t={t} isRace={isRace} total={sim.input.circuit.laps}
            lap={t >= 0 && cars.length ? Math.floor(Math.max(...cars.map((c) => c.laps))) + 1 : 0} clock={t < 0 ? '—' : mmss(t)} outlook={replay ? null : outlook} />
          <div className="dash-clock">
            <Link className="btn small dark" to={`/telemetria/${sim.id}`}>📈 Telemetría</Link>
            {(() => {
              if (t < 0) return <b className="mono">{isRace && !replay && t !== -1 ? `Larga en ${mmss(-t + 999)}` : 'Por largar'}</b>;
              if (isRace) return <b className="mono">{mmss(t)}</b>;
              // Prácticas y clasificación: lo que falta, con el reloj detenido durante la bandera roja
              const c = sessionClock(sim, feed.events, t);
              return <b className="mono" title={c.red ? 'Bandera roja: el reloj está detenido' : 'Lo que falta de la tanda'}>{c.red ? '🟥 ' : ''}{c.cur && c.cur.name !== 'FP' ? `${c.cur.name} · ` : ''}{mmss(c.remaining)}</b>;
            })()}
            {isRace && !replay && t < -(FORMATION_MS + BROADCAST_DELAY_MS) && <button type="button" className="btn small dark" onClick={previa.show}>🎬 Ver previa</button>}
            {!replay && t >= -(FORMATION_MS + BROADCAST_DELAY_MS) && <span className="live-pill"><span className="live-dot on" aria-hidden="true" />En vivo</span>}
            <button type="button" className="btn small dark" onClick={() => { if (finished) { rt.current = 0; setT(0); setHl(null); } else { if (!replay) rt.current = Math.max(0, t); setReplay(!replay); } setPlaying(true); }}>{replay ? (finished ? 'Desde el principio' : 'Volver al vivo') : 'Repetición'}</button>
            {replay && (
              <>
                <button type="button" className="btn small dark" onClick={() => setPlaying(!playing)}>{playing ? 'Pausa' : 'Seguir'}</button>
                <div className="seg">{[1, 4, 16, 64].map((x) => <button key={x} type="button" className={speed === x ? 'on' : ''} onClick={() => setSpeed(x)}>{x}×</button>)}</div>
                <button type="button" className="btn small dark" title="Volver 30 segundos" onClick={() => { rt.current = Math.max(0, t - 30000); setT(rt.current); setPlaying(true); }}>⏪ 30 s</button>
                {isRace && <button type="button" className="btn small dark" title="Vuelta anterior" onClick={() => { const L0 = lapStarts(); const cur = L0.filter((x) => x <= t - 1500).at(-1) ?? 0; const prev = L0.filter((x) => x < cur).at(-1) ?? 0; rt.current = prev; setT(prev); }}>◀ Vuelta</button>}
                {isRace && <button type="button" className="btn small dark" title="Vuelta siguiente" onClick={() => { const nx = lapStarts().find((x) => x > t + 500); if (nx != null) { rt.current = nx; setT(nx); } }}>Vuelta ▶</button>}
                <input type="range" aria-label="Tiempo de la sesión" min="0" max={Math.max(1, maxSlider)} value={Math.min(Math.max(0, t), maxSlider)} onChange={(e) => { rt.current = Number(e.target.value); setT(rt.current); }} />
              </>
            )}
          </div>
        </div>

        {replay && maxSlider > 0 && (
          <div className="ev-timeline" aria-label="Línea de tiempo de los eventos (tocá uno para ir a ese momento)">
            {(feed.events ?? []).filter((e) => TL_KINDS[e.kind] && e.t <= maxSlider).slice(0, 400).map((e) => (
              <button key={e.seq} type="button" style={{ left: `${(e.t / maxSlider) * 100}%`, background: TL_KINDS[e.kind] }} title={`${mmss(e.t)} · ${(e.text ?? '').replace(/^\W+\s*/, '')}`}
                aria-label={`${mmss(e.t)}: ${(e.text ?? '').replace(/^\W+\s*/, '')}`} onClick={() => { rt.current = Math.max(0, e.t - 5000); setT(rt.current); setPlaying(true); const id = (e.drivers ?? [])[0]; if (id != null) setPicked(id); }} />
            ))}
            <i style={{ left: `${(Math.min(Math.max(0, t), maxSlider) / maxSlider) * 100}%` }} aria-hidden="true" />
          </div>
        )}
        <div className="dash-layout" style={layout === 'apilado' ? { display: 'flex', flexDirection: 'column' } : layout === 'invertido' ? { gridTemplateColumns: '380px minmax(0,1fr)' } : undefined}>
          <div className="dash-main" style={layout === 'apilado' ? { display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 } : undefined}>
            <div className="seg map-tabs" role="tablist" style={{ marginBottom: 8 }}>
              <button role="tab" aria-selected={mapMode === '2d'} className={mapMode === '2d' ? 'on' : ''} onClick={() => setMapMode('2d')}>Mapa 2D</button>
              <button role="tab" aria-selected={mapMode === '3d'} className={mapMode === '3d' ? 'on' : ''} onClick={() => setMapMode('3d')}>Mapa 3D</button>
            </div>
            {isRace && !replay && !finished && mapMode === '2d' && t !== -1 && t >= -(FORMATION_MS + BROADCAST_DELAY_MS) && t < 2500 && <Lights t={t + BROADCAST_DELAY_MS} />}
            {!replay && t >= 0 && <RainAlert weather={feed.weather} t={t} />}
            {finished && !isRace && <PoleGhost laps={feed.laps} info={info} track={track} circuit={circuit} baseMs={baseMs} split={sim.input.circuit.sectors} />}
            {mapMode === '3d' && (
              <Suspense fallback={<div className="track-map soon3d"><strong>Cargando el mapa 3D…</strong></div>}>
                <Map3D clock={clock3d} track={track} circuitSlug={circuit?.slug} baseLapMs={baseMs} split={sim.input.circuit.sectors} timing={positions && !replay ? 'sector' : 'lap'} events={feed.events} simT={t}
                  carsRef={carsRef} session={sim.session} raceName={sim.input?.race?.name ?? ''} tyreLife={sim.input?.circuit?.tyre_life ?? null} totalLaps={isRace ? sim.input?.circuit?.laps : undefined} lightsOutAt={!finished && !replay ? startMs + BROADCAST_DELAY_MS - (feed.offset ?? 0) : null} info={info} followId={picked} onFollow={(id) => { if (id && id !== picked) pick(id); }} />
              </Suspense>
            )}
            <div className={'track-map dash-map' + (replay && speed >= 16 ? ' fast' : '')} style={mapMode === '3d' ? { display: 'none' } : undefined}>
              <RainOverlay rain={rainNow} />
              <svg ref={view.svgRef} {...view.handlers} viewBox={view.viewBox} role="img" aria-label={`Mapa de ${circuit?.name ?? 'la pista'} con la posición de cada auto`}>
                <path d={track.d} className="track-out" style={{ strokeWidth: 26 * scale }} />
                <path ref={pathRef} d={track.d} className="track-in" style={{ strokeWidth: 16 * scale }} />
                {isRace && len > 0 && <polyline points={pitLanePath(pathRef.current, len, 22 * scale)} className="pit-lane" style={{ strokeWidth: 8 * scale }} />}
                <DrsZones d={track.d} zones={circuit?.drs_zones} scale={scale} />
                {opts.micro && len > 0 && Array.from({ length: MICRO }, (_, m) => (
                  <path key={m} d={track.d} pathLength="1000" className={'micro ' + (microColors?.[m] ?? 'idle')} style={{ strokeWidth: 10 * scale, strokeDasharray: `${1000 / MICRO - 3} ${1000 - 1000 / MICRO + 3}`, strokeDashoffset: -(m * 1000) / MICRO }} />
                ))}
                {len > 0 && (() => { const p = pathRef.current.getPointAtLength(0); return <rect x={p.x - 3 * scale} y={p.y - 14 * scale} width={6 * scale} height={28 * scale} className="track-start" />; })()}
                {dots.map((c) => {
                  const d = info[c.id], r = (c.id === picked ? 15 : 11) * scale / dz, light = isLight(d?.color);
                  return (
                    <g key={c.id} style={{ transform: `translate(${c.x}px, ${c.y}px)`, cursor: 'pointer' }} className={'car' + (c.id === picked ? ' hl' : '') + (c.kind === 'in' || c.kind === 'out' ? ' slow' : '') + (alerts.pit.has(c.id) ? ' pit' : alerts.inc.has(c.id) ? ' inc' : '')} onClick={() => pick(c.id)}>
                      <title>{d?.name}</title>
                      {alerts.mech.has(c.id) && <g className="smoke" aria-hidden="true"><circle r={r * 0.8} cy={-r * 1.2} /><circle r={r} cx={r * 0.5} cy={-r * 2.2} /><circle r={r * 1.3} cx={-r * 0.3} cy={-r * 3.4} /></g>}
                      <circle r={r} fill={d?.color ?? '#888'} stroke={light ? '#15151e' : '#fff'} strokeWidth={2 * scale / dz} />
                      <text y={4 * scale / dz} fontSize={10 * scale / dz} fill={light ? '#15151e' : '#fff'}>{d?.number ?? code(d?.name).slice(0, 2)}</text>
                      {opts.names && <text x={r + 4 * scale / dz} y={4 * scale / dz} fontSize={11 * scale / dz} className="car-label">{code(d?.name)}</text>}
                      {warned.has(c.id) && <text y={-r - 3 * scale / dz} fontSize={14 * scale / dz} className="car-flag">⚠️</text>}
                      {(pitting.has(c.id) || c.pit) && <text y={-r - 3 * scale / dz} fontSize={10 * scale / dz} className="car-badge">BOX</text>}
                      {limited.has(c.id) && <text x={r + 4 * scale / dz} y={-8 * scale / dz} fontSize={9 * scale / dz} className="car-badge">LÍMITES</text>}
                    </g>
                  );
                })}
              </svg>
            </div>
            <details className="dash-mapopts">
              <summary>Opciones del mapa</summary>
              <div className="dash-opts" role="group" aria-label="Qué mostrar en el mapa">
                {OPTS.map(([k, name]) => <label key={k} className={'chip' + (opts[k] ? ' on' : '')}><input type="checkbox" checked={!!opts[k]} onChange={() => toggle(k)} />{name}</label>)}
              </div>
              {opts.micro && <p className="faint map-note">Microsectores de {focus != null ? info[focus]?.name : 'ningún piloto'}: <i className="lg purple" /> mejor de la sesión · <i className="lg green" /> mejor propio · <i className="lg yellow" /> más lento.</p>}
              {track.reference && <p className="faint map-note">Trazado de referencia: este circuito todavía no tiene su SVG propio cargado.</p>}
              {!track.own && !track.reference && <p className="faint map-note">Trazado provisorio: este circuito todavía no tiene su SVG cargado.</p>}
              <MapControls view={view} drivers={sim.input.drivers} info={info} />
            </details>

            <section className={'panel lt-panel' + (fullTable ? ' lt-full' : '')} aria-label="Tabla de tiempos">
              <div className="lt-head">
                <h2 className="h4">Tabla de tiempos</h2>
                <button type="button" className="btn small ghost" aria-pressed={fullTable} onClick={toggleFull}>{fullTable ? 'Tabla simple' : 'Ver todas las columnas'}</button>
              </div>
              <TimingBoard order={order} info={info} laps={feed.laps} sec={sec} t={t} isRace={isRace} cars={cars} pitting={pitting} picked={picked} onPick={pick} liveLaps={liveLaps} liveTyres={liveTyres} liveInt={liveInt} timing={timing} sess={sessTower} />
            </section>
          </div>

          <aside className="dash-side panel" aria-label="Panel de la sesión" hidden={sideHidden} style={layout === 'invertido' ? { order: -1 } : undefined}>
            <div className="dash-tabs" role="tablist">
              {TABS.map(([k, name]) => <button key={k} type="button" role="tab" aria-selected={sideTab === k} className={sideTab === k ? 'on' : ''} onClick={() => setSide(k)}>{name}</button>)}
            </div>
            <div className="dash-tabbody">
              {/* El muro queda montado aunque se cambie de pestaña: así no se pierden las órdenes a medio escribir */}
              {isBoss && opts.showWall !== false && (
                <div hidden={sideTab !== 'wall'}>
                  <BossPanel sim={sim} info={info} />
                  {!isRace && setupDrivers.length > 0 && (
                    <section className="panel pad" style={{ marginTop: 12 }} aria-labelledby="dash-setup-h">
                      <h2 id="dash-setup-h" className="h3" style={{ marginTop: 0 }}>Setup del auto</h2>
                      <p className="faint" style={{ marginTop: 0, fontSize: '0.82rem' }}>Vale para las próximas salidas y sesiones. Se congela 5 minutos antes de la clasificación (parc fermé).</p>
                      <SetupEditor raceId={sim.race_id} drivers={setupDrivers} circuit={circuit} compact />
                    </section>
                  )}
                </div>
              )}
              {sideTab === 'feed' && <DashFeed events={feed.events} t={t} lapAt={lapAt} mmss={mmss} highlight={myTeam} info={info} onReplay={(e) => { setHl(null); playAt(e); }} />}
              {sideTab === 'hl' && <Highlights events={feed.events} totalLaps={sim.input?.circuit?.laps} mmss={mmss} info={info} current={hl ? hl.list[hl.i]?.seq : null}
                onPlay={(e) => { setHl(null); playAt(e); }} onPlayAll={(list) => { if (!list.length) return; setHl({ list, i: 0 }); playAt(list[0]); }} onStop={() => setHl(null)} />}
              {sideTab === 'sum' && <RaceSummary events={feed.events} t={t} lapAt={lapAt} mmss={mmss} info={info} />}
              {sideTab === 'tyres' && (
                <>
                  <p className="faint" style={{ marginTop: 0, fontSize: '0.82rem' }}>Neumáticos de cada piloto, vuelta por vuelta, en el orden actual.</p>
                  <Stints byDriver={new Map([...byDriver].map(([id, rows]) => [id, rows.filter((r) => r.total_ms <= t)]))} order={order} info={info} total={sim.input.circuit.laps} />
                </>
              )}
              {sideTab === 'driver' && (
                picked == null ? (
                  <>
                    <p className="muted" style={{ marginTop: 0 }}>Tocá un piloto en el mapa o en la tabla para ver su telemetría{showSec ? ', sus sectores' : ''}{showPov ? ' y la cámara delantera' : ''}.</p>
                    <LapCompare sec={sec} prof={prof} info={info} drivers={sim.input.drivers} t={t < 0 ? 0 : t} />
                  </>
                ) : (
                  <section className="dash-driver" style={{ '--team': sel?.color }} aria-label={`Piloto ${sel?.name}`}>
                    <div className="row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                      <div><p className="kicker" style={{ margin: 0 }}>{sel?.team?.name}</p><h2 className="h3" style={{ margin: 0 }}><span className="sector-bar" /> <Name name={sel?.name} /></h2></div>
                      <button type="button" className="btn small dark" onClick={() => setPicked(null)}>Soltar</button>
                    </div>
                    <div className="seg" role="tablist" style={{ margin: '10px 0' }}>
                      {showTele && <button role="tab" aria-selected={tab === 'tele'} className={tab === 'tele' ? 'on' : ''} onClick={() => setTab('tele')}>Telemetría</button>}
                      {showSec && <button role="tab" aria-selected={tab === 'sect'} className={tab === 'sect' ? 'on' : ''} onClick={() => setTab('sect')}>Sectores</button>}
                      {showPov && <button role="tab" aria-selected={tab === 'pov'} className={tab === 'pov' ? 'on' : ''} onClick={() => setTab('pov')}>Cámara</button>}
                      <button role="tab" aria-selected={tab === 'cmp'} className={tab === 'cmp' ? 'on' : ''} onClick={() => setTab('cmp')}>Comparar</button>
                    </div>
                    {tab === 'tele' && showTele && <DriverTelemetry prof={prof} driverId={picked} progress={selCar?.frac ?? 0} color={sel?.color} moving={!!selCar && !['dnf', 'fin', 'crash', 'stopped'].includes(selCar.kind)} />}
                    {tab === 'sect' && showSec && <SectorPanel driverId={picked} info={info} laps={feed.laps} circuit={circuit} t={t < 0 ? -1 : t} onClose={() => setTab('tele')} />}
                    {tab === 'pov' && showPov && mapMode === '3d' && <p className="muted">Ya tenés abierto el mapa 3D: elegí ahí la cámara Onboard, o pasá al Mapa 2D para ver la cámara acá.</p>}
                    {tab === 'pov' && showPov && mapMode !== '3d' && (
                      <Suspense fallback={<Loading rows={5} />}>
                        <Map3D clock={clock3d} track={track} circuitSlug={circuit?.slug} baseLapMs={baseMs} split={sim.input.circuit.sectors} timing={positions && !replay ? 'sector' : 'lap'} events={feed.events} simT={t} lengthKm={circuit?.length_km} carsRef={carsRef} session={sim.session} raceName={sim.input?.race?.name ?? ''} tyreLife={sim.input?.circuit?.tyre_life ?? null} totalLaps={isRace ? sim.input?.circuit?.laps : undefined} lightsOutAt={!finished && !replay ? startMs + BROADCAST_DELAY_MS - (feed.offset ?? 0) : null} info={info} followId={picked} onFollow={(id) => id && setPicked(id)} initialMode="onboard"
                          telemetry={(frac) => (showTele ? telemetryAt(prof, picked, frac) : null)} />
                      </Suspense>
                    )}
                    {tab === 'cmp' && <LapCompare sec={sec} prof={prof} info={info} drivers={sim.input.drivers} t={t < 0 ? 0 : t} />}
                    {!showTele && !showSec && !showPov && tab !== 'cmp' && <p className="muted">Las vistas del piloto están desactivadas por los admins.</p>}
                  </section>
                )
              )}
            </div>
          </aside>
        </div>
      </div>
      {opts.showChat !== false && <SessionChat raceId={sim.race_id} session={sim.session} />}
    </div>
  );
}

