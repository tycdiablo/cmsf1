import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtDateTime } from '../lib/format';
import { poll } from '../lib/poll';
import { useEnduroLive, useEnduroRaces, useEnduroTrack, useEnduroWall, useEntries } from '../lib/enduro';
import { CIRCUITS, CLASSES, RULES, TYRES, clock, lapText } from '../sim/endurance';
import { PageHead, Loading, ErrorBox, Empty } from '../components/ui';
import EnduroMap from '../components/EnduroMap';
import EnduroWall from '../components/EnduroWall';
import LineChart from '../components/LineChart';
import '../enduro.css';

const useTick = (ms) => { const [, set] = useState(0); useEffect(() => { const i = setInterval(() => { if (!document.hidden) set((n) => n + 1); }, ms); return () => clearInterval(i); }, [ms]); };
const left = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)), d = Math.floor(s / 86400); return `${d ? `${d} d ` : ''}${String(Math.floor(s / 3600) % 24).padStart(2, '0')}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
const hhmm = (h) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor((h % 1) * 60)).padStart(2, '0')}`;
const Cls = ({ k }) => <span className="en-cls" style={{ background: CLASSES[k].color }}>{CLASSES[k].short}</span>;
const tyre = (ty, k) => (CLASSES[k].slicks.length === 1 && ty === 'M' ? 'Seco' : TYRES[ty]);
const secs = (s) => (s >= 100 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : s.toFixed(1).replace('.', ','));
const LABEL = { programada: 'Por correrse', en_vivo: 'En vivo', terminada: 'Terminada', cancelada: 'Cancelada' };

function Claim({ onDone }) {
  const [code, setCode] = useState(''), [msg, setMsg] = useState(null);
  const go = async (e) => { e.preventDefault(); const { data, error } = await supabase.rpc('endurance_claim', { p_code: code }); setMsg(error ? { err: 1, t: error.message } : { t: `Listo: manejás el #${data.num} ${data.team}.` }); if (!error) { setCode(''); onDone?.(); } };
  return <form className="en-claim" onSubmit={go}><label htmlFor="en-code">¿Te pasaron el código de un auto?</label><input id="en-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCD2345" maxLength={12} autoComplete="off" /><button className="btn small" disabled={code.trim().length < 6}>Usar código</button>{msg && <span className={`msg ${msg.err ? 'err' : 'ok'}`} role="status">{msg.t}</span>}</form>;
}

function Card({ race }) {
  const t = useEnduroTrack(race.circuit), C = CIRCUITS[race.circuit]; useTick(1000);
  const ms = race.starts_at ? new Date(race.starts_at) - Date.now() : null;
  return (
    <Link to={`/resistencia/${race.slug}`} className="panel pad en-card">
      {t.data && <svg viewBox={`-20 -20 ${t.data.w + 40} ${t.data.h + 40}`} aria-hidden="true"><path d={t.data.d} /></svg>}
      <div><span className={`en-tag ${race.status}`}>{LABEL[race.status]}{race.hidden ? ' · oculta' : ''}</span><h2 className="h2">{race.name}</h2><p className="muted">{C.full} · {String(C.km).replace('.', ',')} km</p><p>{fmtDateTime(race.starts_at)} · {Number(race.hours) === 1 ? '1 hora' : `${Number(race.hours)} horas`}</p>{race.status === 'programada' && ms > 0 && <p className="en-count tnum">{left(ms)}</p>}</div>
    </Link>
  );
}

