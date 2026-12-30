import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtDateTime, fmtPts, statusLabel } from '../lib/format';
import { Loading, ErrorBox, Empty, Pos, Stripe, DriverLink } from '../components/ui';
import Countdown from '../components/Countdown';
import { useAuth } from '../lib/auth';
import DriverOfDay from '../components/DriverOfDay';
import ProdeCard from '../components/ProdeCard';
import WeekendSessions from '../components/WeekendSessions';
import ShareImageButton from '../components/ShareImageButton';
import PressLink from '../components/PressLink';

const ST = { dnf: 'Abandono', dns: 'No largó', dsq: 'Descalificado' };

/** Admin: reordenar las posiciones finales (los puntos se recalculan; el premio ya pagado no se toca). */
function AdminRaceOrder({ raceId, session, rows, b, season, onSaved }) {
  const { me } = useAuth();
  const fin = rows.filter((r) => r.status === 'fin' && r.position).sort((x, y) => x.position - y.position);
  const key = `${raceId}:${session}:${fin.map((r) => r.driver_id).join(',')}`;
  const [order, setOrder] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { setOrder(fin.map((r) => r.driver_id)); setMsg(null); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!me || me.role !== 'admin' || fin.length < 2) return null;
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j], next[i]];
    setOrder(next);
  };
  const save = async () => {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('admin_set_race_order', { p_race: raceId, p_session: session, p_order: order });
    setBusy(false);
    if (error) { setMsg({ err: true, t: error.message }); return; }
    setMsg({ t: 'Posiciones actualizadas. Los puntos de la tabla ya se recalculó solo.' });
    onSaved?.();
  };
  return (
    <section className="panel pad" style={{ marginTop: 16 }} aria-labelledby="admin-order-h">
      <h2 id="admin-order-h" className="h3" style={{ marginTop: 0 }}>Cambiar posiciones (admin)</h2>
      <p className="muted">Reordená a los clasificados con las flechas y guardá. Los puntos se recalculan con la escala de la temporada; el premio en plata ya pagado no se toca.</p>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      <ol className="list-admin">
        {order.map((driverId, i) => {
          const r = fin.find((x) => x.driver_id === driverId);
          const t = r ? teamIn(b.team[r.team_id], season.number) : null;
          return (
            <li key={driverId}>
              <span><Pos n={i + 1} /> <Stripe team={t} /> <strong>{b.driver[driverId]?.name ?? `#${driverId}`}</strong> <span className="faint">{t?.name ?? ''}</span></span>
              <span className="btn-row">
                <button type="button" className="btn small ghost" disabled={busy || i === 0} onClick={() => move(i, -1)} aria-label="Subir una posición">▲</button>
                <button type="button" className="btn small ghost" disabled={busy || i === order.length - 1} onClick={() => move(i, 1)} aria-label="Bajar una posición">▼</button>
              </span>
            </li>
          );
        })}
      </ol>
      <div className="btn-row"><button className="btn small" disabled={busy} onClick={save}>{busy ? 'Guardando…' : 'Guardar nuevo orden'}</button></div>
    </section>
  );
}

