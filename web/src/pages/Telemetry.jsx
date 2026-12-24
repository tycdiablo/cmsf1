import { WALL, simDrivers } from '../lib/deleg';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { useFeed, lapsByDriver, fmtMs, TYRE, useLivePositions, liveTower, liveLap, freezeT, BROADCAST_DELAY_MS, dedupeDrivers } from '../lib/sim';
import { useLiveWall } from '../lib/liveWall';
import { circuitForSim } from '../lib/circuit';
import { trackFor } from '../lib/track';
import { trackProfile, sessionSectors } from '../lib/telemetry';
import { fmtDateTime } from '../lib/format';
import { Loading, ErrorBox, PageHead } from '../components/ui';
import LineChart from '../components/LineChart';
import LapCompare from '../components/LapCompare';

/**
 * Telemetría: en vivo (se actualiza con cada vuelta que se transmite) y después de la sesión.
 * Todo sale de las vueltas reales del motor (tiempos, parciales, neumático, edad, paradas, posiciones y diferencias).
 * El desgaste es ESTIMADO con la duración de cada compuesto en ese circuito (la que cargan los admins).
 */

export const SESSION_LABEL = {
  practica1: 'Práctica 1', practica2: 'Práctica 2', practica3: 'Práctica 3', practica4: 'Práctica 4', practica5: 'Práctica 5',
  clasificacion: 'Clasificación', clasificacion_sprint: 'Clasificación sprint', sprint: 'Sprint', carrera: 'Carrera',
};
const DEF_LIFE = { S: 0.3, M: 0.5, H: 0.72, I: 0.6, W: 0.8 };      // fracción de la carrera hasta el bajón
const SESSION_LIFE = { S: 8, M: 13, H: 18, I: 12, W: 15 };         // vueltas típicas en prácticas/qualy
const PALETTE = ['#e10600', '#2b7bd8', '#19c26b', '#f5c400', '#b04fe0', '#ff8a00', '#00c2d1', '#ff4fa3'];
const secs = (ms) => (ms == null ? '—' : (ms / 1000).toFixed(3));
const lapFmt = (ms) => { if (ms == null) return '—'; const m = Math.floor(ms / 60000), s = ((ms % 60000) / 1000).toFixed(1).padStart(4, '0'); return `${m}:${s}`; };

/** Recta de mejor ajuste (pendiente en ms por vuelta). */
function slope(pts) {
  if (pts.length < 3) return null;
  const n = pts.length, mx = pts.reduce((a, p) => a + p.x, 0) / n, my = pts.reduce((a, p) => a + p.y, 0) / n;
  const num = pts.reduce((a, p) => a + (p.x - mx) * (p.y - my), 0), den = pts.reduce((a, p) => a + (p.x - mx) ** 2, 0);
  return den ? num / den : null;
}
const stdev = (a) => { if (a.length < 2) return null; const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)); };

/** Períodos neutralizados (SC, VSC, roja) en tiempo de sesión. */
function flagPeriods(events) {
  const out = [];
  let open = null;
  for (const e of [...events].sort((a, b) => a.t - b.t)) {
    if (['sc', 'vsc', 'red'].includes(e.kind) && !open) open = { a: e.t, kind: e.kind };
    else if (e.kind === 'green' && open) { out.push({ ...open, b: e.t }); open = null; }
  }
  if (open) out.push({ ...open, b: Infinity });
  return out;
}

/** Stints de cada piloto a partir de las vueltas (cambia el neumático o vuelve a edad cero). */
function buildStints(byDriver, periods) {
  const all = [];
  for (const [id, rows] of byDriver) {
    let cur = null;
    rows.forEach((r, i) => {
      const prev = rows[i - 1];
      const fresh = !prev || r.tyre !== prev.tyre || (r.tyre_age ?? 0) < (prev.tyre_age ?? 0) || (r.pits ?? 0) > (prev.pits ?? 0);
      if (fresh) { cur = { key: `${id}:${all.length}`, driver_id: id, tyre: r.tyre, rows: [] }; all.push(cur); }
      const start = (r.total_ms ?? 0) - (r.lap_ms ?? 0);
      const neutral = periods.some((p) => start < p.b && (r.total_ms ?? 0) > p.a);
      // El motor guarda la vuelta en la que para ya con el neumático nuevo (edad 0): esa es la de entrada a boxes,
      // y la siguiente, la de salida. Las dos son lentas y no cuentan para el ritmo.
      const inLap = fresh && i > 0;
      const outLap = !fresh && cur.rows.length === 1 && cur.rows[0].inLap;
      cur.rows.push({ ...r, neutral, inLap, outLap });
    });
  }
  for (const s of all) {
    const clean = s.rows.filter((r) => r.lap_ms && !r.neutral && !r.inLap && !r.outLap && !r.deleted && r.status !== 'dnf');
    s.from = s.rows[0]?.lap; s.to = s.rows[s.rows.length - 1]?.lap; s.laps = s.rows.length;
    s.clean = clean;
    s.best = clean.length ? Math.min(...clean.map((r) => r.lap_ms)) : null;
    s.avg = clean.length ? clean.reduce((a, r) => a + r.lap_ms, 0) / clean.length : null;
    s.deg = slope(clean.map((r) => ({ x: r.tyre_age ?? 0, y: r.lap_ms })));
    s.sd = stdev(clean.map((r) => r.lap_ms));
    s.startAge = s.rows[0]?.tyre_age ?? 0;
  }
  return all;
}