export default function Endurance() {
  const q = useEnduroRaces();
  return (
    <>
      <PageHead title="Resistencia"><p className="lede">Carreras de 24 horas en tiempo real: Daytona, Le Mans y Nürburgring. Turnos de manejo, paradas, noche, lluvia, Safety Car y roturas, con la estrategia de cada equipo en vivo.</p></PageHead>
      <div className="wrap section enduro">
        <ErrorBox error={q.error} />{q.loading && <Loading />}
        <div className="en-cards">{q.data?.map((r) => <Card key={r.id} race={r} />)}</div>
        <section className="panel pad"><h2 className="h3">Cómo se corre</h2>
          <ul className="en-rules">
            <li>Dura 24 horas de verdad. Cada auto tiene de 2 a 6 pilotos que se turnan. Gana cada categoría el que da más vueltas.</li>
            <li>Nadie puede manejar más de 4 horas cada 6 (3 en Nürburgring) ni más de 14 en total. El que se pasa del límite se baja sí o sí.</li>
            <li>El jefe pide paradas, elige gomas, piloto, nafta y ritmo. Si no está, el automático sigue su plan: no hace falta quedarse despierto.</li>
            <li>Un problema mecánico no siempre es abandono: el auto puede ir al garaje, perder vueltas y volver.</li>
            <li>Para clasificar hay que ver la bandera a cuadros y completar el 70 % de las vueltas del ganador de la categoría.</li>
            <li>Es un campeonato aparte: no suma puntos, plata, valoraciones ni desgaste a la F1.</li>
          </ul>
        </section>
      </div>
    </>
  );
}

function Before({ race, entries, track }) {
  const C = CIRCUITS[race.circuit]; useTick(1000);
  const ms = race.starts_at ? new Date(race.starts_at) - Date.now() : null, used = Object.keys(CLASSES).filter((k) => !entries.length || entries.some((e) => e.cls === k)), grid = new Map((race.grid ?? []).map(([id, l], i) => [id, [i + 1, l]]));
  const list = race.grid ? [...entries].sort((a, b) => (grid.get(a.id)?.[0] ?? 99) - (grid.get(b.id)?.[0] ?? 99)) : entries;
  return (
    <>
      <div className="en-two">
        <div className="panel en-mapbox">{track && <EnduroMap track={track} />}</div>
        <div className="en-side">
          <section className="panel pad"><p className="muted" style={{ margin: 0 }}>{race.starts_at ? fmtDateTime(race.starts_at) : 'Fecha a confirmar'}</p>{ms > 0 && <p className="en-count big tnum">{left(ms)}</p>}{race.notes && <p>{race.notes}</p>}
            <dl className="en-facts"><div><dt>Vuelta</dt><dd>{String(C.km).replace('.', ',')} km</dd></div><div><dt>Curvas</dt><dd>{C.turns}</dd></div><div><dt>Hora local de largada</dt><dd>{hhmm(C.start)}</dd></div><div><dt>Noche</dt><dd>{hhmm(C.sunset)} a {hhmm(C.sunrise)}</dd></div><div><dt>Temperatura</dt><dd>{C.temp[0]} a {C.temp[1]} °C</dd></div><div><dt>Chance de lluvia</dt><dd>{race.rain ?? C.rain} %</dd></div></dl></section>
          <section className="panel pad"><h2 className="h3">Reglas de esta carrera</h2><p>{RULES[C.rules]}</p><p className="muted">{C.minStop ? 'La nafta, las gomas y el cambio de piloto se hacen a la vez, pero hay un tiempo mínimo de parada.' : C.parallel ? 'En la parada se carga nafta y se cambian gomas y piloto a la vez.' : 'Primero la nafta y recién después las gomas: por eso conviene hacerlas durar varios tanques.'}</p></section>
        </div>
      </div>
      <section className="panel pad"><h2 className="h3">Categorías</h2><p className="muted">Tiempos estimados de ritmo de carrera.</p><div className="table-scroll"><table className="lt-table"><thead><tr><th>Categoría</th><th>Vuelta</th><th>Tanque</th><th>Duración del tanque</th></tr></thead><tbody>{used.map((k) => { const l = Number(race.over?.[k]?.lap) || C.lap[k], n = Number(race.over?.[k]?.tank) || C.tank[k]; return <tr key={k}><td><Cls k={k} /> {CLASSES[k].name}</td><td className="tnum">{lapText(l)}</td><td>{n} vueltas</td><td>{Math.round((l * n) / 60)} min</td></tr>; })}</tbody></table></div></section>
      <section className="panel pad"><h2 className="h3">{race.grid ? 'Grilla de largada' : 'Inscriptos'}</h2>
        {!entries.length ? <Empty title="Todavía no hay autos confirmados">Los equipos y pilotos se cargan antes de la largada.</Empty> : <div className="table-scroll"><table className="lt-table"><thead><tr>{race.grid && <th>Pos</th>}<th>N.º</th><th>Equipo</th><th>Cat.</th><th>Pilotos</th>{race.grid && <th>Clasificación</th>}</tr></thead><tbody>{list.map((e) => <tr key={e.id}>{race.grid && <td>{grid.get(e.id)?.[0]}</td>}<td><b>{e.num}</b></td><td><i className="en-dot" style={{ background: e.color }} />{e.team}{e.car ? <span className="muted"> · {e.car}</span> : null}</td><td><Cls k={e.cls} /></td><td className="wrapok">{e.drivers.map((d) => d.n).join(', ') || <span className="faint">A confirmar</span>}</td>{race.grid && <td className="tnum">{lapText(grid.get(e.id)?.[1])}</td>}</tr>)}</tbody></table></div>}
      </section>
    </>
  );
}

