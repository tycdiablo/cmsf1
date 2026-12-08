import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { useFeed, TYRE, fmtMs, BROADCAST_DELAY_MS, lapsByDriver } from '../lib/sim';
import { buildSchedule, locate } from '../lib/stints';
import { buildText, waLink } from '../lib/whatsapp';
import { isLight } from '../lib/format';
import { useAuth } from '../lib/auth';
import { Loading, ErrorBox, Name } from '../components/ui';
import Countdown from '../components/Countdown';
import SessionChat from '../components/SessionChat';
import SessionMap from '../components/SessionMap';
import SectorPanel from '../components/SectorPanel';
import BossPanel from '../components/BossPanel';
import TyreSets from '../components/TyreSets';
import SetupEditor from '../components/SetupEditor';
import { StatusStrip } from '../components/TimingBoard';
import { circuitForSim } from '../lib/circuit';
import { useFlag } from '../lib/features';

export const SESSION_LABEL = {
  practica1: 'Práctica 1', practica2: 'Práctica 2', practica3: 'Práctica 3', practica4: 'Práctica 4', practica5: 'Práctica 5',
  clasificacion: 'Clasificación', clasificacion_sprint: 'Clasificación sprint', sprint: 'Sprint', carrera: 'Carrera',
};
const NO_LAPS = new Map();
export const isRaceSession = (s) => s === 'carrera' || s === 'sprint';

function useClock(offset) {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => { const t = setInterval(() => setNow(Date.now() + offset), 250); return () => clearInterval(t); }, [offset]);
  return now;
}
const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

/**
 * Banderas rojas ya transmitidas (hasta el tiempo t): [{ a: empieza, b: se reanuda }]. Como en el motor, el reloj se
 * detiene: la tanda en curso y las que siguen terminan más tarde.
 */
function redPeriods(events, t) {
  const out = [];
  for (const e of events) {
    if (e.kind !== 'red' || e.t > t) continue;
    // Si todavía no se transmitió la reanudación, la roja sigue: el reloj queda congelado hasta ahora
    const g = events.find((x) => x.kind === 'green' && x.t > e.t && x.t <= t);
    out.push(g ? { a: e.t, b: g.t } : { a: e.t, b: Math.max(e.t, t), open: true });
  }
  return out.sort((x, y) => x.a - y.a);
}
function withReds(segs, reds) {
  const out = segs.map((g) => ({ ...g }));
  for (const r of reds) {
    const dur = r.b - r.a;
    const i = out.findIndex((g) => r.a >= g.start && r.a < g.end);
    if (i < 0) continue;
    for (let k = i; k < out.length; k++) { if (k > i) out[k].start += dur; out[k].end += dur; out[k].flag += dur; }
  }
  return out;
}

/** Tandas de la clasificación en tiempo de sesión (igual que el motor). */
function segments(sim) {
  const f = sim.input.format ?? {};
  const base = sim.input.circuit.base_lap_ms;
  if (sim.session.startsWith('practica')) { const d = f.duration_ms ?? 1800000; return [{ name: 'FP', start: 0, end: d, flag: d + base, keep: 0 }]; }
  const n = sim.input.drivers.length;
  const cut2 = n > 15 ? n - Math.ceil((n - 10) / 2) : n;
  const list = cut2 === n ? [[1, Math.min(10, n)], [3, 0]] : [[1, cut2], [2, Math.min(10, cut2)], [3, 0]];
  const durs = [f.q1_ms ?? 360000, f.q2_ms ?? 300000, f.q3_ms ?? 240000];
  let start = 0;
  return list.map(([seg, keep]) => {
    const dur = durs[seg - 1];
    const s = { name: 'Q' + seg, start, end: start + dur, flag: start + dur + base, keep };
    start = s.flag + (f.break_ms ?? 60000);
    return s;
  });
}