function DriverPicker({ ids, picked, setPicked, info, max = 6 }) {
  return (
    <div className="tele-pick" role="group" aria-label="Pilotos">
      {ids.map((id) => {
        const on = picked.includes(id);
        return (
          <button key={id} type="button" className={'chip' + (on ? ' on' : '')} aria-pressed={on} style={{ '--team': info[id]?.color }}
            onClick={() => setPicked(on ? picked.filter((x) => x !== id) : picked.length >= max ? [...picked.slice(1), id] : [...picked, id])}>
            <i style={{ background: info[id]?.color }} />{info[id]?.short ?? info[id]?.name}
          </button>
        );
      })}
    </div>
  );
}

// ───────────── Muro del jefe (sólo sus autos, en vivo)
function BossWall({ sim, info }) {
  const running = ['programada', 'en_vivo'].includes(sim.status) && sim.live;
  // Al ritmo de la transmisión y continuo (como en la página en vivo)
  const wall = useLiveWall(sim, running);
  const cars = wall.cars;
  const hist = useRef(new Map());
  // Una muestra por segundo de transmisión con los valores interpolados (para el gráfico)
  const sec = Math.floor(wall.t / 1000);
  useEffect(() => {
    if (!cars) return;
    for (const c of cars) {
      const v = wall.at(c.driver_id) ?? c;
      const h = hist.current.get(c.driver_id) ?? [];
      h.push({ t: sec, wear: v.wear_pct, bat: v.battery, brk: v.brakes });
      hist.current.set(c.driver_id, h.slice(-900));
    }
  }, [sec, !!cars]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!running) return <p className="muted">El muro en vivo funciona mientras la sesión está en vivo. Después, todo el análisis de tus autos está en las otras pestañas (stints, desgaste, paradas y sectores).</p>;
  if (!cars) return <Loading rows={2} />;
  if (!cars.length) return <p className="muted">No hay autos tuyos en esta sesión (o todavía no largó).</p>;
  return (
    <div className="tele-wall">
      {cars.map((c) => {
        const h = hist.current.get(c.driver_id) ?? [];
        const t0 = h[0]?.t ?? 0;
        const pts = (k) => h.filter((p) => p[k] != null).map((p) => ({ x: p.t - t0, y: p[k] }));
        const v = wall.at(c.driver_id) ?? c;
        return (
          <section key={c.driver_id} className="panel pad tele-car" style={{ '--team': info[c.driver_id]?.color }}>
            <h3 className="h4" style={{ marginTop: 0 }}>{info[c.driver_id]?.name}</h3>
            <dl className="tele-gauges">
              <div><dt>Neumático</dt><dd>{c.tyre ? <><i className="tyre-dot" style={{ background: TYRE[c.tyre]?.color }} /> {TYRE[c.tyre]?.name} · {c.age} v</> : '—'}</dd></div>
              <div><dt>Desgaste</dt><dd><span className="bar"><i style={{ width: `${Math.min(100, v.wear_pct ?? 0)}%`, background: (v.wear_pct ?? 0) > 85 ? '#e10600' : (v.wear_pct ?? 0) > 60 ? '#f5c400' : '#19c26b' }} /></span> {v.wear_pct ?? '—'} %</dd></div>
              <div><dt>Le quedan</dt><dd>{c.laps_left ?? '—'} v</dd></div>
              <div><dt>Batería</dt><dd>{v.battery ?? '—'} % {v.ers ? <small className="faint">({{ attack: 'ataque', balanced: 'balanceado', recharge: 'recarga' }[v.ers] ?? v.ers})</small> : null}</dd></div>
              <div><dt>Frenos</dt><dd>{v.brakes != null ? `${v.brakes} %` : '—'}</dd></div>
              {v.tyre_c != null && <div><dt>Goma</dt><dd>{v.tyre_c} °C</dd></div>}
              <div><dt>Ritmo</dt><dd>{{ push: 'Atacar', conserve: 'Cuidar', normal: 'Normal' }[v.pace ?? c.pace] ?? c.pace}</dd></div>
              <div><dt>Paradas</dt><dd>{c.pits}</dd></div>
              <div><dt>Estado</dt><dd>{c.is_out ? 'Afuera' : c.on_track ? 'En pista' : 'En boxes'}{c.box_pending ? ' · entra a boxes' : ''}</dd></div>
            </dl>
            {h.length > 2 && (
              <LineChart height={170} title="Esta sesión (desde que abriste la página, al ritmo de la transmisión)" xLabel="segundos" yLabel="%" yMin={0} yMax={100}
                series={[
                  { key: 'w', label: 'Desgaste', color: '#e10600', points: pts('wear') },
                  { key: 'b', label: 'Batería', color: '#2b7bd8', points: pts('bat') },
                  { key: 'k', label: 'Frenos', color: '#ff8a00', dash: '4 3', points: pts('brk') },
                ]} />
            )}
          </section>
        );
      })}
    </div>
  );
}

