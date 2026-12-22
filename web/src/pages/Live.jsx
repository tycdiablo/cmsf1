import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useBase, useStandings, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { findSim, useLiveRefresh, useLivePositions, livePlace, freezeT, useFeed, lapsByDriver, carStates, typicalLap, GENERIC_TRACK, TYRE, fmtMs, BROADCAST_DELAY_MS, raceLapAt, redFlagNow, pitParkFrac, liveTower } from '../lib/sim';
import RainOverlay from '../components/RainOverlay';
import RainAlert from '../components/RainAlert';
import RainRadar from '../components/RainRadar';
import { rainLevel, trackWetness } from '../lib/weather';
import { buildText, lapSummary, finalSummary, waLink } from '../lib/whatsapp';
import Stints from '../components/Stints';
import { isLight } from '../lib/format';
import DriverOfDay from '../components/DriverOfDay';
import { Loading, ErrorBox, Name } from '../components/ui';
import Countdown from '../components/Countdown';
import SessionLive, { isRaceSession } from './SessionLive';
import SessionChat from '../components/SessionChat';
import DashLink from '../components/DashLink';
import DrsZones from '../components/DrsZones';
import { circuitForSim } from '../lib/circuit';
import { carAlerts } from '../lib/carAlerts';
import { trackFor, trackPoint, pitLanePath } from '../lib/track';
import { usePosChanges, PosArrow } from '../lib/posChanges';
import { fmtLap } from '../sim/live';
import { REPLAYABLE } from '../components/DashFeed';
import { WeatherStrip, BestSectors, GapGraph, CompareCars, shareMapPng, lastLapGif } from '../components/Map2DExtras';
import BossPanel from '../components/BossPanel';
import PilotRadio from '../components/PilotRadio';
const Previa = lazy(() => import('../components/Previa'));
import { unlockPreviaAudio } from '../lib/previaAudio';
import { poll } from '../lib/poll';
const Map3D = lazy(() => import('../components/Map3D'));

// ───────────────── Reloj de transmisión. 10 por segundo alcanza: el mapa 3D suaviza solo el movimiento y el 2D tiene
// transición; redibujar toda la página 30 veces por segundo era lo que la trababa.
function useNow(offset, fps = 10) {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    let raf, last = 0;
    const loop = (t) => {
      if (t - last > 1000 / fps) { last = t; setNow(Date.now() + offset); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [offset, fps]);
  return now;
}

function useFollow() {
  const [follow, setFollow] = useState(() => {
    try { return JSON.parse(localStorage.getItem('cmsf1-follow') ?? '[]'); } catch { return []; }
  });
  const toggle = (teamId) => {
    const next = follow.includes(teamId) ? follow.filter((x) => x !== teamId) : [...follow, teamId];
    setFollow(next);
    try { localStorage.setItem('cmsf1-follow', JSON.stringify(next)); } catch { /* sin storage */ }
  };
  return [follow, toggle];
}

// ───────────────── Semáforo de largada: se prende una luz por segundo y se apagan todas juntas
function Lights({ t }) {
  // Las luces se prenden en los últimos 6 segundos antes de la largada (una por segundo) y se apagan juntas
  const lit = t - (BROADCAST_DELAY_MS - 6000);
  const on = t < 0 || lit < 0 ? 0 : t >= BROADCAST_DELAY_MS ? 0 : Math.min(5, Math.floor(lit / 1000) + 1);
  const out = t >= BROADCAST_DELAY_MS;
  return (
    <div className="lights" role="img" aria-label={out ? 'Luces apagadas: largada' : `${on} de 5 luces encendidas`}>
      <div className="lights-row">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="light-col"><span className={i < on ? 'on' : ''} /><span className={i < on ? 'on' : ''} /></div>
        ))}
      </div>
      <p>{out ? '¡Luces apagadas y largan!' : on ? 'Atentos…' : 'Vuelta de formación'}</p>
    </div>
  );
}

// ───────────────── Mapa 2D
// Opciones del mapa 2D (se guardan en el navegador). Por defecto: todo prendido menos el viento y el color de goma.
const MAP2D_OPTS = [
  ['drs', 'DRS: el auto se ilumina en verde', true], ['gap', 'Diferencia con el de adelante al lado de cada auto', true],
  ['moves', 'Flechas ▲▼ cuando alguien gana o pierde un lugar', true], ['pitTimer', 'Cronómetro de la parada en boxes', true],
  ['blue', 'Aro azul al auto que recibe bandera azul', true], ['sc', 'Safety Car en el mapa', true], ['yellow', 'Tramo en amarillo donde hubo un incidente', true],
  ['rc', 'Carteles de dirección de carrera sobre el mapa', true], ['lastLap', 'Última vuelta al pasar el mouse o tocar el auto', true],
  ['tyreRing', 'Borde del auto con el color del neumático', false], ['wind', 'Flecha del viento', false],
  ['boxes', 'Calle de boxes con el box de cada equipo', true], ['sectors', 'Sectores del auto elegido pintados en la pista', true],
  ['pitSpeed', 'Calle de boxes en naranja (velocidad limitada)', true], ['finishZoom', 'Zoom a la meta en la llegada', true],
  ['turns', 'Números de las curvas (aproximados)', false], ['speed', 'Pista coloreada por velocidad (rojo lento, verde rápido)', false],
  ['rejoin', 'Dónde volvería a la pista si para ahora (auto elegido)', false], ['stint', 'Barra del stint de tus autos (sólo vos los ves)', true],
  ['pitwall', 'Modo muro: sólo los autos de tu equipo', false], ['cb', 'Colores para daltónicos', false],
  ['weatherStrip', 'Clima vuelta a vuelta (abajo del mapa)', true], ['bestSectors', 'Mejores sectores (abajo del mapa)', true],
  ['gapGraph', 'Gráfico de diferencias (abajo del mapa)', false], ['compare', 'Comparar dos autos (abajo del mapa)', false],
];
function useMap2dPrefs() {
  const [p, setP] = useState(() => { try { return { ...Object.fromEntries(MAP2D_OPTS.map(([k, , d]) => [k, d])), ...JSON.parse(localStorage.getItem('cmsf1-2d-prefs') ?? '{}') }; } catch { return Object.fromEntries(MAP2D_OPTS.map(([k, , d]) => [k, d])); } });
  const set = (k, v) => setP((o) => { const n = { ...o, [k]: v }; try { localStorage.setItem('cmsf1-2d-prefs', JSON.stringify(n)); } catch { /* sin storage */ } return n; });
  return [p, set];
}
const TYRE_RING = { S: '#ef4444', M: '#facc15', H: '#f8fafc', I: '#22c55e', W: '#38bdf8' };

/** Mismo orden que arma el motor (live.js → initRace) */
function startGrid(input) {
  let g = [...input.grid];
  const teamOf = Object.fromEntries((input.drivers ?? []).map((d) => [d.id, d.team_id]));
  const ids = Object.keys(teamOf).map(Number).sort((a, b) => a - b);
  g = g.filter((id) => teamOf[id] != null);
  for (const id of ids) if (!g.includes(id)) g.push(id);
  for (const pen of input.grid_penalties ?? []) {
    for (const id of ids.filter((x) => teamOf[x] === pen.team_id && (pen.driver_id == null || pen.driver_id === x))) {
      const i = g.indexOf(id);
      g.splice(i, 1); g.splice(Math.min(g.length, i + pen.places), 0, id);
    }
  }
  const pits = (input.pit_start ?? []).map((x) => x.driver_id);
  return [...g.filter((id) => !pits.includes(id)), ...g.filter((id) => pits.includes(id))];
}