export default function SessionLive({ sim }) {
  const base = useBase();
  const feed = useFeed(sim);
  const now = useClock(feed.offset);
  const extra = useQuery(`sessextra:${sim.id}`, async () => ({
    results: await supabase.from('qualifying_results').select('*').eq('sim_id', sim.id).order('pos').then(must),
    circuit: await circuitForSim(sim),
    // ¿Es un test de pretemporada? (su carrera de apoyo está en la temporada oculta de pruebas)
    test: await supabase.from('pretests').select('id, name, season_id').eq('race_id', sim.race_id).maybeSingle().then((r) => r.data ?? null, () => null),
  }), [sim.id]);
  const { me } = useAuth();
  const isTest = !!extra.data?.test;
  const highlight = useMemo(() => {
    let followed = [];
    try { followed = JSON.parse(localStorage.getItem('cmsf1-follow') ?? '[]'); } catch { /* sin storage */ }
    return new Set([...followed, ...(me?.team_id ? [me.team_id] : [])]);
  }, [me?.team_id]);
  const b = base.data;
  const startMs = new Date(sim.starts_at).getTime(), endMs = new Date(sim.ends_at).getTime();
  const instant = endMs - startMs < 30000;
  const t = instant ? Infinity : now - startMs - BROADCAST_DELAY_MS; // tiempo de sesión
  const phase = sim.status === 'anulada' ? 'anulada' : now < startMs ? 'pre' : now < endMs + BROADCAST_DELAY_MS && !instant ? 'live' : 'post';
  const reds = redPeriods(feed.events, t);
  const redKey = reds.map((r) => `${r.a}-${r.open ? Math.floor(r.b / 1000) : r.b}`).join(',');
  const segs = useMemo(() => withReds(segments(sim), reds), [sim.id, redKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const redNow = reds.find((r) => r.open || (t >= r.a && t < r.b)) ?? null;
  // Tiempo de reloj detenido entre dos momentos (por banderas rojas)
  const pausedBetween = (from, to) => reds.reduce((acc, r) => acc + Math.max(0, Math.min(r.b, to) - Math.max(r.a, from)), 0);
  const cur = segs.find((s) => t < s.flag) ?? segs[segs.length - 1];
  const label = isTest ? 'Test de pretemporada' : SESSION_LABEL[sim.session] ?? sim.session;
  const [copied, setCopied] = useState('');
  const sectorsOn = useFlag('sector_times');
  const dashOn = useFlag('race_dashboard');
  const setupsOn = useFlag('setups');
  const myDrivers = me?.team_id && ['jefe', 'admin'].includes(me.role) ? sim.input.drivers.filter((d) => d.team_id === me.team_id).map((d) => ({ id: d.id, name: d.name })) : [];
  const [setupOpen, setSetupOpen] = useState(false);
  const [picked, setPicked] = useState(null);
  const pick = (id) => setPicked((p) => (p === id ? null : id));

  // Volver a pedir los resultados oficiales cuando termina
  useEffect(() => {
    if (phase !== 'post' || extra.data?.results?.length) return undefined;
    const id = setTimeout(() => extra.reload(), 15000);
    return () => clearTimeout(id);
  }, [phase, extra.data]);

  const info = useMemo(() => {
    if (!b) return {};
    const season = b.season[sim.races.season_id];
    return Object.fromEntries(sim.input.drivers.map((d) => {
      const team = teamIn(b.team[d.team_id], season?.number);
      return [d.id, { ...d, team, color: team?.color_primary ?? '#888' }];
    }));
  }, [b, sim.id]);

  const shown = feed.events.filter((e) => phase === 'post' || e.t <= t);
  const laps = useMemo(() => [...feed.laps.values()].filter((r) => phase === 'post' || r.total_ms <= t), [feed.laps, t, phase]);
  const eliminated = new Set(shown.filter((e) => e.kind === 'session' && e.drivers?.length).flatMap((e) => e.drivers));
  const crashed = new Set(shown.filter((e) => e.kind === 'red' || e.kind === 'crash' || e.kind === 'dnf').flatMap((e) => e.drivers ?? []));

  // Tabla de la tanda actual
  const rows = useMemo(() => {
    const seg = cur?.name;
    const by = new Map(sim.input.drivers.map((d) => [d.id, { id: d.id, best: null, last: null, laps: 0, tyre: null }]));
    for (const r of laps) {
      if (seg !== 'FP' && r.segment !== seg) continue;
      const x = by.get(r.driver_id); if (!x) continue;
      x.laps += 1; x.last = r;
      if (!r.deleted && r.lap_ms && (x.best === null || r.lap_ms < x.best)) { x.best = r.lap_ms; x.tyre = r.tyre; }
    }
    const inSeg = [...by.values()].filter((x) => !(seg !== 'FP' && eliminated.has(x.id) && !laps.some((r) => r.driver_id === x.id && r.segment === seg)));
    return inSeg.sort((a, c) => (a.best ?? 9e9) - (c.best ?? 9e9) || a.id - c.id);
  }, [laps, cur?.name, eliminated.size]);
  const out = [...eliminated].filter((id) => !rows.some((r) => r.id === id));
  const top = rows[0]?.best;

  // Reloj: "cuánto falta" o "cuánto va" (se recuerda la elección)
  const [clockMode, setClockMode] = useState(() => { try { return localStorage.getItem('cmsf1-clock') ?? 'left'; } catch { return 'left'; } });
  const flipClock = () => { const n = clockMode === 'left' ? 'elapsed' : 'left'; setClockMode(n); try { localStorage.setItem('cmsf1-clock', n); } catch { /* sin storage */ } };
  const elapsed = phase === 'live' && cur ? Math.max(0, t - cur.start - pausedBetween(cur.start, t)) : 0;
  // OUT LAP / IN LAP de cada piloto en este momento (la vuelta rápida no lleva etiqueta)
  const byDriverLaps = useMemo(() => lapsByDriver(feed.laps), [feed.laps]);
  const tSec = Math.floor(t / 1000);
  const lapKind = useMemo(() => {
    if (phase !== 'live') return {};
    const out = {};
    for (const d of sim.input.drivers) {
      const at = locate(buildSchedule(byDriverLaps.get(d.id) ?? [], sim.input.circuit.base_lap_ms, d.id), t);
      if (at?.kind === 'out' || at?.kind === 'in') out[d.id] = at.kind;
    }
    return out;
  }, [byDriverLaps, tSec, phase]); // eslint-disable-line react-hooks/exhaustive-deps
  if (base.error) return <div className="wrap section"><ErrorBox error={base.error} /></div>;
  if (!b) return <div className="wrap section"><Loading rows={8} /></div>;

  const official = extra.data?.results ?? [];
  const items = shown.map((e) => ({ type: 'event', e: { ...e, lap: e.lap || '' }, seq: e.seq, key: 'e' + e.seq }));
  const resultText = official.length ? `🏁 *Resultado · ${label}*\n` + official.slice(0, 10).map((r) => `${r.pos}. ${info[r.driver_id]?.name} ${fmtMs(r.q3_ms ?? r.q2_ms ?? r.q1_ms ?? r.best_ms)}`).join('\n') : '';
  const text = () => buildText(isTest ? sim.races.name : `${sim.races.name} · ${label}`, [...items, ...(resultText ? [{ type: 'summary', text: resultText }] : [])]).replace(/\*V\* · /g, '');
  const copy = async () => { try { await navigator.clipboard.writeText(text()); setCopied('ok'); setTimeout(() => setCopied(''), 2000); } catch { setCopied('error'); } };

  const remaining = phase === 'live' && cur ? (t < cur.start ? cur.start - t : Math.max(0, cur.end - t - pausedBetween(t, cur.end))) : 0;
  const clockLabel = phase !== 'live' || !cur ? '' : redNow ? '🟥 Bandera roja · reloj detenido' : t < cur.start ? `Arranca la ${cur.name} en` : t < cur.end ? `${cur.name === 'FP' ? 'Termina en' : `${cur.name} · quedan`}` : 'Bandera a cuadros: últimas vueltas';

  return (
    <div className="live">
      <header className="live-head">
        <div className="wrap">
          <div>
            <p className="kicker">{isTest ? b.season[extra.data.test.season_id]?.name : <>{b.season[sim.races.season_id]?.name} · Ronda {sim.races.round}</>}{extra.data?.circuit ? ` · ${extra.data.circuit.name}` : ''}</p>
            <h1 className="h1" data-title={`${label} · ${isTest ? extra.data?.test?.name ?? '' : sim.races.name}`}>{label}</h1>
            <p className="kicker" style={{ margin: 0 }}>{isTest ? extra.data.test.name : sim.races.name}</p>
          </div>
          {phase === 'live' && <span className="live-pill"><span className="live-dot on" aria-hidden="true" />En vivo</span>}
          {phase === 'post' && <span className="tag">Terminada</span>}
          {dashOn && phase !== 'anulada' && <Link className="btn small dark" to={`/dashboard/${sim.id}`}>Dashboard en vivo</Link>}
        </div>
      </header>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        {phase === 'anulada' && <div className="msg err">Esta sesión se anuló: {sim.cancel_reason}</div>}
        {phase === 'pre' && (
          <div className="panel pad" style={{ marginBottom: 16 }}>
            <p className="kicker">Empieza en</p>
            <Countdown to={sim.starts_at} />
            <p className="muted" style={{ marginTop: 12 }}>Sesión ya simulada y sellada: <span className="code hash">{sim.input_hash}</span></p>
          </div>
        )}
        {phase === 'pre' && extra.data && <SessionMap sim={sim} circuit={extra.data.circuit} info={info} laps={NO_LAPS} offset={feed.offset} live={false} highlight={highlight} />}
        {phase !== 'pre' && phase !== 'anulada' && (
          <div className="grid side">
            <div>
              {extra.data && <SessionMap sim={sim} circuit={extra.data.circuit} info={info} laps={feed.laps} offset={feed.offset} live={phase === 'live'} highlight={highlight} events={feed.events} />}
              {phase === 'live' && (
                <div className="session-clock">
                  <span>{t >= (cur?.start ?? 0) && t < (cur?.end ?? 0) && clockMode === 'elapsed' ? `${cur.name === 'FP' ? 'Transcurrido' : `${cur.name} · van`}` : clockLabel}</span>
                  {t < (cur?.end ?? 0) && (
                    <button type="button" className="clock-flip" onClick={flipClock} title={clockMode === 'left' ? 'Ver cuánto va' : 'Ver cuánto falta'} aria-label={clockMode === 'left' ? 'Mostrar tiempo transcurrido' : 'Mostrar tiempo que falta'}>
                      <b>{mmss(clockMode === 'elapsed' && t >= cur.start ? elapsed : remaining)}</b><small>{clockMode === 'elapsed' && t >= cur.start ? 'transcurrido' : 'falta'} ⇄</small>
                    </button>
                  )}
                  {segs.length > 1 && <span className="segs">{segs.map((s) => <i key={s.name} className={s.name === cur?.name ? 'on' : t > s.flag ? 'done' : ''}>{s.name}</i>)}</span>}
                </div>
              )}
              {phase === 'live' && feed.weather?.length > 0 && <StatusStrip events={feed.events} weather={feed.weather} t={t} isRace={false} clock={mmss(Math.max(0, t))} />}
              {phase === 'live' && <BossPanel sim={sim} info={info} />}
              {setupsOn && myDrivers.length > 0 && sim.session.startsWith('practica') && phase !== 'post' && phase !== 'anulada' && (
                <section className="panel pad" style={{ marginBottom: 16 }} aria-labelledby="setup-h">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <h2 id="setup-h" className="h3" style={{ margin: 0 }}>Setup de tus autos</h2>
                    <button type="button" className="btn small ghost" onClick={() => setSetupOpen(!setupOpen)} aria-expanded={setupOpen}>{setupOpen ? 'Cerrar' : 'Ajustar setup'}</button>
                  </div>
                  {setupOpen && <>
                    <p className="faint" style={{ fontSize: '0.85rem' }}>Lo que guardes vale para las próximas sesiones del fin de semana (esta ya largó con el setup anterior). Se congela al arrancar la clasificación.</p>
                    <SetupEditor raceId={sim.race_id} drivers={myDrivers} circuit={extra.data?.circuit} compact />
                  </>}
                </section>
              )}
              <section className="session-feed">
              <h2 className="h2">Minuto a minuto</h2>
              <div className="btn-row wa-tools" style={{ margin: '8px 0' }}>
                <button className="btn small" onClick={copy}>{copied === 'ok' ? 'Copiado' : 'Copiar'}</button>
                <a className="btn small ghost" href={waLink(text())} target="_blank" rel="noreferrer">Compartir en WhatsApp</a>
              </div>
              <ol className="feed">
                {[...shown].reverse().map((e) => (
                  <li key={e.seq} className={'k-' + e.kind}><span className="lap">{mmss(e.t)}</span><span>{e.text}</span></li>
                ))}
              </ol>
            </section>
            </div>
            <section className="session-table" aria-label="Tiempos">
              <h2 className="h2">Tiempos</h2>
                {phase === 'post' && official.length ? (
                  <ResultsTable official={official} info={info} quali={sim.session.startsWith('clasificacion')} onPick={sectorsOn ? pick : null} picked={picked}
                    detail={(id) => <SectorPanel driverId={id} info={info} laps={feed.laps} circuit={extra.data?.circuit} t={t} onClose={() => setPicked(null)} />} />
                ) : (
                  <ol className="timing">
                    {rows.map((r, i) => {
                      const danger = cur?.keep && i >= cur.keep;
                      return [
                        <li key={r.id} className={(danger ? 'danger ' : '') + (crashed.has(r.id) ? 'out' : '') + (sectorsOn ? ' pickable' : '') + (picked === r.id ? ' picked' : '')} style={{ '--team': info[r.id]?.color }}
                          {...(sectorsOn ? { onClick: () => pick(r.id), role: 'button', tabIndex: 0, onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(r.id); } }, title: 'Ver tiempos de sector' } : {})}>
                          <span className="p">{i + 1}</span><span className="bar" />
                          <span className="n"><Name name={info[r.id]?.name} />{lapKind[r.id] && <em className={'lapkind ' + lapKind[r.id]}>{lapKind[r.id] === 'out' ? 'OUT LAP' : 'IN LAP'}</em>}<small>{info[r.id]?.team?.name}</small></span>
                          <span className="tm">{r.best ? fmtMs(r.best) : '—'}</span>
                          <span className="g">{r.best && top && i > 0 ? `+${((r.best - top) / 1000).toFixed(3)}` : ''}</span>
                          <span className="l" title="Vueltas">{r.laps}</span>
                          {r.tyre && <span className="ty" style={{ borderColor: TYRE[r.tyre]?.color }}>{TYRE[r.tyre]?.short}</span>}
                        </li>,
                        sectorsOn && picked === r.id && <li key={'sec' + r.id} className="sector-row"><div className="sector-wrap"><SectorPanel driverId={r.id} info={info} laps={feed.laps} circuit={extra.data?.circuit} t={t} onClose={() => setPicked(null)} /></div></li>,
                      ];
                    })}
                    {out.map((id) => (
                      <li key={id} className="elim" style={{ '--team': info[id]?.color }}>
                        <span className="p" /><span className="bar" /><span className="n"><Name name={info[id]?.name} /><small>Eliminado</small></span>
                      </li>
                    ))}
                  </ol>
                )}
                {sectorsOn && !picked && phase !== 'pre' && <p className="faint" style={{ fontSize: '0.85rem' }}>Tocá un piloto para ver sus tiempos de sector.</p>}
                {cur?.keep > 0 && phase === 'live' && <p className="faint" style={{ fontSize: '0.85rem' }}>En rojo: zona de eliminación de la {cur.name}.</p>}
            </section>
          </div>
        )}
        <p className="faint" style={{ marginTop: 20 }}>¿Querés comprobar que no se tocó? <Link to={`/verificar?sim=${sim.id}`}>Verificar sesión</Link>.</p>
        {phase === 'post' && <TyreSets simId={sim.id} info={info} />}
        <SessionChat raceId={sim.race_id} session={sim.session} />
      </div>
    </div>
  );
}

