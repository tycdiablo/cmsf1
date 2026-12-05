import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { findSim, useFeed, lapsByDriver, carStates, TYRE, fmtMs, BROADCAST_DELAY_MS } from '../lib/sim';
import { trackFor } from '../lib/track';
import { buildSchedule, locate } from '../lib/stints';
import { MICRO, trackProfile, sessionSectors, sectorClass, telemetryAt } from '../lib/telemetry';
import { useFlags } from '../lib/features';
import { useMapView } from '../lib/mapview';
import { isLight } from '../lib/format';
import { Loading, ErrorBox, Name } from '../components/ui';
import MapControls from '../components/MapControls';
import DriverTelemetry from '../components/DriverTelemetry';
import SectorPanel from '../components/SectorPanel';
import { SESSION_LABEL, isRaceSession } from './SessionLive';

const PovCam = lazy(() => import('../components/PovCam'));

const CATS = {
  radios: ['radio'],
  incidents: ['crash', 'collision', 'spin', 'error', 'red', 'sc', 'vsc', 'dnf', 'penalty'],
  pits: ['pit'],
  limits: ['limits'],
};
const OPTS = [['names', 'Nombres en pista'], ['micro', 'Microsectores'], ['radios', 'Radios'], ['incidents', 'Incidentes'], ['pits', 'Entradas a boxes'], ['limits', 'Límites de pista']];
const mmss = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600); return `${h ? h + ':' : ''}${String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, '0')}:${String(s % 60).padStart(2, '0')}`; };
const code = (name) => { const w = (name ?? '').trim().split(/\s+/); return (w[w.length - 1] ?? '').slice(0, 3).toUpperCase(); };

export default function Dashboard() {
  const { simId } = useParams();
  const flags = useFlags();
  const sim = useQuery(`dashsim:${simId ?? 'auto'}`, () => findSim(simId), [simId]);
  if (flags.loading || sim.loading) return <div className="wrap section"><Loading rows={8} /></div>;
  if (!flags.data?.race_dashboard?.enabled) {
    return <div className="wrap section"><h1 className="display h2">Dashboard no disponible</h1><p className="muted">Esta función está desactivada por los admins.</p><Link className="btn" to="/vivo">Ir a la transmisión</Link></div>;
  }
  if (sim.error) return <div className="wrap section"><ErrorBox error={sim.error} /></div>;
  if (!sim.data) return <div className="wrap section"><h1 className="display h2">Dashboard</h1><p className="muted">No hay ninguna sesión para mostrar todavía.</p></div>;
  return <DashboardInner key={sim.data.id} sim={sim.data} flags={flags.data} />;
}