function TrackMap({ circuit, cars, info, highlight, events, t, rain, wx, flag, prefs, setPref, gridIds = [], myTeam = null, tyreLife = null, totalLaps = 0, lapMs = 90000, pitLossMs = 21000, svgRef, byDriver }) {
  const pathRef = useRef(null);
  const [len, setLen] = useState(0);
  const [showOpts, setShowOpts] = useState(false);
  const [tapped, setTapped] = useState(null);
  const [zoomId, setZoomId] = useState(null);
  const track = useMemo(() => trackFor(circuit), [circuit]);
  const alerts = useMemo(() => carAlerts(events, t), [events, Math.floor((t ?? 0) / 500)]); // eslint-disable-line react-hooks/exhaustive-deps
  const moves = usePosChanges(cars.filter((c) => c.status !== 'dnf' && c.pos != null).sort((a, b) => a.pos - b.pos).map((c) => c.id));
  // Cuándo entró a boxes cada uno (para el cronómetro de la parada)
  const pitSince = useRef(new Map());
  useEffect(() => { if (pathRef.current) setLen(pathRef.current.getTotalLength()); }, [track.d]);
  const vb = track.viewBox.split(/[\s,]+/).map(Number);
  const scale = Math.max(vb[2], vb[3]) / 1000;
  for (const c of cars) { if (c.pit && !pitSince.current.has(c.id)) pitSince.current.set(c.id, t); if (!c.pit) pitSince.current.delete(c.id); }
  const recent = (kinds, ms) => (events ?? []).filter((e) => kinds.includes(e.kind) && e.t <= t && t - e.t < ms);
  const blueIds = new Set(prefs.blue ? recent(['blue'], 6000).map((e) => (e.drivers ?? [])[1]).filter((x) => x != null) : []);
  // Curvatura del trazado (para numerar curvas y colorear por velocidad): 400 puntos
  const geo = useMemo(() => {
    if (!len || !pathRef.current) return null;
    const N = 400, P = Array.from({ length: N }, (_, i) => trackPoint(pathRef.current, len, i / N));
    const ang = (i) => { const a = P[(i + N - 3) % N], b = P[i], c2 = P[(i + 3) % N]; const a1 = Math.atan2(b.y - a.y, b.x - a.x), a2 = Math.atan2(c2.y - b.y, c2.x - b.x); let d = a2 - a1; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };
    const curv = P.map((_, i) => Math.abs(ang(i)));
    const sm = curv.map((_, i) => { let s2 = 0; for (let k = -7; k <= 7; k++) s2 += curv[(i + k + N) % N]; return s2 / 15; });
    // Curvas: picos de curvatura separados (tantos como diga el circuito)
    const want = Math.max(4, Math.min(24, circuit?.turns ?? 14));
    const peaks = [];
    for (let i = 0; i < N; i++) if (sm[i] > 0.05 && sm[i] >= sm[(i + N - 1) % N] && sm[i] >= sm[(i + 1) % N]) peaks.push(i);
    peaks.sort((a, b) => sm[b] - sm[a]);
    const chosen = [];
    for (const i of peaks) { if (chosen.length >= want) break; if (chosen.every((j) => Math.min(Math.abs(i - j), N - Math.abs(i - j)) > 6)) chosen.push(i); }
    chosen.sort((a, b) => a - b);
    const mx = Math.max(...sm);
    return { P, N, sm, mx, turns: chosen };
  }, [len, track.d, circuit?.turns]); // eslint-disable-line react-hooks/exhaustive-deps
  // Box de cada equipo en la calle de boxes (en orden de id, antes y después de la meta)
  const teamIds = useMemo(() => [...new Set(Object.values(info ?? {}).map((d) => d?.team_id).filter((x) => x != null))].sort((a, b) => a - b), [info]);
  const boxAt = (tid) => { const i = teamIds.indexOf(tid), n = Math.max(1, teamIds.length); return ((0.965 + (i + 0.5) * (0.07 / n)) % 1); };
  const lengthM = (Number(circuit?.length_km) || 5) * 1000;
  const preStart = t != null && t <= 0;
  const gridPos = Object.fromEntries(gridIds.map((id, i) => [id, i]));
  const dots = len ? cars.filter((c) => c.status !== 'dnf' || alerts.mech.has(c.id)).filter((c) => !prefs.pitwall || !myTeam || info[c.id]?.team_id === myTeam).map((c) => {
    let prog = c.progress % 1, off = c.pit ? 22 * scale : 0;
    // Antes de la largada: formados en la grilla (8 m entre cada uno, en zigzag)
    if (preStart && gridPos[c.id] != null) { prog = 1 - ((gridPos[c.id] + 1) * 8) / lengthM; off = (gridPos[c.id] % 2 ? -5 : 5) * scale; }
    // En boxes, cerca de su box: queda parado en el box del equipo
    if (prefs.boxes && c.pit) { const bx = boxAt(info[c.id]?.team_id); const dd = Math.abs(((prog - bx + 1.5) % 1) - 0.5); if (dd < 0.012) prog = bx; }
    const p = trackPoint(pathRef.current, len, prog, off);
    return { ...c, x: p.x, y: p.y, prog };
  }) : [];
  // Los resaltados se dibujan arriba
  dots.sort((a, b) => (highlight.has(info[a.id]?.team_id) ? 1 : 0) - (highlight.has(info[b.id]?.team_id) ? 1 : 0) || b.pos - a.pos);
  const start = len ? pathRef.current.getPointAtLength(0) : null;
  // Safety Car: un poco adelante del líder
  const leader = cars.filter((c) => c.status !== 'dnf' && !c.pit).sort((a, b) => (a.pos ?? 99) - (b.pos ?? 99))[0];
  const scPt = prefs.sc && flag === 'SC' && leader && len ? trackPoint(pathRef.current, len, (leader.progress + 0.025) % 1) : null;
  // Tramo amarillo donde hubo un incidente en los últimos 10 s (alrededor del auto involucrado)
  const yellow = prefs.yellow && len ? recent(['crash', 'spin', 'collision', 'error'], 10000).map((e) => cars.find((c) => c.id === (e.drivers ?? [])[0])).filter(Boolean).slice(0, 3) : [];
  const yellowPts = (c) => { const pts = []; for (let k = -6; k <= 6; k++) { const q = trackPoint(pathRef.current, len, (((c.progress + k * 0.004) % 1) + 1) % 1); pts.push(`${q.x},${q.y}`); } return pts.join(' '); };
  // Último cartel de dirección de carrera (6 s)
  const rcMsg = prefs.rc ? recent(['penalty', 'limits', 'sc', 'vsc', 'red', 'green', 'drs', 'investigation'], 6000).at(-1) : null;
  const windDir = wx?.wind_dir ?? null;
  // Zoom: al auto elegido (botón 🔍) o a la meta en la llegada
  const finishNow = prefs.finishZoom && recent(['finish'], 12000).length > 0;
  const zc = finishNow && start ? start : zoomId != null ? dots.find((c) => c.id === zoomId) : null;
  const viewBox = zc ? `${zc.x - vb[2] / 5} ${zc.y - vb[3] / 5} ${vb[2] / 2.5} ${vb[3] / 2.5}` : track.viewBox;
  const rot = Number(prefs.rot) || 0;
  // Auto elegido (tocado, o el líder) para los sectores y la proyección de boxes
  const ref = cars.find((c) => c.id === (tapped ?? zoomId)) ?? leader;
  const refRows = ref ? byDriver?.get(ref.id) ?? [] : [];
  const lastFull = refRows.filter((r) => Array.isArray(r.secs) && r.secs.length === 3).at(-1);
  const bestSec = useMemo(() => { const b = [Infinity, Infinity, Infinity]; for (const rows of (byDriver ?? new Map()).values()) for (const r of rows) if (Array.isArray(r.secs) && r.secs.length === 3 && !r.deleted) r.secs.forEach((v, k) => { if (v > 0 && v < b[k]) b[k] = v; }); return b; }, [byDriver]);
  const pbSec = [0, 1, 2].map((k) => Math.min(...refRows.filter((r) => Array.isArray(r.secs) && r.secs.length === 3 && r !== lastFull).map((r) => r.secs[k]), Infinity));
  const secColor = (k) => !lastFull ? null : lastFull.secs[k] <= bestSec[k] ? 'var(--sec-purple)' : lastFull.secs[k] <= pbSec[k] ? 'var(--sec-green)' : 'var(--sec-yellow)';
  const secPts = (a, b) => { const pts = []; for (let k = 0; k <= 40; k++) { const q = trackPoint(pathRef.current, len, a + ((b - a) * k) / 40); pts.push(`${q.x},${q.y}`); } return pts.join(' '); };
  // Dónde volvería a la pista si para ahora
  const rejoin = prefs.rejoin && ref && !ref.pit && len ? (() => {
    const back = pitLossMs / Math.max(30000, lapMs), p2 = ref.progress - back;
    const pos = cars.filter((c) => c.id !== ref.id && c.status !== 'dnf' && c.progress > p2).length + 1;
    const q = trackPoint(pathRef.current, len, ((p2 % 1) + 1) % 1, 22 * scale);
    return { ...q, pos };
  })() : null;
  // Vida del compuesto (para la barra del stint)
  const lifeOf = (ty) => { const v = Number(tyreLife?.[ty]); const fr = Number.isFinite(v) && v > 0 ? (v > 5 ? v / 100 : v) : { S: 0.3, M: 0.5, H: 0.72, I: 0.6, W: 0.8 }[ty] ?? 0.5; return Math.max(3, fr * (totalLaps || 50)); };
  const fmtS = (ms) => (ms / 1000).toFixed(1).replace('.', ',');
  return (
    <div className={'track-map' + (prefs.cb ? ' cb' : '')}>
      <RainOverlay rain={rain} />
      <button type="button" className="map2d-opt-btn" onClick={() => setShowOpts(!showOpts)} aria-expanded={showOpts} aria-label="Opciones del mapa" title="Opciones del mapa">⚙</button>
      {showOpts && (
        <div className="map2d-opts" role="dialog" aria-label="Opciones del mapa 2D">
          <strong>Qué se ve en el mapa</strong>
          {MAP2D_OPTS.map(([k, label]) => <label key={k} className="switch"><input type="checkbox" checked={!!prefs[k]} onChange={(e) => setPref(k, e.target.checked)} /><span>{label}</span></label>)}
        </div>
      )}
      <div className="map2d-tools">
        <button type="button" onClick={() => setPref('rot', (rot + 90) % 360)} aria-label="Girar el mapa" title="Girar el mapa">⟳</button>
        {zoomId != null && <button type="button" onClick={() => setZoomId(null)} aria-label="Sacar el zoom" title="Sacar el zoom">⤢</button>}
      </div>
      {rcMsg && <div className="map2d-rc" role="status">{(rcMsg.text ?? '').replace(/^\W+\s*/, '')}</div>}
      {prefs.wind && windDir != null && (
        <div className="map2d-wind" title={`Viento ${wx?.wind_kmh ?? 0} km/h`} aria-label={`Viento de ${wx?.wind_kmh ?? 0} km/h`}>
          <span style={{ transform: `rotate(${windDir + 180}deg)` }}>↑</span><small>{wx?.wind_kmh ?? 0} km/h</small>
        </div>
      )}
      <svg ref={svgRef} viewBox={viewBox} role="img" aria-label={`Mapa del circuito ${circuit?.name ?? ''} con la posición de cada auto`} onClick={() => setTapped(null)}
        style={rot ? { transform: `rotate(${rot}deg)`, transformOrigin: '50% 50%' } : undefined} className={zc ? 'zoomed' : undefined}>
        <path d={track.d} className="track-out" style={{ strokeWidth: 26 * scale }} />
        <path ref={pathRef} d={track.d} className="track-in" style={{ strokeWidth: 16 * scale }} />
        {prefs.speed && geo && geo.P.map((q, i) => { const nx = geo.P[(i + 1) % geo.N]; const v = 1 - Math.min(1, geo.sm[i] / Math.max(0.01, geo.mx * 0.55)); return <line key={'sp' + i} x1={q.x} y1={q.y} x2={nx.x} y2={nx.y} stroke={`hsl(${Math.round(v * 120)}, 85%, 50%)`} strokeWidth={9 * scale} strokeLinecap="round" />; })}
        {prefs.sectors && len > 0 && lastFull && [[0, 0.33], [0.33, 0.68], [0.68, 0.999]].map(([a, b], k) => <polyline key={'sec' + k} points={secPts(a, b)} fill="none" stroke={secColor(k)} strokeWidth={3.5 * scale} strokeLinecap="round" opacity=".9" />)}
        {prefs.turns && geo && geo.turns.map((i, n) => { const q = geo.P[i]; const o = trackPoint(pathRef.current, len, i / geo.N, 30 * scale); return <text key={'tn' + n} x={o.x} y={o.y} fontSize={10 * scale} className="turn-num">{n + 1}</text>; })}
        {yellow.map((c) => <polyline key={'y' + c.id} points={yellowPts(c)} className="track-yellow" style={{ strokeWidth: 18 * scale }} />)}
        {len > 0 && <polyline points={pitLanePath(pathRef.current, len, 22 * scale)} className={'pit-lane' + (prefs.pitSpeed ? ' limited' : '')} style={{ strokeWidth: 8 * scale }} />}
        {prefs.boxes && len > 0 && teamIds.map((tid) => { const q = trackPoint(pathRef.current, len, boxAt(tid), 32 * scale); const d0 = Object.values(info).find((x) => x?.team_id === tid); return <rect key={'bx' + tid} x={q.x - 4 * scale} y={q.y - 4 * scale} width={8 * scale} height={8 * scale} rx={1.5 * scale} fill={d0?.color ?? '#666'} opacity=".85"><title>{`Box de ${d0?.team?.name ?? ''}`}</title></rect>; })}
        {rejoin && <g style={{ transform: `translate(${rejoin.x}px, ${rejoin.y}px)` }} className="rejoin"><circle r={12 * scale} strokeWidth={2 * scale} /><text y={-16 * scale} fontSize={8 * scale}>{`Sale P${rejoin.pos}`}</text></g>}
        <DrsZones d={track.d} zones={circuit?.drs_zones} scale={scale} />
        {start && <rect x={start.x - 3 * scale} y={start.y - 14 * scale} width={6 * scale} height={28 * scale} className="track-start" />}
        {scPt && (
          <g style={{ transform: `translate(${scPt.x}px, ${scPt.y}px)` }} className="car sc-car">
            <rect x={-14 * scale} y={-8 * scale} width={28 * scale} height={16 * scale} rx={4 * scale} />
            <text y={4 * scale} fontSize={9 * scale}>SC</text>
          </g>
        )}
        {dots.map((c) => {
          const d = info[c.id];
          const hl = highlight.has(d?.team_id);
          const drs = prefs.drs && c.drs;
          const blue = blueIds.has(c.id);
          const mv = prefs.moves ? moves[c.id] : null;
          const pitS = prefs.pitTimer && c.pit && pitSince.current.has(c.id) ? (t - pitSince.current.get(c.id)) : null;
          const tyre = c.row?.tyre;
          const lastMs = c.last?.lap_ms;
          return (
            <g key={c.id} style={{ transform: `translate(${c.x}px, ${c.y}px)` }} className={'car' + (hl ? ' hl' : '') + (drs ? ' drs' : '') + (blue ? ' blue' : '') + (alerts.pit.has(c.id) || c.pit ? ' pit' : alerts.inc.has(c.id) ? ' inc' : '')}
              onClick={(e) => { e.stopPropagation(); setTapped(tapped === c.id ? null : c.id); }}>
              {prefs.lastLap && <title>{`${d?.name ?? ''}${lastMs ? ` · última vuelta ${fmtLap(lastMs)}` : ''}`}</title>}
              {alerts.mech.has(c.id) && <g className="smoke" aria-hidden="true"><circle r={10 * scale} cy={-14 * scale} /><circle r={13 * scale} cx={6 * scale} cy={-26 * scale} /><circle r={16 * scale} cx={-4 * scale} cy={-40 * scale} /></g>}
              {blue && <circle r={(hl ? 20 : 17) * scale} className="blue-ring" strokeWidth={3 * scale} />}
              <circle r={(hl ? 15 : 12) * scale} fill={d?.color ?? '#888'} stroke={prefs.tyreRing && TYRE_RING[tyre] ? TYRE_RING[tyre] : d?.light ? '#15151e' : '#fff'} strokeWidth={(prefs.tyreRing ? 3.5 : 2) * scale} />
              <text y={4.5 * scale} fontSize={11 * scale} fill={d?.light ? '#15151e' : '#fff'}>{d?.num}</text>
              {c.pit && <text y={-17 * scale} fontSize={9 * scale} className="car-badge">{pitS != null ? `BOX ${fmtS(pitS)}` : 'BOX'}</text>}
              {drs && !c.pit && <text y={-17 * scale} fontSize={9 * scale} className="car-badge drs-badge">DRS</text>}
              {mv && <text x={15 * scale} y={-8 * scale} fontSize={11 * scale} className={'car-move ' + mv}>{mv === 'up' ? '▲' : '▼'}</text>}
              {prefs.gap && c.pos > 1 && c.intMs != null && !c.pit && c.status !== 'fin' && <text x={16 * scale} y={8 * scale} fontSize={8 * scale} className="car-gap">+{fmtS(Math.max(0, c.intMs))}</text>}
              {prefs.lastLap && tapped === c.id && <text y={28 * scale} fontSize={9 * scale} className="car-badge">{lastMs ? fmtLap(lastMs) : (d?.name ?? '')}</text>}
              {tapped === c.id && zoomId !== c.id && <text x={-24 * scale} y={-4 * scale} fontSize={11 * scale} className="zoom-btn" onClick={(e) => { e.stopPropagation(); setZoomId(c.id); }}>🔍</text>}
              {prefs.stint && myTeam && d?.team_id === myTeam && tyre && (() => { const f = Math.min(1, (c.row?.tyre_age ?? 0) / lifeOf(tyre)); return <g className="stint-bar"><rect x={-14 * scale} y={16 * scale} width={28 * scale} height={4 * scale} rx={2 * scale} className="bg" /><rect x={-14 * scale} y={16 * scale} width={28 * scale * (1 - f)} height={4 * scale} rx={2 * scale} fill={TYRE_RING[tyre] ?? '#fff'} /></g>; })()}
            </g>
          );
        })}
      </svg>
      {!track.own && !track.reference && <p className="faint map-note">Trazado provisorio: este circuito todavía no tiene su SVG cargado.</p>}
    </div>
  );
}

