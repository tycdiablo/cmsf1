import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { lazyPage } from '../lib/lazyPage';
import { BROADCAST_DELAY_MS, lapsByDriver, useLivePositions, livePlace, sessionTower, liveSplits } from '../lib/sim';
import { redPeriods, withReds, segments } from '../lib/sessionClock';
import RainOverlay from './RainOverlay';
import { trackFor, trackPoint, lapFrac } from '../lib/track';
import { buildSchedule, locate } from '../lib/stints';
import { smoothTrail } from '../lib/glide';
import { isLight } from '../lib/format';
import { useFlag } from '../lib/features';
import { useMapView } from '../lib/mapview';
import DrsZones from './DrsZones';
import MapControls from './MapControls';

const Map3D = lazyPage(() => import('./Map3D'));

/** Reloj de transmisión para mover los autos con fluidez (sólo mientras la sesión está en vivo). */
function useFrameClock(offset, active, fps = 30) {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    if (!active) return undefined;
    let raf, last = 0;
    const loop = (t) => {
      if (t - last > 1000 / fps) { last = t; setNow(Date.now() + offset); }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [offset, active, fps]);
  return now;
}

const STATE_LABEL = { out: 'vuelta de salida', fly: 'vuelta lanzada', in: 'vuelta de regreso', crash: 'accidentado', stopped: 'parado en pista' };

/**
 * Mapa 2D en vivo de un test: mismo mapa y mismos colores que el de la carrera.
 * Los autos salen y vuelven a boxes en tandas (vuelta de salida → vueltas lanzadas → vuelta de regreso).
 */