// ── En vivo: lo que pasa en este instante (con la demora de la transmisión). Se redibuja 4 veces por segundo.
function LiveNow({ sim, feed, byDriver, info, isRace, order, picked, setPicked }) {
  const pos = useLivePositions(sim, true);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 250); return () => clearInterval(id); }, []);
  const startMs = new Date(sim.starts_at).getTime();
  const t = Math.max(0, (now + feed.offset - startMs - BROADCAST_DELAY_MS) / (Number(sim.live_scale) || 1));
  const tt = freezeT(pos, t);
  const tower = useMemo(() => (isRace && pos ? liveTower(pos, byDriver, t) : null), [isRace, pos, byDriver, t]);
  // Historial de diferencias con el líder (una muestra por segundo, sólo mientras tenés la página abierta)
  const hist = useRef({ pts: new Map() });
  const sec = Math.floor(t / 1000);
  useEffect(() => {
    if (!tower) return;
    for (const [id, x] of tower) {
      if (x.out || x.gapMs == null || x.lapsDown) continue;
      const a = hist.current.pts.get(id) ?? [];
      a.push({ x: Math.round(x.p * 100) / 100, y: x.gapMs / 1000 });
      if (a.length > 1800) a.shift();
      hist.current.pts.set(id, a);
    }
  }, [sec, !!tower]); // eslint-disable-line react-hooks/exhaustive-deps
  const bestSec = useMemo(() => [0, 1, 2].map((k) => Math.min(...[...byDriver.values()].flat().filter((r) => Array.isArray(r.secs) && !r.deleted && r.total_ms <= t).map((r) => Number(r.secs[k]) || Infinity))), [byDriver, sec]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!pos) return <Loading rows={4} />;
  const cars = new Map(pos.cars.map((c) => [c.id, c]));
  const ids = tower ? [...tower.entries()].sort((a, c) => a[1].pos - c[1].pos).map(([id]) => id) : order.filter((id) => cars.has(id)).concat(pos.cars.map((c) => c.id).filter((id) => !order.includes(id)));
  const gapTxt = (ms, laps) => (laps ? `+${laps} V` : ms == null ? '—' : `+${(ms / 1000).toFixed(1)}`);
  const series = picked.map((id) => ({ key: 'lg' + id, label: info[id]?.name, color: info[id]?.color, points: hist.current.pts.get(id) ?? [] })).filter((x) => x.points.length);
  return (
    <div className="grid" style={{ gap: 14 }}>
      <section className="panel pad">
        <div className="table-scroll">
          <table className="tele-table">
            <thead><tr><th>Pos</th><th>Piloto</th>{isRace && <><th>Líder</th><th>Intervalo</th></>}<th>Vuelta</th><th>Va por</th><th>S1</th><th>S2</th><th>S3</th><th>Última</th><th>Neum.</th></tr></thead>
            <tbody>
              {ids.map((id, i) => {
                const c = cars.get(id), x = tower?.get(id), rows = byDriver.get(id) ?? [];
                const last = [...rows].reverse().find((r) => r.total_ms <= t && r.lap_ms);
                const ll = c ? liveLap(c, tt) : null;
                const out = c?.w === 'out' || x?.out;
                const tyre = c?.tyre ?? last?.tyre;
                return (
                  <tr key={id} className={out ? 'muted' : ''}>
                    <td className="mono">{out ? '—' : x?.pos ?? i + 1}</td>
                    <td><i className="tyre-dot" style={{ background: info[id]?.color }} /> {info[id]?.name ?? id}</td>
                    {isRace && <><td className="mono">{out ? 'Abandonó' : i === 0 ? 'Líder' : gapTxt(x?.gapMs, x?.lapsDown)}</td><td className="mono">{out || i === 0 ? '' : gapTxt(x?.intMs, x?.lapsDownInt)}</td></>}
                    <td className="mono">{c?.w === 'fin' ? 'Llegó' : (c?.lap ?? 0) + (ll ? 1 : 0) || '—'}</td>
                    <td style={{ minWidth: 90 }}>{ll && ll.cur < 3 ? <><span className="faint" style={{ fontSize: '0.75rem' }}>S{ll.cur + 1}{c?.k === 'in' ? ' · a boxes' : c?.k === 'out' ? ' · sale de boxes' : ''}</span><div className="bar" style={{ height: 4, background: 'var(--line)', borderRadius: 2 }}><div style={{ width: `${Math.round(ll.frac * 100)}%`, height: 4, background: info[id]?.color ?? 'var(--accent)', borderRadius: 2 }} /></div></> : c?.w === 'garage' ? 'Boxes' : ''}</td>
                    {[0, 1, 2].map((k) => { const v = ll?.done?.[k]; return <td key={k} className={'mono' + (v != null && v <= bestSec[k] ? ' purple' : '')}>{v != null ? (v / 1000).toFixed(3) : ''}</td>; })}
                    <td className="mono">{last ? fmtMs(last.lap_ms) : '—'}</td>
                    <td>{tyre ? <><i className="tyre-dot" style={{ background: TYRE[tyre]?.color }} /> {TYRE[tyre]?.name ?? tyre}{last?.tyre === tyre && last?.tyre_age != null ? ` · ${last.tyre_age} v` : ''}</> : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="faint" style={{ fontSize: '0.8rem', margin: '6px 0 0' }}>Se actualiza todo el tiempo (4 veces por segundo), con la misma demora que la transmisión. S1–S3: parciales de la vuelta que está haciendo; en violeta, el mejor de la sesión.</p>
      </section>
      {isRace && (
        <section className="panel pad">
          <DriverPicker ids={ids} picked={picked} setPicked={setPicked} info={info} />
          <LineChart title="Diferencia con el líder, en vivo" xLabel="vueltas del auto" yLabel="seg." yInvert xFmt={(x) => Number(x).toFixed(1)} yFmt={(y) => `+${Number(y).toFixed(1)}`} series={series} height={280} />
          <p className="faint" style={{ fontSize: '0.8rem', margin: '6px 0 0' }}>Se va dibujando mientras tenés la página abierta (una muestra por segundo). Para la carrera entera vuelta a vuelta, mirá "Posiciones y diferencias".</p>
        </section>
      )}
    </div>
  );
}

function Room({ simId }) {
  const { me } = useAuth();
  const base = useBase();
  const q = useQuery(`tele:${simId}`, async () => {
    const sim = dedupeDrivers(await supabase.from('race_sims').select('*, races(id, name, round, season_id, circuit_id)').eq('id', simId).single().then(must));
    const circuit = await circuitForSim(sim);
    return { sim, circuit };
  }, [simId]);
  const sim = q.data?.sim;
  const feed = useFeed(sim);
  const [tab, setTab] = useState('laps');
  // Sesión en vivo: arranca en la pestaña que se mueve todo el tiempo; si termina, vuelve a vuelta a vuelta
  const isLive = sim?.status === 'en_vivo';
  useEffect(() => { if (isLive) setTab((x) => (x === 'laps' ? 'now' : x)); else setTab((x) => (x === 'now' ? 'laps' : x)); }, [isLive]);
  const [picked, setPicked] = useState([]);
  const [clean, setClean] = useState(true);
  const [cmp, setCmp] = useState([]);
  const [secDriver, setSecDriver] = useState(null);

  const b = base.data;
  const info = useMemo(() => {
    if (!sim || !b) return {};
    const season = b.season[sim.races?.season_id];
    return Object.fromEntries((sim.input?.drivers ?? []).map((d, i) => {
      const t = teamIn(b.team[d.team_id], season?.number);
      const words = d.name.split(/\s+/);
      return [d.id, { ...d, team: t, color: t?.color_primary ?? PALETTE[i % PALETTE.length], short: words.length > 1 ? words[words.length - 1] : d.name }];
    }));
  }, [sim?.id, b]); // eslint-disable-line react-hooks/exhaustive-deps

  const byDriver = useMemo(() => lapsByDriver(feed.laps), [feed.laps]);
  const periods = useMemo(() => flagPeriods(feed.events), [feed.events]);
  const stints = useMemo(() => buildStints(byDriver, periods), [byDriver, periods]);
  const isRace = sim && (sim.session === 'carrera' || sim.session === 'sprint');
  // Orden: posición de la última vuelta (carrera) o mejor vuelta (prácticas/qualy)
  const order = useMemo(() => {
    const ids = [...byDriver.keys()];
    if (isRace) return ids.sort((a, c) => { const la = byDriver.get(a).at(-1), lc = byDriver.get(c).at(-1); return (lc.lap - la.lap) || ((la.pos ?? 99) - (lc.pos ?? 99)); });
    const best = (id) => Math.min(...byDriver.get(id).filter((r) => r.lap_ms && !r.deleted).map((r) => r.lap_ms), Infinity);
    return ids.sort((a, c) => best(a) - best(c));
  }, [byDriver, isRace]);
  useEffect(() => { if (!picked.length && order.length) setPicked(order.slice(0, 3)); }, [order.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bandas de Safety Car en el eje de vueltas (vuelta del líder)
  const leaderEnds = useMemo(() => {
    const m = new Map();
    for (const r of feed.laps.values()) if (r.total_ms && (!m.has(r.lap) || r.total_ms < m.get(r.lap))) m.set(r.lap, r.total_ms);
    return [...m.entries()].sort((a, c) => a[0] - c[0]);
  }, [feed.laps]);
  const lapAtT = (t) => { let k = 0; for (const [lap, end] of leaderEnds) { if (end <= t) k = lap; else { const prevEnd = leaderEnds.find((x) => x[0] === lap - 1)?.[1] ?? 0; return k + (t - prevEnd) / Math.max(1, end - prevEnd); } } return k + 1; };
  const bands = isRace ? periods.map((p) => ({ from: lapAtT(p.a), to: Math.min(lapAtT(p.b === Infinity ? leaderEnds.at(-1)?.[1] ?? p.a : p.b), leaderEnds.length + 1), label: p.kind === 'sc' ? 'SC' : p.kind === 'vsc' ? 'VSC' : 'Roja', color: p.kind === 'red' ? '#e1060033' : '#ffd40044' })) : [];

  const circ = q.data?.circuit;
  const lifeOf = (t) => {
    // Duración de Panel → Circuitos × vueltas de la carrera (también en prácticas y qualy, como el motor con life_v2)
    const v = Number(sim.input?.circuit?.tyre_life?.[t] ?? circ?.tyre_life?.[t]);
    const laps = isRace ? sim.laps_total : sim.input?.circuit?.laps;
    if (!(Number.isFinite(v) && v > 0) && !isRace) return SESSION_LIFE[t] ?? 12;
    return (Number.isFinite(v) && v > 0 ? v : DEF_LIFE[t] ?? 0.5) * Math.max(1, laps ?? 20);
  };
  const wearAt = (t, age) => Math.min(130, Math.round((Math.max(0, age) * 70) / Math.max(1, lifeOf(t))));

  const prof = useMemo(() => (circ && sim ? trackProfile(trackFor(circ), { lengthKm: circ.length_km, baseLapMs: sim.input.circuit?.base_lap_ms }) : null), [circ, sim?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const sec = useMemo(() => (prof ? sessionSectors(feed.laps, prof) : null), [prof, feed.laps]);

  const myTeamIn = sim && simDrivers(me, sim, WALL).length > 0;
  const pits = useMemo(() => feed.events.filter((e) => e.kind === 'pit').map((e) => {
    const m = e.text.match(/:\s*([^→]+?)\s*→\s*([^(.]+?)\s*\(([\d.,]+)\s*s\)/);
    return { t: e.t, lap: e.lap, driver_id: e.drivers?.[0], from: m?.[1], to: m?.[2], stop: m ? Number(m[3].replace(',', '.')) : null, slow: /lenta|demora|problema/i.test(e.text) };
  }), [feed.events]);

  if (q.error || base.error) return <ErrorBox error={q.error || base.error} />;
  if (!sim || !b) return <Loading rows={6} />;
  const live = sim.status === 'en_vivo';
  const tabs = [...(live ? [['now', 'En vivo']] : []), ['laps', 'Vuelta a vuelta'], ['stints', 'Stints y desgaste'], ...(isRace ? [['gaps', 'Posiciones y diferencias']] : []), ['sectors', 'Sectores'], ['speed', 'Velocidad'], ...(myTeamIn ? [['wall', 'Muro (mi equipo)']] : [])];

  // ── Vuelta a vuelta
  const lapSeries = picked.filter((id) => byDriver.has(id)).map((id) => {
    const st = stints.filter((s) => s.driver_id === id).flatMap((s) => s.rows);
    const pts = st.filter((r) => r.lap_ms && (!clean || (!r.neutral && !r.inLap && !r.outLap && !r.deleted)))
      .map((r) => ({ x: r.lap, y: r.lap_ms, mark: TYRE[r.tyre]?.color, tip: `${TYRE[r.tyre]?.name ?? r.tyre} ${r.tyre_age ?? ''}v${r.inLap ? ' · entra a boxes' : ''}${r.outLap ? ' · sale de boxes' : ''}${r.neutral ? ' · SC' : ''}` }));
    return { key: String(id), label: info[id]?.name ?? id, color: info[id]?.color, points: pts };
  });

  // ── Stints
  const visibleStints = stints.filter((s) => s.rows.length >= 2).sort((a, c) => order.indexOf(a.driver_id) - order.indexOf(c.driver_id) || a.from - c.from);
  const cmpStints = cmp.map((k) => stints.find((s) => s.key === k)).filter(Boolean);
  const degSeries = cmpStints.map((s, i) => {
    const base0 = s.best ?? s.rows.find((r) => r.lap_ms)?.lap_ms ?? 0;
    return { key: s.key, label: `${info[s.driver_id]?.short} · ${TYRE[s.tyre]?.name} V${s.from}–${s.to}`, color: i === 0 ? info[s.driver_id]?.color : PALETTE[(i + 1) % PALETTE.length], dash: i % 2 ? '6 3' : undefined,
      points: s.rows.filter((r) => r.lap_ms && !r.inLap && !r.outLap && !r.neutral).map((r) => ({ x: r.tyre_age ?? 0, y: (r.lap_ms - base0) / 1000, tip: `V${r.lap} · ${lapFmt(r.lap_ms)}` })) };
  });
  const wearSeries = cmpStints.map((s, i) => ({ key: 'w' + s.key, label: `${info[s.driver_id]?.short} · ${TYRE[s.tyre]?.name}`, color: degSeries[i].color, dash: degSeries[i].dash,
    points: s.rows.map((r) => ({ x: r.tyre_age ?? 0, y: wearAt(s.tyre, r.tyre_age ?? 0), tip: `V${r.lap}` })) }));

  // ── Posiciones y diferencias
  const posSeries = picked.filter((id) => byDriver.has(id)).map((id) => ({ key: 'p' + id, label: info[id]?.name, color: info[id]?.color, points: byDriver.get(id).filter((r) => r.pos).map((r) => ({ x: r.lap, y: r.pos })) }));
  const gapSeries = picked.filter((id) => byDriver.has(id)).map((id) => ({ key: 'g' + id, label: info[id]?.name, color: info[id]?.color, points: byDriver.get(id).filter((r) => r.gap_ms != null && r.status !== 'dnf').map((r) => ({ x: r.lap, y: r.gap_ms / 1000 })) }));

  // ── Sectores
  const secRows = order.map((id) => {
    const rows = (sec?.byDriver.get(id) ?? []).filter((r) => r.secs && !r.deleted && r.lap_ms);
    const bestS = [0, 1, 2].map((k) => (rows.length ? Math.min(...rows.map((r) => r.secs[k])) : null));
    const best = rows.length ? Math.min(...rows.map((r) => r.lap_ms)) : null;
    const ideal = bestS.every((x) => x != null) ? bestS.reduce((a, x) => a + x, 0) : null;
    const cleanLaps = stints.filter((s) => s.driver_id === id).flatMap((s) => s.clean.map((r) => r.lap_ms));
    return { id, bestS, best, ideal, sd: stdev(cleanLaps), n: rows.length };
  }).filter((r) => r.n);
  const sd = secDriver ?? order[0];
  // Vueltas que no sirven para comparar sectores: entrada/salida de boxes y Safety Car
  const skipLaps = new Set(stints.filter((x) => x.driver_id === sd).flatMap((x) => x.rows).filter((r) => r.inLap || r.outLap || r.neutral).map((r) => r.lap));
  const secSeries = sd ? [0, 1, 2].map((k) => ({ key: 's' + k, label: `Sector ${k + 1}`, color: ['#e10600', '#2b7bd8', '#19c26b'][k],
    points: (sec?.byDriver.get(sd) ?? []).filter((r) => r.secs && !r.deleted && !skipLaps.has(r.lap)).map((r) => ({ x: r.lap, y: r.secs[k] / 1000 })) })) : [];

  return (
    <>
      <p className="lede" style={{ marginTop: 0 }}>
        <Link to={`/carreras/${sim.race_id}`}>{sim.races?.name}</Link> · {SESSION_LABEL[sim.session] ?? sim.session}
        {live ? <> · <span className="live-pill"><span className="live-dot on" aria-hidden="true" />En vivo</span> la pestaña "En vivo" se mueve todo el tiempo; los gráficos, con cada vuelta</> : ''}
        {' · '}<Link to={`/dashboard/${sim.id}`}>Dashboard</Link>
      </p>
      {!feed.loaded ? <Loading rows={4} /> : !feed.laps.size ? <p className="muted">Todavía no hay vueltas transmitidas.</p> : (
        <>
          <div className="seg" role="tablist" style={{ margin: '8px 0 14px', flexWrap: 'wrap' }}>
            {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
          </div>

          {['laps', 'gaps'].includes(tab) && <DriverPicker ids={order} picked={picked} setPicked={setPicked} info={info} />}

          {tab === 'laps' && (
            <section className="panel pad">
              <label className="check" style={{ marginBottom: 6 }}><input type="checkbox" checked={clean} onChange={(e) => setClean(e.target.checked)} /> Sin vueltas de entrada/salida de boxes ni con Safety Car</label>
              <LineChart title="Tiempo de cada vuelta" xLabel="vuelta" yLabel="tiempo" yFmt={lapFmt} series={lapSeries} bands={bands} height={300} />
              <p className="faint" style={{ fontSize: '0.8rem', margin: '6px 0 0' }}>El color de cada punto es el neumático. Las franjas amarillas son Safety Car o VSC.</p>
            </section>
          )}

          {tab === 'stints' && (
            <>
              <section className="panel pad">
                <h3 className="h4" style={{ marginTop: 0 }}>Elegí stints para comparar (hasta 4)</h3>
                <p className="faint" style={{ marginTop: 0, fontSize: '0.85rem' }}>Se alinean por vueltas con ese neumático: así comparás, por ejemplo, el duro de uno desde su parada con el del otro desde la suya.</p>
                <div className="table-scroll">
                  <table className="tele-table">
                    <thead><tr><th /><th>Piloto</th><th>Neumático</th><th>Vueltas</th><th>Ritmo medio</th><th>Mejor</th><th>Cambio por vuelta</th><th>Regularidad</th></tr></thead>
                    <tbody>
                      {visibleStints.map((s) => {
                        const on = cmp.includes(s.key);
                        return (
                          <tr key={s.key} className={on ? 'on' : ''}>
                            <td><input type="checkbox" checked={on} onChange={() => setCmp(on ? cmp.filter((x) => x !== s.key) : cmp.length >= 4 ? [...cmp.slice(1), s.key] : [...cmp, s.key])} aria-label="Comparar este stint" /></td>
                            <td><i className="tyre-dot" style={{ background: info[s.driver_id]?.color }} /> {info[s.driver_id]?.name}</td>
                            <td><i className="tyre-dot" style={{ background: TYRE[s.tyre]?.color }} /> {TYRE[s.tyre]?.name}{s.startAge > 1 ? <small className="faint"> (usado, {s.startAge} v)</small> : null}</td>
                            <td>V{s.from}–{s.to} <small className="faint">({s.laps})</small></td>
                            <td className="mono">{lapFmt(s.avg)}</td>
                            <td className="mono">{lapFmt(s.best)}</td>
                            <td className="mono">{s.deg != null ? `${s.deg >= 0 ? '+' : ''}${(s.deg / 1000).toFixed(3)} s` : '—'}</td>
                            <td className="mono">{s.sd != null ? `±${(s.sd / 1000).toFixed(2)} s` : '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
              {cmpStints.length > 0 && (
                <div className="grid two" style={{ marginTop: 14 }}>
                  <section className="panel pad"><LineChart title="Pérdida de ritmo (contra la mejor vuelta del stint)" xLabel="vueltas con el neumático" yLabel="seg." yFmt={(y) => `+${Number(y).toFixed(2)}`} series={degSeries} height={260} /></section>
                  <section className="panel pad"><LineChart title="Desgaste estimado" xLabel="vueltas con el neumático" yLabel="%" yFmt={(y) => `${Math.round(y)} %`} yMin={0} series={wearSeries} refs={[{ y: 70, label: 'bajón' }, { y: 100, label: 'gastado', color: '#888' }]} height={260} /></section>
                </div>
              )}
              <p className="faint" style={{ fontSize: '0.8rem' }}>"Cambio por vuelta": cuánto más lento (+) o más rápido (−) va cada vuelta con ese neumático, sin vueltas de boxes ni Safety Car. Incluye el efecto del combustible: el auto se aliviana, así que un número chico o negativo es un neumático que aguanta bien. El desgaste es una estimación con la duración de cada compuesto en este circuito{isRace ? '' : ' (en prácticas y qualy, vueltas típicas de cada goma)'}.</p>
              {pits.length > 0 && (
                <section className="panel pad" style={{ marginTop: 14 }}>
                  <h3 className="h4" style={{ marginTop: 0 }}>Paradas en boxes</h3>
                  <div className="table-scroll">
                    <table className="tele-table">
                      <thead><tr><th>Vuelta</th><th>Piloto</th><th>Cambio</th><th>Detenido</th></tr></thead>
                      <tbody>
                        {[...pits].sort((a, c) => (a.stop ?? 99) - (c.stop ?? 99)).map((p, i) => (
                          <tr key={i}><td>V{p.lap}</td><td>{info[p.driver_id]?.name}</td><td>{p.from} → {p.to}</td><td className="mono">{p.stop != null ? `${p.stop.toFixed(1)} s` : '—'}{i === 0 && p.stop != null ? ' 🏆' : ''}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </>
          )}

          {tab === 'gaps' && isRace && (
            <div className="grid" style={{ gap: 14 }}>
              <section className="panel pad"><LineChart title="Posición vuelta a vuelta" xLabel="vuelta" yLabel="pos." yInvert yMin={1} yFmt={(y) => `P${Math.round(y)}`} series={posSeries} bands={bands} height={280} /></section>
              <section className="panel pad"><LineChart title="Diferencia con el líder" xLabel="vuelta" yLabel="seg." yInvert yFmt={(y) => `+${Number(y).toFixed(1)}`} series={gapSeries} bands={bands} height={280} /></section>
            </div>
          )}

          {tab === 'sectors' && (
            <>
              <section className="panel pad">
                <div className="table-scroll">
                  <table className="tele-table">
                    <thead><tr><th>Piloto</th><th>Mejor S1</th><th>Mejor S2</th><th>Mejor S3</th><th>Vuelta ideal</th><th>Mejor vuelta</th><th>Le faltó</th><th>Regularidad</th></tr></thead>
                    <tbody>
                      {secRows.map((r) => (
                        <tr key={r.id}>
                          <td><button type="button" className="link-btn" onClick={() => setSecDriver(r.id)}><i className="tyre-dot" style={{ background: info[r.id]?.color }} /> {info[r.id]?.name}</button></td>
                          {r.bestS.map((x, k) => <td key={k} className={'mono' + (x != null && x === Math.min(...secRows.map((y) => y.bestS[k] ?? Infinity)) ? ' purple' : '')}>{secs(x)}</td>)}
                          <td className="mono">{fmtMs(r.ideal)}</td>
                          <td className="mono">{fmtMs(r.best)}</td>
                          <td className="mono">{r.ideal && r.best ? `${((r.best - r.ideal) / 1000).toFixed(3)} s` : '—'}</td>
                          <td className="mono">{r.sd != null ? `±${(r.sd / 1000).toFixed(2)} s` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="faint" style={{ fontSize: '0.8rem', margin: '6px 0 0' }}>En violeta, el mejor sector de la sesión. "Vuelta ideal": la suma de sus tres mejores sectores. Tocá un piloto para ver sus sectores vuelta a vuelta.</p>
              </section>
              {sd && <section className="panel pad" style={{ marginTop: 14 }}><LineChart title={`Sectores de ${info[sd]?.name} vuelta a vuelta`} xLabel="vuelta" yLabel="seg." yFmt={(y) => Number(y).toFixed(2)} series={secSeries} bands={bands} height={260} /></section>}
            </>
          )}

          {tab === 'speed' && (
            <section className="panel pad">
              {prof && sec ? <LapCompare sec={sec} prof={prof} info={info} drivers={sim.input.drivers} t={Infinity} /> : <Loading rows={3} />}
              <p className="faint" style={{ fontSize: '0.8rem', margin: '6px 0 0' }}>Velocidad a lo largo de la mejor vuelta de cada piloto, ajustada a sus parciales reales, y la diferencia acumulada.</p>
            </section>
          )}

          {tab === 'now' && live && <LiveNow sim={sim} feed={feed} byDriver={byDriver} info={info} isRace={isRace} order={order} picked={picked} setPicked={setPicked} />}
          {tab === 'wall' && myTeamIn && <BossWall sim={sim} info={info} />}
        </>
      )}
    </>
  );
}

function List() {
  const q = useQuery('tele:list', async () => supabase.from('race_sims').select('id, session, status, starts_at, ends_at, races(name, round)')
    .in('status', ['en_vivo', 'terminada']).order('starts_at', { ascending: false }).limit(40).then(must));
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading rows={5} />;
  return (
    <ul className="press-list">
      {q.data.map((s) => (
        <li key={s.id} className="panel pad">
          <Link to={`/telemetria/${s.id}`}><b>{s.races?.name}</b> · {SESSION_LABEL[s.session] ?? s.session}</Link>
          <span className="faint"> · {fmtDateTime(s.starts_at)}{s.status === 'en_vivo' ? ' · 🔴 en vivo' : ''}</span>
        </li>
      ))}
    </ul>
  );
}

export default function Telemetry() {
  const { simId } = useParams();
  return (
    <>
      <PageHead title="Telemetría">
        <p className="lede">Tiempos vuelta a vuelta, stints, desgaste, paradas, posiciones, sectores y velocidad. En vivo y después de cada sesión.</p>
      </PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        {simId ? <><p style={{ margin: '0 0 8px' }}><Link to="/telemetria">← Todas las sesiones</Link></p><Room key={simId} simId={Number(simId)} /></> : <List />}
      </div>
    </>
  );
}