// ───────────────── Torre
function Tower({ rows, info, highlight, mode, setMode, fastestId, collapsed, setCollapsed }) {
  const moves = usePosChanges(rows.filter((r) => r.status !== 'dnf').map((r) => r.id));
  return (
    <section className="tower-live" aria-label="Torre de tiempos">
      <div className="tower-head">
        <div className="seg">
          <button className={mode === 'int' ? 'on' : ''} onClick={() => setMode('int')}>Intervalo</button>
          <button className={mode === 'gap' ? 'on' : ''} onClick={() => setMode('gap')}>Al líder</button>
        </div>
        <button className="icon-btn tower-toggle" onClick={() => setCollapsed(!collapsed)} aria-expanded={!collapsed}>{collapsed ? 'Ver toda' : 'Top 5'}</button>
      </div>
      <ol className={'tower-rows' + (collapsed ? ' collapsed' : '')}>
        {rows.map((r, i) => {
          const d = info[r.id];
          const hl = highlight.has(d?.team_id);
          const last = r.last;
          const gap = r.status === 'dnf' ? 'OUT' : i === 0 ? (r.status === 'fin' ? 'GANADOR' : `V${Math.min(r.lap, r.total)}`) :
            (mode === 'int' ? r.lapsDownInt : r.lapsDown) > 0 ? `+${mode === 'int' ? r.lapsDownInt : r.lapsDown} V` : `+${(Math.max(0, mode === 'int' ? r.intMs : r.gapMs) / 1000).toFixed(1)}`;
          const tyre = TYRE[r.row?.tyre ?? 'M'];
          return (
            <li key={r.id} className={(hl ? 'hl ' : '') + (r.status === 'dnf' ? 'out' : '')} style={{ '--team': d?.color }}>
              <span className="p">{r.status === 'dnf' ? '' : i + 1}<PosArrow dir={moves[r.id]} /></span>
              <span className="bar" aria-hidden="true" />
              <span className="n"><Name name={d?.name} />{r.id === fastestId && <span className="fl" title="Vuelta rápida">VR</span>}{r.pen > 0 && <span className="pen">+{r.pen / 1000}s</span>}</span>
              <span className="g">{gap}</span>
              <span className="t" title={`${tyre?.name}, ${r.row?.tyre_age ?? 0} vueltas`}><i style={{ borderColor: tyre?.color }}>{tyre?.short}</i><small>{r.row?.tyre_age ?? 0}</small></span>
              <span className="s" title="Paradas">{r.row?.pits ?? 0}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// ───────────────── Condiciones
function Conditions({ wx, lap, total, flag }) {
  const flagLabel = { verde: 'Bandera verde', SC: 'Safety Car', VSC: 'Virtual Safety Car', roja: 'Bandera roja', fin: 'Bandera a cuadros' }[flag] ?? flag;
  const dir = wx ? ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(wx.wind_dir / 45) % 8] : '';
  return (
    <section className="cond" aria-label="Condiciones">
      <div className={'flag f-' + flag}><span>{flagLabel}</span></div>
      <dl>
        <div><dt>Vuelta</dt><dd>{Math.min(lap, total)}<small>/{total}</small></dd></div>
        <div><dt>Aire</dt><dd>{wx?.air_c ?? '—'}°</dd></div>
        <div><dt>Pista</dt><dd>{wx?.track_c ?? '—'}°</dd></div>
        <div><dt>Viento</dt><dd>{wx?.wind_kmh ?? '—'}<small> km/h {dir}</small></dd></div>
        <div><dt>Humedad</dt><dd>{wx?.humidity ?? '—'}%</dd></div>
        <div><dt>Lluvia</dt><dd>{wx ? (wx.rain > 0 ? <>{rainLevel(wx.rain).icon} {rainLevel(wx.rain).label}<small> · pista {trackWetness(wx.wet).toLowerCase()}</small></> : wx.wet > 0.1 ? <>Paró<small> · pista {trackWetness(wx.wet).toLowerCase()}</small></> : `${wx.rain_prob}%`) : '—'}</dd></div>
      </dl>
    </section>
  );
}

// ───────────────── Gráfico de posiciones
function PositionsChart({ byDriver, info, total, n }) {
  const W = 800, H = Math.max(260, n * 22), px = (lap) => 30 + (lap / total) * (W - 60), py = (pos) => 12 + ((pos - 1) / Math.max(1, n - 1)) * (H - 24);
  return (
    <svg className="pos-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Posición de cada piloto vuelta por vuelta">
      {[...byDriver.entries()].map(([id, rows]) => {
        const pts = rows.filter((r) => r.pos).map((r) => `${px(r.lap)},${py(r.pos)}`);
        if (!pts.length) return null;
        return <polyline key={id} points={pts.join(' ')} fill="none" stroke={info[id]?.color} strokeWidth="2.5" opacity="0.9"><title>{info[id]?.name}</title></polyline>;
      })}
    </svg>
  );
}

// ───────────────── Previa automática
const FORMATION_MS = 60000; // último minuto antes de la largada: vuelta de formación
// [abre desde, mínimo que tiene que faltar para la vuelta de formación (ms), pantalla por la que empieza]: entera dura ~2 min 30
const PREVIA_FROM = [[170000, 145000, 'intro'], [0, 98000, 'titulo'], [0, 80000, 'circuito'], [0, 55000, 'grilla']];
function useAutoPrevia() {
  const [on, setOn] = useState(() => { try { return localStorage.getItem('cmsf1-previa-auto') !== '0'; } catch { return true; } });
  return [on, (v) => { setOn(v); try { localStorage.setItem('cmsf1-previa-auto', v ? '1' : '0'); } catch { /* sin storage */ } }];
}

// ───────────────── Página
function RaceLive() {
  const [params] = useSearchParams();
  const base = useBase();
  const { me, isAdmin } = useAuth();
  const simQ = useQuery(`sim:${params.get('sim') ?? 'auto'}`, () => findSim(params.get('sim')), [params.get('sim')]);
  useLiveRefresh(simQ);
  const sim = simQ.data;
  const feed = useFeed(sim);
  const now = useNow(feed.offset);
  const [mode, setMode] = useState('int');
  const [collapsed, setCollapsed] = useState(true);
  const [tab, setTab] = useState('2d');
  const [follow, toggleFollow] = useFollow();
  const extra = useQuery(sim ? `simextra:${sim.id}` : null, async () => {
    const [circuit, quali, settings, results] = await Promise.all([
      circuitForSim(sim),
      supabase.from('qualifying_results').select('*').eq('sim_id', sim.id).order('pos').then(must),
      supabase.from('settings').select('summary_every_laps').single().then(must),
      supabase.from('race_results').select('*').eq('race_id', sim.race_id).eq('session', sim.session).then(must),
    ]);
    return { circuit, quali, settings, results };
  }, [sim?.id]);
  const st = useStandings(sim?.races?.season_id);
  // Al terminar, los resultados entran a la tabla en menos de un minuto: se vuelven a pedir.
  const postNoResults = sim && now > new Date(sim.ends_at).getTime() && extra.data && !extra.data.results.length;
  useEffect(() => {
    if (!postNoResults) return undefined;
    const t = setTimeout(() => { extra.reload(); st.reload?.(); }, 20000);
    return () => clearTimeout(t);
  }, [postNoResults, extra.data]);

  const b = base.data;
  const startMs = sim ? new Date(sim.starts_at).getTime() : 0;
  const endMs = sim ? new Date(sim.ends_at).getTime() : 0;
  // Las luces se apagan BROADCAST_DELAY_MS después de la hora de largada; recién ahí arranca el reloj de carrera.
  const simT = sim ? Math.max(0, (now - startMs - BROADCAST_DELAY_MS) / Number(sim.live_scale)) : 0;
  const lightsT = now - startMs; // 0..BROADCAST_DELAY_MS: semáforo
  const phase = !sim ? 'none' : sim.status === 'anulada' ? 'anulada' : now < startMs ? 'pre' : now < endMs ? 'live' : 'post';

  const info = useMemo(() => {
    if (!sim || !b) return {};
    const season = b.season[sim.races.season_id];
    return Object.fromEntries(sim.input.drivers.map((d) => {
      const t = teamIn(b.team[d.team_id], season?.number);
      const color = t?.color_primary ?? '#888';
      const words = d.name.replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ0-9 ]/g, '').split(/\s+/);
      const code = (words.length > 1 ? words[words.length - 1] : words[0]).slice(0, 3).toUpperCase();
      return [d.id, { ...d, helmet3d: b.driver[d.id]?.helmet_3d_url, photo: b.driver[d.id]?.photo_url ?? null, team: t, color, light: isLight(color), num: d.number ?? code.slice(0, 2), code }];
    }));
  }, [sim?.id, b]);

  const byDriver = useMemo(() => lapsByDriver(feed.laps), [feed.laps]);
  const [map2d, setMap2d] = useMap2dPrefs();
  const map2dSvg = useRef(null);
  const [gifBusy, setGifBusy] = useState(false);
  // Grilla real de largada: la de la clasificación con las sanciones y los que salen desde la calle de boxes (igual que el motor)
  const gridIds = useMemo(() => (Array.isArray(sim?.input?.grid) && sim.input.grid.length ? startGrid(sim.input) : extra.data?.quali?.length ? extra.data.quali.map((q) => q.driver_id) : sim?.input.drivers.map((d) => d.id) ?? []), [extra.data, sim?.id]);
  const [previaOpen, setPreviaOpen] = useState(false); // false · { auto, from }
  // La previa se abre sola antes de la vuelta de formación (el último minuto). El que entra tarde la agarra por donde va.
  const [autoPrevia, setAutoPrevia] = useAutoPrevia();
  const autoDone = useRef(null);
  const toFormation = startMs - FORMATION_MS - now;
  useEffect(() => {
    if (!sim || phase !== 'pre' || !b || !extra.data || !autoPrevia || autoDone.current === sim.id || toFormation > PREVIA_FROM[0][0]) return;
    autoDone.current = sim.id;
    const from = PREVIA_FROM.find(([, min]) => toFormation >= min)?.[2];
    if (previaOpen || !from) return;
    unlockPreviaAudio();
    setPreviaOpen({ auto: true, from });
  }, [sim?.id, phase, !!b, !!extra.data, autoPrevia, toFormation <= PREVIA_FROM[0][0]]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (previaOpen?.auto && startMs - now < 20000) setPreviaOpen(false); }, [previaOpen, startMs - now < 20000]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = sim?.laps_total ?? 0;

  const highlight = useMemo(() => new Set([...follow, ...(me?.team_id ? [me.team_id] : [])]), [follow, me?.team_id]);

  // Motor en vivo: el mapa usa dónde está cada auto ahora (no sólo vueltas ya terminadas)
  const livePos = useLivePositions(sim, phase === 'live');
  // Torre: en vivo, orden y diferencias por líneas de cronometraje (como en la F1); después, por vueltas completas
  const towerRows = useMemo(() => {
    if (!sim) return [];
    const states = carStates(byDriver, phase === 'post' ? Infinity : simT, gridIds);
    const gridPos = Object.fromEntries(gridIds.map((id, i) => [id, i + 1]));
    const sorted = states.sort((a, c) => {
      if ((a.status === 'dnf') !== (c.status === 'dnf')) return a.status === 'dnf' ? 1 : -1;
      if (a.status === 'fin' && c.status === 'fin') return (c.last?.lap ?? 0) - (a.last?.lap ?? 0) || (a.last.total_ms + a.last.pen_ms) - (c.last.total_ms + c.last.pen_ms);
      return c.progress - a.progress || gridPos[a.id] - gridPos[c.id];
    });
    // Diferencias en vivo: distancia en pista × vuelta típica (se actualiza todo el tiempo)
    const lapT = typicalLap(byDriver);
    const lead = sorted[0];
    const rows = sorted.map((s, i) => {
      const prev = sorted[i - 1];
      const finished = s.status === 'fin' && lead?.status === 'fin';
      const gapMs = finished ? (s.last.total_ms + s.last.pen_ms) - (lead.last.total_ms + lead.last.pen_ms) : (lead.progress - s.progress) * lapT;
      const intMs = !prev ? 0 : finished && prev.status === 'fin' ? (s.last.total_ms + s.last.pen_ms) - (prev.last.total_ms + prev.last.pen_ms) : (prev.progress - s.progress) * lapT;
      const lapsDown = finished ? Math.max(0, (lead.last?.lap ?? 0) - (s.last?.lap ?? 0)) : Math.floor(lead.progress - s.progress);
      // Vueltas respecto del auto de adelante (para el modo intervalo)
      const lapsDownInt = !prev ? 0 : finished && prev.status === 'fin' ? Math.max(0, (prev.last?.lap ?? 0) - (s.last?.lap ?? 0)) : Math.floor(prev.progress - s.progress);
      return { ...s, pos: i + 1, total, pen: s.row?.pen_ms ?? 0, gapMs, intMs, lapsDown, lapsDownInt };
    });
    const timing = phase === 'live' ? liveTower(livePos, byDriver, simT) : null;
    if (!timing || !timing.size) return rows;
    // Orden y diferencias de cronometraje continuo (dónde está cada auto en este instante y cuánto antes pasó el otro por
    // ese mismo punto); si a alguno le falta un dato, se queda con el cálculo de antes
    return [...rows].sort((a, c) => (timing.get(a.id)?.pos ?? 99) - (timing.get(c.id)?.pos ?? 99)).map((r, i) => {
      const x = timing.get(r.id);
      if (!x || x.out) return { ...r, pos: i + 1 };
      return { ...r, pos: i + 1, gapMs: x.gapMs ?? r.gapMs, intMs: x.intMs ?? r.intMs, lapsDown: x.lapsDown, lapsDownInt: x.lapsDownInt };
    });
  }, [byDriver, simT, phase, gridIds, total, livePos]);
  const mapCars = useMemo(() => {
    if (!livePos || !sim) return towerRows;
    const lastSecs = {};
    for (const r of feed.laps.values()) if (r.secs && (!lastSecs[r.driver_id] || r.total_ms > lastSecs[r.driver_id].t)) lastSecs[r.driver_id] = { t: r.total_ms, secs: r.secs };
    const pos = Object.fromEntries(towerRows.map((r) => [r.id, r]));
    const pitOut = {};
    for (const e of feed.events) if (e.kind === 'pit' && e.t <= simT) for (const id of e.drivers ?? []) pitOut[id] = e.t;
    // Bandera roja: todos esperan formados en la calle de boxes (en el orden de carrera)
    const red = redFlagNow(feed.events, simT);
    return livePos.cars.map((c) => {
      if (c.w === 'out') return { ...(pos[c.id] ?? {}), id: c.id, status: 'dnf', progress: c.lap };
      if (red && c.w !== 'fin') return { ...(pos[c.id] ?? {}), id: c.id, status: 'run', progress: c.lap + pitParkFrac(pos[c.id]?.pos), pit: true, red: true };
      const at = livePlace(c, freezeT(livePos, simT), lastSecs[c.id]?.secs, sim.input.circuit.base_lap_ms, pitOut[c.id] ?? null);
      return { ...(pos[c.id] ?? {}), id: c.id, status: c.w === 'fin' ? 'fin' : 'run', progress: c.lap + (at?.progress ?? 0), pit: !!at?.pit,
        drs: !!c.drs && c.s === 0 && simT >= Number(c.t0) && !at?.pit };
    });
  }, [livePos, towerRows, feed.laps, Math.floor(simT / 200)]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mapa 3D: lee los autos en cada cuadro (sin renderizar React)
  const cars3d = useRef([]);
  cars3d.current = mapCars.map((c) => ({ id: c.id, prog: c.progress ?? 0, kind: c.status === 'dnf' ? 'dnf' : c.pit ? 'pit' : 'run', pos: c.pos,
    gapMs: c.gapMs, intMs: c.intMs, down: c.lapsDown ?? 0, downInt: c.lapsDownInt ?? 0, tyre: livePos?.cars?.find((x) => x.id === c.id)?.tyre ?? c.row?.tyre, age: c.row?.tyre_age }));
  const track3d = useMemo(() => (extra.data?.circuit ? trackFor(extra.data.circuit) : null), [extra.data?.circuit]);

  const leaderLap = towerRows[0] ? Math.max(1, Math.ceil(towerRows[0].progress || 1)) : 1;
  const wx = feed.weather.filter((w) => w.lap <= leaderLap).at(-1) ?? null;
  const shown = feed.events.filter((e) => phase === 'post' || e.t <= simT);
  const flag = phase === 'post' ? 'fin' : shown.filter((e) => ['sc', 'vsc', 'red', 'green'].includes(e.kind)).at(-1)?.kind === 'sc' ? 'SC'
    : shown.filter((e) => ['sc', 'vsc', 'red', 'green'].includes(e.kind)).at(-1)?.kind === 'vsc' ? 'VSC'
    : shown.filter((e) => ['sc', 'vsc', 'red', 'green'].includes(e.kind)).at(-1)?.kind === 'red' ? 'roja' : 'verde';
  const fastestId = shown.filter((e) => e.kind === 'fastest').at(-1)?.drivers?.[0] ?? null;

  // Minuto a minuto + resúmenes cada N vueltas
  const every = extra.data?.settings?.summary_every_laps ?? 5;
  const items = useMemo(() => {
    // Cada evento con la vuelta de la carrera (la del líder) en ese momento, no la del auto que lo protagoniza
    const lapAt = raceLapAt(feed.laps);
    const list = feed.events.filter((e) => phase === 'post' || e.t <= simT).map((e) => { const lap = Math.min(total || Infinity, lapAt(e.t)); return { type: 'event', e: { ...e, lap }, lap, key: 'e' + e.seq, seq: e.seq }; });
    const driverMap = Object.fromEntries(Object.values(info).map((d) => [d.id, d]));
    for (let lap = every; lap < total; lap += every) {
      const rows = [...feed.laps.values()].filter((r) => r.lap === lap);
      const complete = rows.length && rows.every((r) => r.status === 'dnf' || r.total_ms <= simT) && rows.length >= towerRows.filter((r) => r.status !== 'dnf' || (r.row?.lap ?? 0) >= lap).length - 1;
      if (complete && phase !== 'pre') {
        const after = list.filter((x) => x.lap <= lap).at(-1)?.seq ?? -1;
        list.push({ type: 'summary', lap, key: 's' + lap, seq: after + 0.5, text: lapSummary(lap, rows, driverMap, total) });
      }
    }
    return list.sort((a, c) => a.seq - c.seq);
  }, [feed.events, feed.laps, info, every, total, simT, phase]);


  const liveStandings = useMemo(() => {
    if (!st.data || !sim || !b) return [];
    const season = b.season[sim.races.season_id];
    const pts = sim.session === 'sprint' ? season?.points_sprint : season?.points_race;
    const add = {};
    towerRows.filter((r) => r.status !== 'dnf').forEach((r, i) => { add[r.id] = (pts?.[i] ?? 0) + (r.id === fastestId && i < (season?.fastest_lap_max_pos ?? 10) && season?.fastest_lap_point && sim.session === 'carrera' ? 1 : 0); });
    const ids = new Set([...st.data.drivers.map((d) => d.driver_id), ...Object.keys(add).map(Number)]);
    const done = phase === 'post' && extra.data?.results?.length; // ya sumado en la tabla oficial
    return [...ids].map((id) => {
      const base0 = Number(st.data.drivers.find((d) => d.driver_id === id)?.points ?? 0);
      return { driver_id: id, before: done ? base0 - (add[id] ?? 0) : base0, points: done ? base0 : base0 + (add[id] ?? 0), add: add[id] ?? 0 };
    }).sort((a, c) => c.points - a.points);
  }, [st.data, towerRows, fastestId, phase, extra.data]);

  const [copied, setCopied] = useState('');
  const title = sim?.races?.name ?? '';
  const lastCopyKey = sim ? `cmsf1-copy-${sim.id}` : '';
  const finalText = phase === 'post' && sim && b && extra.data?.results?.length ? finalSummary({
    race: sim.races, results: [...extra.data.results].sort((x, y) => (x.position ?? 99) - (y.position ?? 99)),
    driver: Object.fromEntries(Object.values(info).map((d) => [d.id, d])), team: b.team,
    fastest: extra.data.results.find((r) => r.fastest_lap), standings: liveStandings, season: b.season[sim.races.season_id],
  }) : null;
  const fullText = () => buildText(title, finalText ? [...items, { type: 'summary', text: finalText }] : items);
  const sinceText = () => {
    let from = -1;
    try { from = Number(localStorage.getItem(lastCopyKey) ?? -1); } catch { /* */ }
    return buildText(title, items.filter((i) => i.seq > from));
  };
  const markCopied = () => { try { localStorage.setItem(lastCopyKey, String(items.at(-1)?.seq ?? -1)); } catch { /* */ } };
  const copy = async (which) => {
    const text = which === 'all' ? fullText() : sinceText();
    try { await navigator.clipboard.writeText(text); setCopied(which); markCopied(); setTimeout(() => setCopied(''), 2000); } catch { setCopied('error'); }
  };

  if (base.error || simQ.error) return <div className="wrap section"><ErrorBox error={base.error || simQ.error} /></div>;
  if (!b || simQ.loading) return <div className="wrap section"><Loading rows={8} /></div>;
  if (!sim) {
    return (
      <div className="wrap section">
        <h1 className="h1">En vivo</h1>
        <div className="empty" style={{ marginTop: 16 }}>
          <strong>No hay ninguna carrera en pista</strong>
          Cuando largue la próxima, acá vas a ver el mapa con todos los autos, la torre de tiempos, el clima, las estrategias y el minuto a minuto para mandar al grupo.
          <p><Link className="btn small" to="/calendario">Ver el calendario</Link></p>
        </div>
      </div>
    );
  }

  const circuit = extra.data?.circuit;
  const teamsInRace = [...new Set(sim.input.drivers.map((d) => d.team_id))].map((id) => info[sim.input.drivers.find((d) => d.team_id === id).id]?.team).filter(Boolean);

  return (
    <div className="live">
      <header className="live-head">
        <div className="wrap">
          <div>
            <p className="kicker">{b.season[sim.races.season_id]?.name} · Ronda {sim.races.round}{sim.session === 'sprint' ? ' · Sprint' : ''}{circuit ? ` · ${circuit.name}` : ''}</p>
            <h1 className="h1">{sim.races.name}</h1>
          </div>
          {phase === 'live' && <span className="live-pill"><span className="live-dot on" aria-hidden="true" />En vivo</span>}
          {phase === 'post' && <span className="tag">Terminada</span>}
          {phase === 'post' && <Link className="btn small" to={`/dashboard/${sim.id}?tab=destacados`}>🎬 Momentos destacados</Link>}
          {phase === 'anulada' && <span className="tag red">Anulada</span>}
          {phase !== 'anulada' && <button type="button" className="btn small" onClick={() => { unlockPreviaAudio(); setPreviaOpen({ from: 'intro' }); }}>🎬 Ver previa</button>}
          {phase !== 'anulada' && <DashLink simId={sim.id} small />}
        </div>
      </header>

      {previaOpen && (
        <Suspense fallback={null}>
          <Previa auto={!!previaOpen.auto} from={previaOpen.from} onClose={() => setPreviaOpen(false)} raceName={sim.races?.name ?? sim.input?.race?.name ?? ''} round={sim.races?.round} session={sim.session}
            circuit={extra.data?.circuit ?? sim.input?.circuit} grid={gridIds} info={info} />
        </Suspense>
      )}

      {phase === 'anulada' && (
        <div className="wrap section"><div className="msg err">Esta simulación se anuló antes de largar. Motivo: {sim.cancel_reason}. La semilla quedó publicada en <Link to={`/verificar?sim=${sim.id}`}>Verificar</Link>.</div></div>
      )}

      {phase === 'pre' && (
        <div className="wrap section">
          <div className="grid side">
            <div>
              <p className="kicker">Largada en</p>
              <Countdown to={sim.starts_at} />
              {startMs - now < FORMATION_MS && <Lights t={-1} />}
              <label className="check" style={{ marginTop: 14, display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="checkbox" checked={autoPrevia} onChange={(e) => setAutoPrevia(e.target.checked)} />
                Abrir la previa sola antes de la vuelta de formación
              </label>
              <p className="muted" style={{ marginTop: 14 }}>La carrera ya está simulada y sellada: este es su hash, publicado antes de largar. Cuando termine se publica la semilla y cualquiera la puede <Link to={`/verificar?sim=${sim.id}`}>verificar</Link>.</p>
              <p className="code hash">{sim.input_hash}</p>
              <h2 className="h2" style={{ marginTop: 28 }}>Clasificación</h2>
              {extra.data?.quali?.length ? <QualiTable quali={extra.data.quali} info={info} /> : <p className="muted">Se publica 5 minutos antes de la largada.</p>}
            </div>
            <aside className="panel pad">
              <h2 className="h3">Pronóstico</h2>
              <dl className="facts" style={{ gridTemplateColumns: '1fr 1fr', marginTop: 10 }}>
                <div><dt>Aire</dt><dd>{sim.input.weather.air_c}°</dd></div>
                <div><dt>Pista</dt><dd>{sim.input.weather.track_c}°</dd></div>
                <div><dt>Lluvia</dt><dd>{sim.input.weather.rain_prob}%</dd></div>
                <div><dt>Viento</dt><dd>{sim.input.weather.wind_kmh} km/h</dd></div>
              </dl>
              <RainRadar simId={sim.id} />
              <p className="faint" style={{ fontSize: '0.85rem' }}>{total} vueltas · aprox. {Math.round((endMs - startMs) / 60000)} minutos de transmisión.</p>
            </aside>
          </div>
        </div>
      )}

      {(phase === 'live' || phase === 'post') && (
        <div className="wrap live-grid">
          <div className="live-main">
            <div className="seg map-tabs" role="tablist">
              <button role="tab" aria-selected={tab === '2d'} className={tab === '2d' ? 'on' : ''} onClick={() => setTab('2d')}>Mapa 2D</button>
              <button role="tab" aria-selected={tab === '3d'} className={tab === '3d' ? 'on' : ''} onClick={() => setTab('3d')}>Mapa 3D</button>
            </div>
            {phase === 'live' && tab === '2d' && lightsT < BROADCAST_DELAY_MS + 2500 && <Lights t={lightsT} />}
            <RainAlert weather={feed.weather} t={simT} />
            <RainRadar simId={sim.id} compact />
            {tab === '2d' ? <TrackMap circuit={circuit} cars={mapCars} info={info} highlight={highlight} events={feed.events} t={phase === 'live' && lightsT < BROADCAST_DELAY_MS ? 0 : simT} rain={wx?.rain ?? 0} wx={wx} flag={flag}
              prefs={map2d} setPref={setMap2d} gridIds={gridIds} myTeam={me?.team_id ?? null} tyreLife={sim.input?.circuit?.tyre_life ?? null} totalLaps={total}
              lapMs={sim.input?.circuit?.base_lap_ms ?? 90000} pitLossMs={sim.input?.circuit?.pit_loss_ms ?? 21000} svgRef={map2dSvg} byDriver={byDriver} /> : (
              <Suspense fallback={<div className="track-map soon3d"><strong>Cargando el mapa 3D…</strong></div>}>
                {track3d && <Map3D track={track3d} circuitSlug={circuit?.slug} baseLapMs={sim.input.circuit.base_lap_ms} timing={livePos ? 'sector' : 'lap'} events={feed.events} simT={phase === 'post' ? null : simT} lengthKm={circuit?.length_km} carsRef={cars3d} info={info} rain={(wx?.rain ?? 0) > 0} totalLaps={total}
                  lightsOutAt={startMs + BROADCAST_DELAY_MS - (feed.offset ?? 0)} session={sim.session} raceName={sim.input?.race?.name ?? ''} tyreLife={sim.input?.circuit?.tyre_life ?? null} />}
              </Suspense>
            )}
            <Conditions wx={wx} lap={leaderLap} total={total} flag={flag} />
            {tab === '2d' && (
              <div className="map2d-extras">
                {map2d.weatherStrip && <WeatherStrip weather={feed.weather} lap={leaderLap} total={total} />}
                <div className="btn-row" style={{ margin: '8px 0' }}>
                  <button type="button" className="btn small ghost" onClick={() => shareMapPng(map2dSvg.current, `${sim.races?.name ?? "CM'S F1"} · vuelta ${Math.min(leaderLap, total)}`)}>📷 Compartir el mapa</button>
                  {phase === 'post' && <button type="button" className="btn small ghost" disabled={gifBusy} onClick={async () => { setGifBusy(true); try { await lastLapGif({ track: trackFor(circuit), byDriver, info, title: sim.races?.name }); } finally { setGifBusy(false); } }}>{gifBusy ? 'Armando el GIF…' : '🎞️ GIF de la última vuelta'}</button>}
                </div>
                {map2d.bestSectors && <BestSectors track={trackFor(circuit)} byDriver={byDriver} info={info} />}
                {map2d.gapGraph && <GapGraph byDriver={byDriver} info={info} order={towerRows.map((r) => r.id)} highlight={highlight} />}
                {map2d.compare && <CompareCars rows={towerRows.filter((r) => r.status !== 'dnf')} byDriver={byDriver} info={info} />}
              </div>
            )}
          </div>
          <Tower rows={towerRows} info={info} highlight={highlight} mode={mode} setMode={setMode} fastestId={fastestId} collapsed={collapsed} setCollapsed={setCollapsed} />
          <BossPanel sim={sim} info={info} />
          <PilotRadio sim={sim} />

          <section className="live-feed" aria-labelledby="mam">
            <div className="section-head" style={{ marginBottom: 8 }}>
              <h2 id="mam" className="h2">Minuto a minuto</h2>
            </div>
            <div className="btn-row wa-tools">
              <button className="btn small" onClick={() => copy('since')}>{copied === 'since' ? 'Copiado' : 'Copiar lo nuevo'}</button>
              <button className="btn small ghost" onClick={() => copy('all')}>{copied === 'all' ? 'Copiado' : 'Copiar todo'}</button>
              <a className="btn small ghost" href={waLink(sinceText())} target="_blank" rel="noreferrer" onClick={markCopied}>Compartir en WhatsApp</a>
              {copied === 'error' && <span className="msg err">No se pudo copiar. Probá con Compartir.</span>}
            </div>
            <ol className="feed">
              {finalText && <li className="sum"><pre>{finalText}</pre></li>}
              {[...items].reverse().map((it) => it.type === 'summary' ? (
                <li key={it.key} className="sum"><pre>{it.text}</pre></li>
              ) : (
                <li key={it.key} className={(it.e.radio ? 'radio ' : '') + 'k-' + it.e.kind + (it.e.drivers?.some((id) => highlight.has(info[id]?.team_id)) ? ' hl' : '')}>
                  <span className="lap">V{it.e.lap}</span>
                  {it.e.radio ? <span><b>📻 {it.e.radio}:</b> <q>{it.e.text}</q></span> : <span>{it.e.text}</span>}
                  {REPLAYABLE.has(it.e.kind) && <Link className="feed-replay" to={`/dashboard/${sim.id}?t=${it.e.t}${it.e.drivers?.[0] != null ? `&d=${it.e.drivers[0]}` : ''}`} aria-label={`Ver la repetición: ${it.e.text}`} title="Ver la repetición">▶</Link>}
                </li>
              ))}
            </ol>
          </section>

          <aside className="live-side">
            <section className="panel pad">
              <h2 className="h3">Seguir equipos</h2>
              <p className="faint" style={{ margin: '4px 0 10px', fontSize: '0.85rem' }}>Se resaltan en el mapa, la torre y el minuto a minuto. {me?.team_id ? 'Tu equipo ya está resaltado.' : ''}</p>
              <div className="follow">
                {teamsInRace.map((t) => (
                  <button key={t.id} className={follow.includes(t.id) ? 'on' : ''} style={{ '--team': t.color_primary }} onClick={() => toggleFollow(t.id)} aria-pressed={follow.includes(t.id)}>{t.name}</button>
                ))}
              </div>
            </section>
            <section className="panel pad">
              <h2 className="h3">{phase === 'post' ? 'Campeonato' : 'Campeonato si terminara así'}</h2>
              <ol className="mini-table">
                {liveStandings.slice(0, 10).map((s, i) => (
                  <li key={s.driver_id}><span>{i + 1}</span><span><Name name={info[s.driver_id]?.name ?? b.driver[s.driver_id]?.name} /></span><span className="faint">{s.add ? `+${s.add}` : ''}</span><b>{s.points}</b></li>
                ))}
              </ol>
            </section>
            {sim.session === 'carrera' && <DriverOfDay race={{ id: sim.race_id, season_id: sim.races.season_id, status: sim.status === 'programada' ? 'programada' : 'en_vivo' }} />}
          </aside>

          <section className="live-strats">
            <h2 className="h2">Estrategias</h2>
            <Stints byDriver={byDriver} order={towerRows.map((r) => r.id)} info={info} total={total} />
          </section>

          {phase === 'post' && (
            <section className="live-strats">
              <h2 className="h2">Posiciones vuelta a vuelta</h2>
              <PositionsChart byDriver={byDriver} info={info} total={total} n={gridIds.length} />
              <p className="muted">¿Querés comprobar que la carrera no se tocó? <Link to={`/verificar?sim=${sim.id}`}>Verificala acá</Link>.</p>
            </section>
          )}
        </div>
      )}
      {sim && <div className="wrap"><SessionChat raceId={sim.race_id} session={sim.session} /></div>}
      {isAdmin && <div className="wrap" style={{ marginTop: 24 }}><Link to="/admin/simulacion" className="faint">Panel de simulación</Link></div>}
    </div>
  );
}

function QualiTable({ quali, info }) {
  return (
    <div className="table-scroll">
      <table className="tower">
        <thead><tr><th scope="col"><span className="sr-only">Posición</span></th><th scope="col">Piloto</th><th className="num">Q1</th><th className="num hide-sm">Q2</th><th className="num">Q3</th></tr></thead>
        <tbody>
          {quali.map((q) => (
            <tr key={q.driver_id}>
              <td style={{ width: 46 }}><span className={'pos' + (q.pos === 1 ? ' p1' : '')}>{q.pos}</span></td>
              <td><div className="who"><span className="stripe" style={{ '--team': info[q.driver_id]?.color }} /><span><Name name={info[q.driver_id]?.name} /></span></div></td>
              <td className="num">{fmtMs(q.q1_ms)}</td><td className="num hide-sm">{q.q2_ms ? fmtMs(q.q2_ms) : ''}</td><td className="num">{q.q3_ms ? fmtMs(q.q3_ms) : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Elige la pantalla según la sesión: carrera/sprint con mapa, o tabla de tiempos para prácticas y clasificación. */
export default function Live() {
  const [params] = useSearchParams();
  const simQ = useQuery(`sim:${params.get('sim') ?? 'auto'}`, () => findSim(params.get('sim')), [params.get('sim')]);
  useLiveRefresh(simQ);
  // Esperando con la página abierta: cuando se arma (o se reanuda) la próxima sesión, aparece sola sin recargar
  const waiting = !params.get('sim') && !simQ.loading && !simQ.error && !['programada', 'en_vivo'].includes(simQ.data?.status);
  useEffect(() => {
    if (!waiting) return undefined;
    return poll(async () => {
      const { data } = await supabase.from('race_sims').select('id, races!inner(show_live, seasons!inner(hidden))').in('status', ['programada', 'en_vivo']).order('starts_at').limit(10);
      if (data?.some((x) => !x.races.seasons.hidden || x.races.show_live)) simQ.refresh();
    }, 20000);
  }, [waiting]); // eslint-disable-line react-hooks/exhaustive-deps
  if (simQ.data && !isRaceSession(simQ.data.session)) return <SessionLive sim={simQ.data} />;
  return <RaceLive key={simQ.data?.id ?? 'nada'} />;
}