function ResultsTable({ official, info, quali, onPick, picked, detail }) {
  return (
    <div className="table-scroll">
      <table className="tower">
        <thead><tr><th scope="col"><span className="sr-only">Posición</span></th><th scope="col">Piloto</th>
          {quali ? <><th className="num">Q1</th><th className="num hide-sm">Q2</th><th className="num">Q3</th></> : <><th className="num">Mejor vuelta</th><th className="num">Vueltas</th></>}</tr></thead>
        <tbody>
          {official.map((q) => [
            <tr key={q.driver_id} className={onPick ? 'pickable' + (picked === q.driver_id ? ' picked' : '') : ''} {...(onPick ? { onClick: () => onPick(q.driver_id), tabIndex: 0, onKeyDown: (e) => { if (e.key === 'Enter') onPick(q.driver_id); }, title: 'Ver tiempos de sector' } : {})}>
              <td style={{ width: 46 }}><span className={'pos' + (q.pos === 1 ? ' p1' : '')}>{q.pos}</span></td>
              <td><div className="who"><span className="stripe" style={{ '--team': info[q.driver_id]?.color }} /><span><Name name={info[q.driver_id]?.name} /></span></div></td>
              {quali ? <><td className="num">{fmtMs(q.q1_ms)}</td><td className="num hide-sm">{q.q2_ms ? fmtMs(q.q2_ms) : ''}</td><td className="num">{q.q3_ms ? fmtMs(q.q3_ms) : ''}</td></>
                : <><td className="num">{fmtMs(q.best_ms)}</td><td className="num">{q.laps}</td></>}
            </tr>,
            onPick && picked === q.driver_id && detail && <tr key={'sec' + q.driver_id} className="sector-row"><td colSpan={quali ? 5 : 4}><div className="sector-wrap">{detail(q.driver_id)}</div></td></tr>,
          ])}
        </tbody>
      </table>
    </div>
  );
}