const WET = (m) => (m > 0.6 ? 'Muy mojada' : m > 0.25 ? 'Mojada' : m > 0.08 ? 'Húmeda' : 'Seca');

function CarDetail({ race, entry, car, onClose }) {
  const q = useQuery(`enduro:laps:${race.id}:${entry.id}`, () => supabase.from('endurance_laps').select('lap, ms, d, ty').eq('race_id', race.id).eq('car', entry.id).order('lap').limit(1000).then(must));
  const laps = q.data ?? [], res = race.results?.find((r) => r.id === entry.id);
  const per = entry.drivers.map((d, i) => { const l = laps.filter((x) => x.d === i), best = l.length ? Math.min(...l.map((x) => x.ms)) : null; return { n: d.n, laps: l.length, best, time: res ? res.dr[i] : l.reduce((a, x) => a + x.ms, 0) / 1000 }; });
  const ref = laps.length ? [...laps].sort((a, b) => a.ms - b.ms)[Math.floor(laps.length / 2)].ms : 0;
  return (
    <section className="panel pad en-detail" style={{ '--team': entry.color }}>
      <button className="btn small ghost en-x" onClick={onClose}>Cerrar</button>
      <h3 className="h3">#{entry.num} {entry.team} <Cls k={entry.cls} /></h3>
      <p className="muted">{entry.car ? `${entry.car} · ` : ''}{car?.s === 'run' ? `Maneja ${entry.drivers[car.d]?.n ?? 'Piloto 1'} · goma ${tyre(car.ty, entry.cls).toLowerCase()} · ${car.sl} vueltas desde la parada` : car?.w ? `Motivo: ${car.w}` : ''}{car ? ` · ${car.n} paradas · mejor vuelta ${lapText(car.b)}` : ''}</p>
      {q.loading ? <Loading rows={3} /> : (
        <>
          <div className="table-scroll"><table className="lt-table"><thead><tr><th>Piloto</th><th>Vueltas</th><th>Al volante</th><th>Mejor vuelta</th></tr></thead><tbody>{per.map((p) => <tr key={p.n}><td>{p.n}</td><td className="tnum">{p.laps}</td><td className="tnum">{Math.floor(p.time / 3600)} h {String(Math.floor(p.time / 60) % 60).padStart(2, '0')}</td><td className="tnum">{lapText(p.best && p.best / 1000)}</td></tr>)}</tbody></table></div>
          {laps.length > 3 && <LineChart title="Tiempo de cada vuelta" height={200} xLabel="Vuelta" yFmt={(y) => lapText(y).slice(0, -4)} yMax={(ref / 1000) * 1.35} series={[{ key: 'v', label: 'Vuelta', color: '#e10600', points: laps.filter((l) => l.ms < ref * 1.35).map((l) => ({ x: l.lap, y: l.ms / 1000 })) }]} />}
        </>
      )}
    </section>
  );
}