function DashboardInner({ sim, flags }) {
  const base = useBase();
  const feed = useFeed(sim);
  const extra = useQuery(`dashextra:${sim.id}`, async () => ({
    circuit: await supabase.from('circuits').select('*').eq('id', sim.races.circuit_id).single().then(must),
  }), [sim.id]);
  const isRace = isRaceSession(sim.session);
  const startMs = new Date(sim.starts_at).getTime(), endMs = new Date(sim.ends_at).getTime();
  const instant = endMs - startMs < 30000;

  // ── Opciones elegidas por el usuario (se recuerdan)
  const [opts, setOpts] = useState(() => { try { return { names: true, micro: true, radios: true, incidents: true, pits: true, limits: true, ...JSON.parse(localStorage.getItem('cmsf1-dash') ?? '{}') }; } catch { return { names: true, micro: true, radios: true, incidents: true, pits: true, limits: true }; } });
  const toggle = (k) => setOpts((o) => { const n = { ...o, [k]: !o[k] }; try { localStorage.setItem('cmsf1-dash', JSON.stringify(n)); } catch { /* sin storage */ } return n; });
  const [picked, setPicked] = useState(null);
  const [tab, setTab] = useState('tele');

  // ── Reloj: en vivo o repetición
  const finished = sim.status === 'terminada' || Date.now() > endMs + BROADCAST_DELAY_MS || instant;
  const [replay, setReplay] = useState(finished);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(finished ? 16 : 4);
  const [t, setT] = useState(replay ? 0 : -1);
  const rt = useRef(0);
  const live = useRef({ offset: 0, maxT: 0, speed, playing, replay });
  const maxT = useMemo(() => { let m = 0; for (const r of feed.laps.values()) if (r.total_ms > m) m = r.total_ms; return m; }, [feed.laps]);
  live.current = { offset: feed.offset, maxT, speed, playing, replay };
  useEffect(() => {
    let raf, last = performance.now(), lastSet = 0;
    const loop = (ts) => {
      const L = live.current, dt = ts - last; last = ts;
      if (ts - lastSet > 50) {
        lastSet = ts;
        if (L.replay) {
          const liveT = finished ? L.maxT : Date.now() + L.offset - startMs - BROADCAST_DELAY_MS;
          if (L.playing) rt.current = Math.min(Math.min(liveT, finished ? L.maxT : liveT), rt.current + dt * 1 * L.speed);
          setT(rt.current);
        } else setT(Date.now() + L.offset - startMs - BROADCAST_DELAY_MS);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [finished, startMs]);

  const b = base.data;
  const circuit = extra.data?.circuit;
  const track = useMemo(() => trackFor(circuit), [circuit]);
  const prof = useMemo(() => (circuit !== undefined ? trackProfile(track) : null), [track, circuit]);
  const info = useMemo(() => {
    if (!b) return {};
    const season = b.season[sim.races.season_id];
    return Object.fromEntries(sim.input.drivers.map((d) => {
      const team = teamIn(b.team[d.team_id], season?.number);
      return [d.id, { ...d, team, color: team?.color_primary ?? '#888', slug: team?.slug }];
    }));
  }, [b, sim.id]);

  // ── Dónde está cada auto
  const byDriver = useMemo(() => lapsByDriver(feed.laps), [feed.laps]);
  const baseMs = sim.input.circuit.base_lap_ms;
  const ids = sim.input.drivers.map((d) => d.id);
  const cars = useMemo(() => {
    if (t < 0) return [];
    if (isRace) return carStates(byDriver, t, ids).map((c) => ({ id: c.id, frac: ((c.progress % 1) + 1) % 1, laps: c.progress, kind: c.status === 'dnf' ? 'dnf' : c.status === 'fin' ? 'fin' : 'run', lap: c.lap }));
    return ids.map((id) => {
      const at = locate(buildSchedule(byDriver.get(id) ?? [], baseMs, id), t);
      return at ? { id, frac: ((at.progress % 1) + 1) % 1, laps: at.progress, kind: at.kind } : null;
    }).filter(Boolean);
  }, [byDriver, t, isRace]);

  const pathRef = useRef(null);
  const [len, setLen] = useState(0);
  useEffect(() => { if (pathRef.current) setLen(pathRef.current.getTotalLength()); }, [track.d]);
  const vb = track.viewBox.split(/[\s,]+/).map(Number);
  const scale = Math.max(vb[2], vb[3]) / 1000;
  const dots = len ? cars.filter((c) => c.kind !== 'dnf').map((c) => {
    const p = pathRef.current.getPointAtLength(c.frac * len);
    return { ...c, x: p.x, y: p.y };
  }) : [];
  const view = useMapView(track.viewBox, dots, !!flags.map_zoom?.enabled);
  const dz = view.dz;

  // ── Microsectores del piloto elegido (o del líder)
  const sec = useMemo(() => (prof ? sessionSectors(feed.laps, prof) : null), [feed.laps, prof]);
  const order = useMemo(() => {
    if (isRace) return [...cars].sort((a, c) => c.laps - a.laps || a.id - c.id).map((c) => c.id);
    const best = new Map();
    for (const r of feed.laps.values()) if (r.total_ms <= t && r.lap_ms && !r.deleted && (!best.has(r.driver_id) || r.lap_ms < best.get(r.driver_id).lap_ms)) best.set(r.driver_id, r);
    return ids.slice().sort((a, c) => (best.get(a)?.lap_ms ?? 9e9) - (best.get(c)?.lap_ms ?? 9e9) || a - c);
  }, [cars, feed.laps, isRace, t < 0 ? -1 : Math.floor(t / 2000)]);
  const focus = picked ?? (isRace ? order[0] : null);
  const microColors = useMemo(() => {
    if (!sec || focus == null || t < 0) return null;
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
  }, [sec, focus, byDriver, t < 0 ? -1 : Math.floor(t / 400)]);

  // ── Eventos
  const shown = feed.events.filter((e) => t >= 0 && e.t <= t);
  const catOf = (k) => Object.keys(CATS).find((c) => CATS[c].includes(k)) ?? 'general';
  const feedList = [...shown].filter((e) => { const c = catOf(e.kind); return c === 'general' || opts[c]; }).reverse().slice(0, 80);
  const recent = (cat, ms) => new Set(shown.filter((e) => CATS[cat].includes(e.kind) && e.t > t - ms).flatMap((e) => e.drivers ?? []));
  const pitting = opts.pits ? recent('pits', 25000) : new Set();
  const warned = opts.incidents ? new Set([...recent('incidents', 30000)]) : new Set();
  const limited = opts.limits ? recent('limits', 15000) : new Set();

  // ── Para la cámara delantera (se lee cada cuadro, sin renderizar React)
  const carsRef = useRef([]);
  carsRef.current = cars.map((c) => ({ id: c.id, frac: c.frac, kind: c.kind }));

  if (base.error) return <div className="wrap section"><ErrorBox error={base.error} /></div>;
  if (!b || !prof) return <div className="wrap section"><Loading rows={8} /></div>;

  const label = SESSION_LABEL[sim.session] ?? sim.session;
  const sel = picked != null ? info[picked] : null;
  const selCar = cars.find((c) => c.id === picked);
  const showTele = flags.dashboard_telemetry?.enabled, showPov = flags.dashboard_pov?.enabled, showSec = flags.sector_times?.enabled && !isRace;
  const lastTyre = (id) => { const rows = byDriver.get(id) ?? []; for (let i = rows.length - 1; i >= 0; i--) if (rows[i].total_ms - (rows[i].lap_ms ?? 0) <= t) return rows[i].tyre; return null; };
  const bestOf = (id) => (byDriver.get(id) ?? []).filter((r) => r.total_ms <= t && r.lap_ms && !r.deleted).reduce((m, r) => Math.min(m, r.lap_ms), Infinity);
  const maxSlider = finished ? maxT : Math.max(0, Date.now() + feed.offset - startMs - BROADCAST_DELAY_MS);

  return (
    <div className="live dash">
      <header className="live-head">
        <div className="wrap">
          <div>
            <p className="kicker">Dashboard · {b.season[sim.races.season_id]?.name}{circuit ? ` · ${circuit.name}` : ''}</p>
            <h1 className="h1">{label}</h1>
            <p className="kicker" style={{ margin: 0 }}>{sim.races.name}</p>
          </div>
          <div className="btn-row">
            <Link className="btn small dark" to={`/vivo?sim=${sim.id}`}>Volver a la transmisión</Link>
          </div>
        </div>
      </header>

      <div className="wrap section" style={{ paddingTop: 16 }}>
        <div className="dash-bar">
          <div className="dash-opts" role="group" aria-label="Qué mostrar">
            {OPTS.map(([k, name]) => <label key={k} className={'chip' + (opts[k] ? ' on' : '')}><input type="checkbox" checked={!!opts[k]} onChange={() => toggle(k)} />{name}</label>)}
          </div>
          <div className="dash-clock">
            <button type="button" className={'btn small' + (replay ? ' dark' : '')} onClick={() => { if (!replay) { rt.current = Math.max(0, t); } setReplay(!replay); setPlaying(true); }}>{replay ? (finished ? 'Repetición' : 'Volver al vivo') : 'Ir a repetición'}</button>
            {replay && (
              <>
                <button type="button" className="btn small dark" onClick={() => setPlaying(!playing)}>{playing ? 'Pausa' : 'Seguir'}</button>
                <div className="seg">{[1, 4, 16, 64].map((s) => <button key={s} type="button" className={speed === s ? 'on' : ''} onClick={() => setSpeed(s)}>{s}×</button>)}</div>
                <input type="range" aria-label="Tiempo de la sesión" min="0" max={Math.max(1, maxSlider)} value={Math.min(Math.max(0, t), maxSlider)} onChange={(e) => { rt.current = Number(e.target.value); setT(rt.current); }} />
              </>
            )}
            <b className="mono">{t < 0 ? 'Por largar' : mmss(t)}</b>
            {!replay && <span className="live-pill"><span className="live-dot on" aria-hidden="true" />En vivo</span>}
          </div>
        </div>

        <div className="grid side">
          <div>
            <div className="track-map dash-map">
              <svg ref={view.svgRef} {...view.handlers} viewBox={view.viewBox} role="img" aria-label={`Mapa de ${circuit?.name ?? 'la pista'} con la posición de cada auto`}>
                <path d={track.d} className="track-out" style={{ strokeWidth: 26 * scale }} />
                <path ref={pathRef} d={track.d} className="track-in" style={{ strokeWidth: 16 * scale }} />
                {opts.micro && len > 0 && Array.from({ length: MICRO }, (_, m) => (
                  <path key={m} d={track.d} pathLength="1000" className={'micro ' + (microColors?.[m] ?? 'idle')} style={{ strokeWidth: 10 * scale, strokeDasharray: `${1000 / MICRO - 3} ${1000 - 1000 / MICRO + 3}`, strokeDashoffset: -(m * 1000) / MICRO }} />
                ))}
                {len > 0 && (() => { const p = pathRef.current.getPointAtLength(0); return <rect x={p.x - 3 * scale} y={p.y - 14 * scale} width={6 * scale} height={28 * scale} className="track-start" />; })()}
                {dots.map((c) => {
                  const d = info[c.id], r = (c.id === picked ? 15 : 11) * scale / dz, light = isLight(d?.color);
                  return (
                    <g key={c.id} transform={`translate(${c.x} ${c.y})`} className={'car' + (c.id === picked ? ' hl' : '') + (c.kind === 'in' || c.kind === 'out' ? ' slow' : '')} onClick={() => setPicked(c.id === picked ? null : c.id)} style={{ cursor: 'pointer' }}>
                      <title>{d?.name}</title>
                      <circle r={r} fill={d?.color ?? '#888'} stroke={light ? '#15151e' : '#fff'} strokeWidth={2 * scale / dz} />
                      <text y={4 * scale / dz} fontSize={10 * scale / dz} fill={light ? '#15151e' : '#fff'}>{d?.number ?? code(d?.name).slice(0, 2)}</text>
                      {opts.names && <text x={r + 4 * scale / dz} y={4 * scale / dz} fontSize={11 * scale / dz} className="car-label">{code(d?.name)}</text>}
                      {warned.has(c.id) && <text y={-r - 3 * scale / dz} fontSize={14 * scale / dz} className="car-flag">⚠️</text>}
                      {pitting.has(c.id) && <text y={-r - 3 * scale / dz} fontSize={10 * scale / dz} className="car-badge">BOX</text>}
                      {limited.has(c.id) && <text x={r + 4 * scale / dz} y={-8 * scale / dz} fontSize={9 * scale / dz} className="car-badge">LÍMITES</text>}
                    </g>
                  );
                })}
              </svg>
              {opts.micro && <p className="faint map-note">Microsectores de {focus != null ? info[focus]?.name : 'ningún piloto'}: <i className="lg purple" /> mejor de la sesión · <i className="lg green" /> mejor propio · <i className="lg yellow" /> más lento.</p>}
              {track.reference && <p className="faint map-note">Trazado de referencia: este circuito todavía no tiene su SVG propio cargado.</p>}
              {!track.own && !track.reference && <p className="faint map-note">Trazado provisorio: este circuito todavía no tiene su SVG cargado.</p>}
            </div>
            <MapControls view={view} drivers={sim.input.drivers} info={info} />

            {picked != null && (
              <section className="panel pad dash-driver" style={{ '--team': sel?.color, marginTop: 16 }} aria-label={`Piloto ${sel?.name}`}>
                <div className="row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <div><p className="kicker" style={{ margin: 0 }}>{sel?.team?.name}</p><h2 className="h3" style={{ margin: 0 }}><span className="sector-bar" /> <Name name={sel?.name} /></h2></div>
                  <div className="seg" role="tablist">
                    {showTele && <button role="tab" aria-selected={tab === 'tele'} className={tab === 'tele' ? 'on' : ''} onClick={() => setTab('tele')}>Telemetría</button>}
                    {showSec && <button role="tab" aria-selected={tab === 'sect'} className={tab === 'sect' ? 'on' : ''} onClick={() => setTab('sect')}>Sectores</button>}
                    {showPov && <button role="tab" aria-selected={tab === 'pov'} className={tab === 'pov' ? 'on' : ''} onClick={() => setTab('pov')}>Cámara delantera</button>}
                  </div>
                  <button type="button" className="btn small dark" onClick={() => setPicked(null)}>Soltar</button>
                </div>
                {tab === 'tele' && showTele && <DriverTelemetry prof={prof} driverId={picked} progress={selCar?.frac ?? 0} color={sel?.color} moving={!!selCar && !['dnf', 'fin', 'crash', 'stopped'].includes(selCar.kind)} />}
                {tab === 'sect' && showSec && <SectorPanel driverId={picked} info={info} laps={feed.laps} circuit={circuit} onClose={() => setTab('tele')} />}
                {tab === 'pov' && showPov && (
                  <Suspense fallback={<Loading rows={5} />}>
                    <PovCam track={track} lengthKm={circuit?.length_km} carsRef={carsRef} info={info} followId={picked} showNames={!!opts.names}
                      telemetry={(frac) => (showTele ? telemetryAt(prof, picked, frac) : null)} />
                  </Suspense>
                )}
                {!showTele && !showSec && !showPov && <p className="muted">Las vistas del piloto están desactivadas por los admins.</p>}
              </section>
            )}
          </div>

          <aside>
            <h2 className="h2">{isRace ? 'Posiciones' : 'Tiempos'}</h2>
            <ol className="timing dash-tower">
              {order.map((id, i) => {
                const d = info[id], ty = lastTyre(id), best = bestOf(id);
                const c = cars.find((x) => x.id === id);
                return (
                  <li key={id} className={(picked === id ? 'picked ' : '') + 'pickable' + (c?.kind === 'dnf' ? ' out' : '')} style={{ '--team': d?.color }} role="button" tabIndex={0}
                    onClick={() => setPicked(picked === id ? null : id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setPicked(picked === id ? null : id); } }}>
                    <span className="p">{i + 1}</span><span className="bar" />
                    <span className="n"><Name name={d?.name} /><small>{d?.team?.name}</small></span>
                    <span className="tm">{isRace ? (c ? `V${Math.min(Math.floor(c.laps) + 1, sim.input.circuit.laps)}` : '') : Number.isFinite(best) ? fmtMs(best) : '—'}</span>
                    <span className="g">{pitting.has(id) ? 'BOX' : ''}</span>
                    <span className="l" />
                    {ty ? <span className="ty" style={{ borderColor: TYRE[ty]?.color }}>{TYRE[ty]?.short}</span> : <span />}
                  </li>
                );
              })}
            </ol>
            <h2 className="h2" style={{ marginTop: 20 }}>Minuto a minuto</h2>
            <ol className="feed dash-feed">
              {feedList.map((e) => (
                <li key={e.seq} className={'k-' + e.kind}><span className="lap">{mmss(e.t)}</span><span>{e.text}</span></li>
              ))}
              {!feedList.length && <li><span /><span className="muted">Sin novedades todavía.</span></li>}
            </ol>
          </aside>
        </div>
      </div>
    </div>
  );
}