export default function RaceDetail() {
  const { id } = useParams();
  const base = useBase();
  const q = useQuery(`race:${id}`, async () => {
    const [race, results] = await Promise.all([
      supabase.from('races').select('*').eq('id', id).single().then(must),
      supabase.from('race_results').select('*').eq('race_id', id).order('position', { nullsFirst: false }).then(must),
    ]);
    const sims = await supabase.from('race_sims').select('id, session').eq('race_id', id).eq('status', 'terminada').in('session', ['carrera', 'sprint']).then((r) => r.data ?? []);
    // Temporadas anteriores (Formula Game Companion): clasificación y tiempos de pole y vuelta rápida
    const [quali, info] = results.length && !sims.length ? await Promise.all([
      supabase.from('historic_quali').select('*').eq('race_id', id).order('position').then((r) => r.data ?? []),
      supabase.from('historic_race_info').select('*').eq('race_id', id).maybeSingle().then((r) => r.data),
    ]) : [[], null];
    return { race, results, sims, quali, info };
  }, [id]);
  const [session, setSession] = useState('carrera');

  if (base.error || q.error) return <div className="wrap section"><ErrorBox error={base.error || q.error} /></div>;
  if (!base.data || !q.data) return <div className="wrap section"><Loading rows={8} /></div>;
  const b = base.data;
  const { race, results, quali, info } = q.data;
  const c = b.circuit[race.circuit_id];
  const season = b.season[race.season_id];
  const isQuali = session.startsWith('clasificacion');
  const rows = (isQuali ? quali : results).filter((r) => r.session === session);
  const hasSprint = results.some((r) => r.session === 'sprint');
  const fl = results.find((r) => r.session === 'carrera' && r.fastest_lap);
  const hasGrid = rows.some((r) => r.grid);
  const hasTime = rows.some((r) => r.time_text);
  const tabs = [['carrera', 'Carrera'], ['sprint', 'Sprint'], ['clasificacion', 'Clasificación'], ['clasificacion_sprint', 'Clasif. sprint']]
    .filter(([k]) => k === 'carrera' || (k === 'sprint' ? hasSprint : quali.some((r) => r.session === k)));
  const sessionName = tabs.find(([k]) => k === session)?.[1] ?? 'Carrera';
  const withTime = (t) => (t ? <span className="muted tnum" style={{ fontWeight: 400 }}> · {t}</span> : null);

  return (
    <>
      <header className="page-head wrap">
        <p className="muted" style={{ fontWeight: 700, margin: '0 0 4px' }}>
          <Link to={`/calendario?temporada=${season.id}`}>{season.name}</Link> · Ronda {race.round}
        </p>
        <h1 className="display h1">{race.name}</h1>
        <p className="lede">
          {c ? `${c.name}${c.country ? `, ${c.country}` : ''}` : 'Circuito a confirmar'}
          {race.starts_at && <> · {fmtDateTime(race.starts_at)}</>}
          {' '}<span className={'status ' + race.status}>{statusLabel[race.status]}</span>
        </p>
      </header>

      <div className="wrap section" style={{ paddingTop: 16 }}>
        {race.status === 'programada' && race.starts_at && new Date(race.starts_at) > Date.now() && (
          <div className="soon" style={{ marginBottom: 24 }}>
            <p style={{ fontWeight: 700, margin: '0 0 10px' }}>Largada en</p>
            <Countdown to={race.starts_at} />
            <p style={{ marginTop: 14, color: '#c9c9d6' }}>La carrera se simula en el servidor y se transmite en vivo para todos al mismo tiempo en <Link to="/vivo" style={{ color: '#fff' }}>En vivo</Link>.</p>
          </div>
        )}
        {race.status === 'en_vivo' && <Link className="btn" to="/vivo"><span className="live-dot on" aria-hidden="true" />Ver en vivo</Link>}

        {results.length > 0 && (
          <div className="grid side">
            <div>
              {tabs.length > 1 && (
                <div className="seg" role="tablist" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
                  {tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={session === k} className={session === k ? 'on' : ''} onClick={() => setSession(k)}>{l}</button>)}
                </div>
              )}
              <p style={{ margin: '0 0 10px', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {(() => { const sm = q.data.sims?.find((x) => x.session === session); return sm ? <><Link className="btn small ghost" to={`/telemetria/${sm.id}`}>📈 Telemetría</Link><PressLink simId={sm.id} /></> : null; })()}
                <ShareImageButton label="Compartir resultado como imagen" build={() => ({
                  title: race.name, subtitle: `${sessionName} · ${season.name}`, file: `${race.name}-${session}`,
                  columns: isQuali ? ['Tiempo'] : ['Tiempo', 'Pts'],
                  note: (() => { const f = rows.find((r) => r.fastest_lap); return f ? `⏱️ Vuelta rápida: ${b.driver[f.driver_id]?.name ?? ''}` : null; })(),
                  rows: rows.map((r) => {
                    const t = teamIn(b.team[r.team_id], season.number);
                    return { pos: r.position ?? r.status?.toUpperCase(), name: b.driver[r.driver_id]?.name ?? '?', team: t?.name ?? '', color: t?.color_primary,
                      values: [r.position ? (r.time_text ?? '') : (ST[r.status] ?? ''), ...(isQuali ? [] : [fmtPts(r.points)])], dim: !r.position };
                  }),
                })} />
              </p>
              <div className="table-scroll">
                <table className="tower">
                  <thead><tr><th scope="col"><span className="sr-only">Posición</span></th><th scope="col">Piloto</th>{hasGrid && <th scope="col" className="num hide-sm">Largó</th>}{hasTime && <th scope="col" className={'num' + (isQuali ? '' : ' hide-sm')}>Tiempo</th>}{!isQuali && <th scope="col" className="num">Puntos</th>}</tr></thead>
                  <tbody>
                    {rows.map((r) => {
                      const t = teamIn(b.team[r.team_id], season.number);
                      return (
                        <tr key={r.id ?? `q${r.position}`}>
                          <td style={{ width: 46 }}>{r.position ? <Pos n={r.position} /> : <span className={'tag' + (r.status === 'dsq' ? ' red' : '')}>{r.status.toUpperCase()}</span>}</td>
                          <td>
                            <div className="who">
                              <Stripe team={t} />
                              <div>
                                <DriverLink driver={b.driver[r.driver_id]} />
                                {r.fastest_lap && <span className="tag red" style={{ marginLeft: 6 }} title="Vuelta rápida">VR</span>}
                                <div className="sub">{t?.name ?? 'Sin equipo'}{!r.position && ` · ${ST[r.status]}`}</div>
                              </div>
                            </div>
                          </td>
                          {hasGrid && <td className="num hide-sm">{r.grid ?? '—'}</td>}
                          {hasTime && <td className={'num tnum' + (isQuali ? '' : ' hide-sm')}>{r.time_text ?? '—'}</td>}
                          {!isQuali && <td className="pts">{fmtPts(r.points)}</td>}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {!isQuali && <AdminRaceOrder raceId={race.id} session={session} rows={rows} b={b} season={season} onSaved={q.reload} />}
            </div>
            <aside className="panel pad">
              <dl className="form" style={{ margin: 0 }}>
                <div><dt className="faint" style={{ fontWeight: 700, fontSize: '0.85rem' }}>Pole position</dt><dd style={{ margin: 0, fontWeight: 700 }}><DriverLink driver={b.driver[race.pole_driver_id]} />{withTime(info?.pole_time)}</dd></div>
                <div><dt className="faint" style={{ fontWeight: 700, fontSize: '0.85rem' }}>Vuelta rápida</dt><dd style={{ margin: 0, fontWeight: 700 }}><DriverLink driver={b.driver[fl?.driver_id]} />{withTime(info?.fastest_lap_time)}</dd></div>
                {info?.sprint_pole_time && <div><dt className="faint" style={{ fontWeight: 700, fontSize: '0.85rem' }}>Pole de la sprint</dt><dd style={{ margin: 0, fontWeight: 700 }}><DriverLink driver={b.driver[quali.find((r) => r.session === 'clasificacion_sprint' && r.position === 1)?.driver_id]} />{withTime(info.sprint_pole_time)}</dd></div>}
                {info?.sprint_fastest_lap_time && <div><dt className="faint" style={{ fontWeight: 700, fontSize: '0.85rem' }}>Vuelta rápida de la sprint</dt><dd style={{ margin: 0, fontWeight: 700 }}><DriverLink driver={b.driver[results.find((r) => r.session === 'sprint' && r.fastest_lap)?.driver_id]} />{withTime(info.sprint_fastest_lap_time)}</dd></div>}
                {race.driver_of_day_id && <div><dt className="faint" style={{ fontWeight: 700, fontSize: '0.85rem' }}>Piloto del día</dt><dd style={{ margin: 0, fontWeight: 700 }}><DriverLink driver={b.driver[race.driver_of_day_id]} /></dd></div>}
                <div><dt className="faint" style={{ fontWeight: 700, fontSize: '0.85rem' }}>Ganador</dt><dd style={{ margin: 0, fontWeight: 700 }}><DriverLink driver={b.driver[results.find((r) => r.session === 'carrera' && r.position === 1)?.driver_id]} /></dd></div>
              </dl>
            </aside>
          </div>
        )}
        {season.source !== 'fgc' && <WeekendSessions race={race} b={b} season={season} />}
        {race.status === 'programada' && season.source !== 'fgc' && <div style={{ marginTop: 24 }}><ProdeCard race={race} /></div>}
        {season.source !== 'fgc' && <div style={{ marginTop: 24 }}><DriverOfDay race={race} /></div>}
        {race.notes && <p className="muted" style={{ marginTop: 0 }}>{race.notes}</p>}
        {!results.length && race.status === 'terminada' && <Empty title="Sin resultados cargados" />}
      </div>
    </>
  );
}