function LiveView({ race, entries, track }) {
  const { session } = useAuth(), live = useEnduroLive(race), done = race.status === 'terminada' || live.snap?.done, wall = useEnduroWall(race.id, !!session && !done);
  const [filter, setFilter] = useState(null), [pick, setPick] = useState(null), [kind, setKind] = useState('main');
  useTick(1000);
  const C = CIRCUITS[race.circuit], byId = useMemo(() => Object.fromEntries(entries.map((e) => [e.id, e])), [entries]), s = live.snap, now = Math.floor(live.now()), dur = Number(race.hours) * 3600;
  if (!s) return live.ready ? <Empty title="La carrera está por arrancar">En un rato aparecen los autos.</Empty> : <Loading rows={8} />;
  const classes = Object.keys(CLASSES).filter((k) => entries.some((e) => e.cls === k)), cars = s.cars.filter((c) => byId[c.id]);
  // Orden: el del motor. Diferencia: con el de adelante de la lista que se ve
  const lapOf = (c) => Number(race.over?.[byId[c.id].cls]?.lap) || C.lap[byId[c.id].cls], shown = cars.filter((c) => !filter || byId[c.id].cls === filter), first = shown[0];
  const gap = (a, c) => { if (!a || a === c) return ''; if (a.f && c.f && Math.floor(a.p) === Math.floor(c.p)) return `+${secs(c.f - a.f)}`; const d = a.p - c.p; return d >= 1 ? `+${Math.floor(d)} ${Math.floor(d) === 1 ? 'vuelta' : 'vueltas'}` : `+${secs(d * lapOf(c))}`; };
  const cp = {}, rank = new Map(cars.map((c) => { const k = byId[c.id].cls; if (!['out', 'nc'].includes(c.s)) cp[k] = (cp[k] ?? 0) + 1; return [c.id, cp[k]]; }));
  const wet = s.wet.reduce((a, b) => a + b, 0) / s.wet.length, ev = live.events.filter((e) => e.t <= now + 1 && (kind === 'all' || (kind === 'mine' ? pick && e.cars?.includes(pick) : e.lvl >= 2)));
  const status = done ? ['fin', '🏁 Terminó'] : s.over ? ['fin', '🏁 Última vuelta'] : s.flag ? ['sc', s.flag.end ? '🟡 SC: se va en esta vuelta' : s.flag.open ? '🟡 Safety Car · boxes abiertos' : '🟡 Safety Car · boxes cerrados'] : s.zones.length ? ['sc', C.rules === 'code60' ? `🟣 Code 60 en ${s.zones.length === C.zones ? 'todo el circuito' : `sector ${s.zones.map((z) => z + 1).join(', ')}`}` : `🐢 Zona lenta: sector ${s.zones.map((z) => z + 1).join(', ')}`] : ['ok', '🟢 Pista libre'];
  const mine = (wall.cars ?? []).filter((c) => byId[c.id]);
  const winners = done && classes.map((k) => cars.find((c) => byId[c.id].cls === k && c.s === 'fin')).filter(Boolean);
  return (
    <>
      <div className="panel en-head">
        <div><span>{done ? 'Duración' : 'Falta'}</span><b className="tnum">{clock(done ? s.h : Math.max(0, dur - now))}</b></div>
        <div className={`en-flag ${status[0]}`}>{status[1]}</div>
        <div><span>Hora del circuito</span><b className="tnum">{s.nt > 0.5 ? '🌙' : '☀️'} {hhmm(s.hour)}</b></div>
        <div><span>Aire / pista</span><b className="tnum">{s.air}° / {s.track}°</b></div>
        <div><span>Pista</span><b>{Math.max(...s.rain) > 0.05 ? '🌧️ ' : ''}{WET(wet)}{s.wet.length > 1 && Math.max(...s.wet) - Math.min(...s.wet) > 0.2 ? ' por partes' : ''}</b></div>
        {!done && <div className="en-fc"><span>Lluvia en las próximas 3 h</span><div role="img" aria-label={`Chance de lluvia cada 20 minutos: ${s.fc.join(', ')} por ciento`}>{s.fc.map((x, i) => <i key={i} title={`En ${i * 20} min: ${x} %`}><em style={{ height: `${x}%` }} /></i>)}</div></div>}
      </div>
      {winners?.length > 0 && <div className="en-podium">{winners.map((c) => { const e = byId[c.id]; return <div key={c.id} className="panel pad" style={{ '--team': e.color }}><Cls k={e.cls} /><h3 className="h3">🏆 #{e.num} {e.team}</h3><p>{e.drivers.map((d) => d.n).join(', ')}</p><p className="muted">{Math.floor(c.p)} vueltas · {Math.round(Math.floor(c.p) * C.km).toLocaleString('es-AR')} km · {c.n} paradas</p></div>; })}</div>}
      <div className="seg en-filter"><button className={!filter ? 'on' : ''} onClick={() => setFilter(null)}>Todos</button>{classes.map((k) => <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{CLASSES[k].name}</button>)}</div>
      <div className="en-main">
        <section className="panel en-tower"><table><thead><tr><th>Pos</th><th>Auto</th><th className="r">Vueltas</th><th className="r">Diferencia</th><th className="r hide">Última</th><th className="r hide">Goma</th><th className="r hide">Par.</th></tr></thead><tbody>
          {shown.map((c, i) => { const e = byId[c.id], out = ['out', 'nc'].includes(c.s); return (
            <tr key={c.id} className={`${out ? 'out' : ''}${pick === c.id ? ' picked' : ''}`} onClick={() => setPick(pick === c.id ? null : c.id)}>
              <td className="tnum">{out ? '—' : i + 1}{!filter && !out && <small style={{ color: 'var(--muted)' }}>{rank.get(c.id)}.º</small>}</td>
              <td><button type="button" className="en-name" aria-pressed={pick === c.id}><i style={{ background: CLASSES[e.cls].color }} /><b>#{e.num} {e.team}</b><small>{c.s === 'pit' ? '🛞 En boxes' : c.s === 'gar' ? `🔧 Garaje: ${c.w ?? 'reparación'}` : c.s === 'out' ? `Abandonó: ${c.w}` : c.s === 'nc' ? 'No clasificado' : <>{CLASSES[e.cls].short} · {e.drivers[c.d]?.n ?? 'Piloto 1'}{c.lm ? ' · ⚠️ despacio' : ''}</>}</small></button></td>
              <td className="r tnum">{Math.max(0, Math.floor(c.p))}</td><td className="r tnum">{out ? '' : i ? gap(first, c) : 'Líder'}</td><td className="r tnum hide">{lapText(c.l)}</td><td className="r hide">{tyre(c.ty, e.cls)} · {c.sl}</td><td className="r tnum hide">{c.n}</td>
            </tr>); })}</tbody></table></section>
        <div className="en-side">
          <div className="panel en-mapbox">{track && <EnduroMap track={track} live={done ? null : live} entries={entries} picked={pick} onPick={setPick} filter={filter} wet={s.wet} slow={s.zones} flag={s.flag} night={s.nt} />}</div>
          {pick && byId[pick] && <CarDetail key={pick} race={race} entry={byId[pick]} car={cars.find((c) => c.id === pick)} onClose={() => setPick(null)} />}
          {mine.map((m) => <EnduroWall key={m.id} entry={byId[m.id]} circuit={race.circuit} data={m} started now={now} reload={wall.reload} />)}
          <section className="panel pad"><div className="en-evhead"><h2 className="h3">Lo que pasa</h2><div className="seg"><button className={kind === 'main' ? 'on' : ''} onClick={() => setKind('main')}>Lo importante</button><button className={kind === 'all' ? 'on' : ''} onClick={() => setKind('all')}>Todo</button>{pick && <button className={kind === 'mine' ? 'on' : ''} onClick={() => setKind('mine')}>#{byId[pick]?.num}</button>}</div></div>
            <ul className="en-events">{ev.slice(0, 120).map((e) => <li key={e.seq} className={`l${e.lvl}`}><span className="tnum">{clock(e.t)}</span><p>{e.text}</p></li>)}{!ev.length && <li><p className="muted">Todavía nada.</p></li>}</ul></section>
          {Object.keys(s.best).length > 0 && <section className="panel pad"><h2 className="h3">Vuelta rápida</h2><ul className="en-log">{classes.filter((k) => s.best[k]).map((k) => { const [id, l, d] = s.best[k], e = byId[id]; return <li key={k}><Cls k={k} /> <b className="tnum">{lapText(l)}</b> · #{e?.num} {e?.drivers[d]?.n ?? e?.team}</li>; })}</ul></section>}
        </div>
      </div>
      {session && !done && !mine.length && <Claim onDone={wall.reload} />}
    </>
  );
}

function PreWall({ race, entries }) {
  const { session } = useAuth(), wall = useEnduroWall(race.id, !!session);
  if (!session || !entries.length) return null;
  const mine = (wall.cars ?? []).filter((c) => entries.some((e) => e.id === c.id));
  return <>{mine.length > 0 && <div className="en-two">{mine.map((m) => <EnduroWall key={m.id} entry={entries.find((e) => e.id === m.id)} circuit={race.circuit} data={m} started={false} now={0} reload={wall.reload} />)}</div>}<Claim onDone={wall.reload} /></>;
}

export function EnduranceRace() {
  const { slug } = useParams(), q = useEnduroRaces(), race = q.data?.find((r) => r.slug === slug), en = useEntries(race?.id), track = useEnduroTrack(race?.circuit);
  const start = race?.starts_at ? new Date(race.starts_at).getTime() : null, soon = race?.status === 'programada' && start && start - Date.now() < 11 * 60000;
  useTick(4000);
  // Cerca de la largada (y mientras corre) se fija si cambió el estado: una consulta chica cada 30 s
  useEffect(() => { if (!race || !(soon || race.status === 'en_vivo')) return undefined; let first = true; return poll(async () => { if (first) { first = false; return; } await q.refresh(); }, race.status === 'en_vivo' ? 180000 : 30000); }, [race?.id, race?.status, soon]); // eslint-disable-line react-hooks/exhaustive-deps
  if (q.error) return <div className="wrap section"><ErrorBox error={q.error} /></div>;
  if (!q.data || (race && !en.data)) return <div className="wrap section"><ErrorBox error={en.error} /><Loading rows={8} /></div>;
  if (!race) return <div className="wrap section"><Empty title="No existe esa carrera"><Link to="/resistencia">Ver las carreras de resistencia</Link></Empty></div>;
  const running = race.status === 'en_vivo' || race.status === 'terminada' || (race.status === 'programada' && race.grid && start <= Date.now());
  return (
    <>
      <PageHead title={race.name}><p className="lede">{CIRCUITS[race.circuit].full}, {CIRCUITS[race.circuit].country}. {LABEL[race.status]}.</p><p style={{ margin: '8px 0 0' }}><Link to="/resistencia">← Todas las carreras de resistencia</Link></p></PageHead>
      <div className="wrap section enduro">
        <ErrorBox error={track.error} />
        {race.status === 'cancelada' ? <Empty title="Carrera cancelada" /> : running ? <LiveView race={race} entries={en.data} track={track.data} /> : <><Before race={race} entries={en.data} track={track.data} /><PreWall race={race} entries={en.data} /></>}
      </div>
    </>
  );
}