export default function SessionMap({ sim, circuit, info, laps, offset, live, highlight, events, weather }) {
  const pathRef = useRef(null);
  const [len, setLen] = useState(0);
  const track = useMemo(() => trackFor(circuit), [circuit]);
  useEffect(() => { if (pathRef.current) setLen(pathRef.current.getTotalLength()); }, [track.d]);
  const vb = track.viewBox.split(/[\s,]+/).map(Number);
  const scale = Math.max(vb[2], vb[3]) / 1000;

  const baseMs = sim.input.circuit.base_lap_ms;
  const startMs = new Date(sim.starts_at).getTime();
  const [mode, setMode] = useState('2d');
  const now = useFrameClock(offset, live, mode === '3d' ? 5 : 30); // el 3D suaviza solo el movimiento
  const t = live ? now - startMs - BROADCAST_DELAY_MS : -1;

  const schedule = useMemo(() => {
    const by = lapsByDriver(laps);
    return Object.fromEntries(sim.input.drivers.map((d) => [d.id, buildSchedule(by.get(d.id) ?? [], baseMs, d.id)]));
  }, [laps, sim.id, baseMs]);

  // ¿El servidor adelanta las vueltas de los tests (migración 21)? Si no, no hay forma honesta de saber dónde está un auto.
  const ahead = useRef(false);
  if (live && !ahead.current) {
    const sessionNow = now - startMs;
    for (const r of laps.values()) if (r.total_ms > sessionNow + 5000) { ahead.current = true; break; }
  }
  const missing = live && !ahead.current && t > 5 * 60000;

  // Motor en vivo: la posición sale del estado actual de la sesión (no de vueltas ya terminadas)
  const positions = useLivePositions(sim, live);
  const lastSecs = useMemo(() => {
    const m = {};
    for (const r of laps.values()) if (r.secs && (!m[r.driver_id] || r.total_ms > m[r.driver_id].t)) m[r.driver_id] = { t: r.total_ms, secs: r.secs };
    return m;
  }, [laps]);
  // Clasificación: referencia de la tanda (mejor vuelta, mejores sectores y los de cada piloto) para la tarjeta de sectores
  const isQ = sim.session === 'clasificacion';
  const qref = useMemo(() => {
    if (!isQ) return null;
    let seg = 'Q1';
    for (const r of laps.values()) if (r.total_ms <= t && typeof r.segment === 'string' && /^Q[123]$/.test(r.segment) && r.segment > seg) seg = r.segment;
    const ok = [...laps.values()].filter((r) => r.total_ms <= t && r.lap_ms && !r.deleted && Array.isArray(r.secs) && r.secs.length === 3 && (!r.segment || r.segment === seg));
    const bench = ok.reduce((a, r) => (!a || r.lap_ms < a.lap_ms ? r : a), null);
    const bestSec = [0, 1, 2].map((k) => Math.min(...ok.map((r) => r.secs[k])));
    const pb = new Map();
    for (const r of ok) { const p = pb.get(r.driver_id) ?? [Infinity, Infinity, Infinity]; pb.set(r.driver_id, p.map((v, k) => Math.min(v, r.secs[k]))); }
    return { seg, bench, bestSec, pb };
  }, [laps, isQ, Math.floor(t / 1000)]); // eslint-disable-line react-hooks/exhaustive-deps
  const qsOf = (id, sp) => {
    if (!sp || !qref) return undefined;
    const pb = qref.pb.get(id) ?? [Infinity, Infinity, Infinity];
    const colors = [0, 1, 2].map((k) => (k >= sp.done.length ? 'none' : sp.done[k] <= qref.bestSec[k] ? 'purple' : sp.done[k] <= pb[k] ? 'green' : 'yellow'));
    let deltaMs = null;
    if (sp.closedAt != null && t - sp.closedAt < 2500 && qref.bench) {
      deltaMs = sp.done.reduce((a, x) => a + x, 0) - qref.bench.secs.slice(0, sp.done.length).reduce((a, x) => a + x, 0);
    }
    return { lapMs: sp.lapMs, active: sp.active + 1, prog: sp.prog, colors, deltaMs, deltaColor: deltaMs == null ? null : colors[sp.done.length - 1] };
  };
  const qs = {};
  const cars = [];
  const garage = [];
  for (const d of sim.input.drivers) {
    let at = null;
    if (positions && len && t >= 0) {
      const car = positions.cars.find((x) => x.id === d.id);
      at = car ? livePlace(car, t, lastSecs[d.id]?.secs, baseMs) : null;
      if (isQ && car) qs[d.id] = qsOf(d.id, liveSplits(car, t, lastSecs[d.id]?.secs, baseMs));
    } else at = len && t >= 0 && !missing ? locate(schedule[d.id], t) : null;
    const tr = positions && positions.cars.find((x) => x.id === d.id)?.tr;
    if (at) cars.push({ id: d.id, ...at, ...(tr?.length ? { at: (x) => smoothTrail(tr, x) } : !positions ? { at: (x) => locate(schedule[d.id], x)?.progress ?? null } : {}) }); else garage.push(d.id);
  }
  const dots = len ? cars.map((c) => {
    const p = trackPoint(pathRef.current, len, positions ? lapFrac(c.progress, sim.input.circuit.sectors) : c.progress);
    return { ...c, x: p.x, y: p.y };
  }) : [];
  // Los resaltados y los que van lanzados se dibujan arriba
  const rank = (c) => (highlight.has(info[c.id]?.team_id) ? 2 : 0) + (c.kind === 'fly' ? 1 : 0);
  dots.sort((a, b) => rank(a) - rank(b));
  const start = len ? pathRef.current.getPointAtLength(0) : null;
  const num = (id) => {
    const d = info[id];
    if (d?.number != null) return d.number;
    const words = (d?.name ?? '').replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ0-9 ]/g, '').split(/\s+/).filter(Boolean);
    return (words.length > 1 ? words[words.length - 1] : words[0] ?? '').slice(0, 2).toUpperCase();
  };

  // Mapa 3D: lee los autos de esta referencia en cada cuadro
  const cars3d = useRef([]);
  // Torre y tarjeta de sectores del 3D: orden por mejor vuelta (como la tabla), diferencia con el 1° y con el de adelante
  const tower = useMemo(() => {
    const tyre = new Map(), all = [...laps.values()].filter((r) => r.total_ms <= t);
    for (const r of all) if (r.tyre) tyre.set(r.driver_id, r.tyre);
    const ev = events ?? [];
    const pos = sessionTower(all, sim.input.drivers.map((d) => d.id), t, withReds(segments(sim), redPeriods(ev, t)), ev);
    return new Map([...pos].map(([id, x]) => [id, { pos: x.pos, gapMs: x.gapMs, intMs: x.intMs, tyre: tyre.get(id) }]));
  }, [laps, sim.id, Math.floor(t / 1000)]); // eslint-disable-line react-hooks/exhaustive-deps
  // En el 3D va por la calle de boxes sólo al final de la vuelta de entrada y al principio de la de salida (antes iba
  // toda la vuelta de entrada corrido 16 m de la pista, metido entre paredes y edificios: parecía que desaparecía)
  cars3d.current = [...cars.map((c) => ({ id: c.id, at: c.at, prog: c.progress, kind: (c.kind === 'in' && c.progress > 0.9) || (c.kind === 'out' && c.progress < 0.07) ? 'pit' : 'run', ...tower.get(c.id), ...(qs[c.id] ? { qs: qs[c.id] } : {}) })), ...garage.map((id) => ({ id, prog: 0, kind: 'garage', ...tower.get(id) }))];

  const zoomOn = useFlag('map_zoom');
  const view = useMapView(track.viewBox, dots, zoomOn);
  const dz = view.dz;

  return (
    <section aria-label="Mapa de la pista">
      <div className="seg map-tabs" role="tablist">
        <button role="tab" aria-selected={mode === '2d'} className={mode === '2d' ? 'on' : ''} onClick={() => setMode('2d')}>Mapa 2D</button>
        <button role="tab" aria-selected={mode === '3d'} className={mode === '3d' ? 'on' : ''} onClick={() => setMode('3d')}>Mapa 3D</button>
      </div>
      {mode === '3d' && (
        <Suspense fallback={<div className="track-map soon3d"><strong>Cargando el mapa 3D…</strong></div>}>
          <Map3D clock={live ? () => ({ t: Date.now() + offset - startMs - BROADCAST_DELAY_MS, rate: 1 }) : undefined} track={track} circuitSlug={circuit?.slug} baseLapMs={baseMs} split={sim.input.circuit.sectors} timing={positions ? 'sector' : 'lap'} events={events} simT={live ? t : null} lengthKm={circuit?.length_km} carsRef={cars3d} info={info} rain={live && ((weather ?? []).filter((w) => (w.t ?? 0) <= t).at(-1)?.rain ?? 0) > 0}
            session={sim.session} tyreLife={circuit?.tyre_life ?? sim.input?.circuit?.tyre_life ?? null} totalLaps={sim.input?.circuit?.laps ?? null} raceName={sim.input?.race?.name ?? ''} quali={qref ? { seg: qref.seg, benchMs: qref.bench?.lap_ms ?? null, benchId: qref.bench?.driver_id ?? null } : null} />
          {!live && <p className="faint" style={{ margin: '6px 0 0' }}>Los autos aparecen en pista mientras la sesión está en vivo. Para ver una sesión pasada, abrí su Dashboard (repetición).</p>}
        </Suspense>
      )}
      <div className="track-map" style={mode === '3d' ? { display: 'none' } : undefined}>
        <RainOverlay rain={live ? (weather ?? []).filter((w) => (w.t ?? 0) <= t).at(-1)?.rain ?? 0 : 0} />
        <svg ref={view.svgRef} {...view.handlers} viewBox={view.viewBox} role="img" aria-label={`Mapa del circuito ${circuit?.name ?? ''} con la posición de cada auto`}>
          <path d={track.d} className="track-out" style={{ strokeWidth: 26 * scale }} />
          <path ref={pathRef} d={track.d} className="track-in" style={{ strokeWidth: 16 * scale }} />
          <DrsZones d={track.d} zones={circuit?.drs_zones} scale={scale} />
          {start && <rect x={start.x - 3 * scale} y={start.y - 14 * scale} width={6 * scale} height={28 * scale} className="track-start" />}
          {dots.map((c) => {
            const d = info[c.id];
            const hl = highlight.has(d?.team_id);
            const light = isLight(d?.color);
            const slow = c.kind === 'out' || c.kind === 'in';
            return (
              <g key={c.id} style={{ transform: `translate(${c.x}px, ${c.y}px)` }} className={(hl ? 'car hl' : 'car') + (slow ? ' slow' : '') + (c.kind === 'crash' || c.kind === 'stopped' ? ' crashed inc' : c.kind === 'in' ? ' pit' : '')}>
                {c.kind === 'stopped' && <g className="smoke" aria-hidden="true"><circle r={10 * scale / dz} cy={-14 * scale / dz} /><circle r={13 * scale / dz} cx={6 * scale / dz} cy={-26 * scale / dz} /><circle r={16 * scale / dz} cx={-4 * scale / dz} cy={-40 * scale / dz} /></g>}
                <title>{`${d?.name ?? ''} · ${STATE_LABEL[c.kind]}`}</title>
                <circle r={(hl ? 15 : 12) * scale / dz} fill={d?.color ?? '#888'} stroke={light ? '#15151e' : '#fff'} strokeWidth={2 * scale / dz} />
                <text y={4.5 * scale / dz} fontSize={11 * scale / dz} fill={light ? '#15151e' : '#fff'}>{num(c.id)}</text>
              </g>
            );
          })}
        </svg>
        {missing && !positions && <p className="faint map-note">Los autos todavía no se pueden mostrar en vivo: falta aplicar la migración 21 en la base de datos.</p>}
        {track.reference && <p className="faint map-note">Trazado de referencia: este circuito todavía no tiene su SVG propio cargado.</p>}
        {!track.own && !track.reference && <p className="faint map-note">Trazado provisorio: este circuito todavía no tiene su SVG cargado.</p>}
      </div>
      {mode === '2d' && <MapControls view={view} drivers={sim.input.drivers} info={info} />}
      <div className="map-pits">
        <span className="map-pits-label">{live ? `En pista ${cars.length} · En boxes ${garage.length}` : 'En boxes'}</span>
        <span className="map-pits-list">
          {garage.map((id) => (
            <i key={id} title={info[id]?.name} style={{ background: info[id]?.color ?? '#888', color: isLight(info[id]?.color) ? '#15151e' : '#fff' }}>{num(id)}</i>
          ))}
        </span>
      </div>
    </section>
  );
}
