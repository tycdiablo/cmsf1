import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtDateTime, fmtPts, statusLabel } from '../lib/format';
import { Loading, ErrorBox, Empty, Pos, Stripe, DriverLink } from '../components/ui';
import Countdown from '../components/Countdown';
import DriverOfDay from '../components/DriverOfDay';
import ProdeCard from '../components/ProdeCard';
import WeekendSessions from '../components/WeekendSessions';
import ShareImageButton from '../components/ShareImageButton';
import { PressLink } from './Press';

const ST = { dnf: 'Abandono', dns: 'No largó', dsq: 'Descalificado' };

export default function RaceDetail() {
  const { id } = useParams();
  const base = useBase();
  const q = useQuery(`race:${id}`, async () => {
    const [race, results] = await Promise.all([
      supabase.from('races').select('*').eq('id', id).single().then(must),
      supabase.from('race_results').select('*').eq('race_id', id).order('position', { nullsFirst: false }).then(must),
    ]);
    const sims = await supabase.from('race_sims').select('id, session').eq('race_id', id).eq('status', 'terminada').in('session', ['carrera', 'sprint']).then((r) => r.data ?? []);
    return { race, results, sims };
  }, [id]);
  const [session, setSession] = useState('carrera');

  if (base.error || q.error) return <div className="wrap section"><ErrorBox error={base.error || q.error} /></div>;
  if (!base.data || !q.data) return <div className="wrap section"><Loading rows={8} /></div>;
  const b = base.data;
  const { race, results } = q.data;
  const c = b.circuit[race.circuit_id];
  const season = b.season[race.season_id];
  const rows = results.filter((r) => r.session === session);
  const hasSprint = results.some((r) => r.session === 'sprint');
  const fl = results.find((r) => r.session === 'carrera' && r.fastest_lap);
  const hasGrid = rows.some((r) => r.grid);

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
              {hasSprint && (
                <div className="seg" role="tablist" style={{ marginBottom: 12 }}>
                  <button role="tab" aria-selected={session === 'carrera'} className={session === 'carrera' ? 'on' : ''} onClick={() => setSession('carrera')}>Carrera</button>
                  <button role="tab" aria-selected={session === 'sprint'} className={session === 'sprint' ? 'on' : ''} onClick={() => setSession('sprint')}>Sprint</button>
                </div>
              )}
              <p style={{ margin: '0 0 10px', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                {(() => { const sm = q.data.sims?.find((x) => x.session === session); return sm ? <PressLink simId={sm.id} /> : null; })()}
                <ShareImageButton label="Compartir resultado como imagen" build={() => ({
                  title: race.name, subtitle: `${session === 'sprint' ? 'Sprint' : 'Carrera'} · ${season.name}`, file: `${race.name}-${session}`,
                  columns: ['Tiempo', 'Pts'],
                  note: (() => { const f = rows.find((r) => r.fastest_lap); return f ? `⏱️ Vuelta rápida: ${b.driver[f.driver_id]?.name ?? ''}` : null; })(),
                  rows: rows.map((r) => {
                    const t = teamIn(b.team[r.team_id], season.number);
                    return { pos: r.position ?? r.status.toUpperCase(), name: b.driver[r.driver_id]?.name ?? '?', team: t?.name ?? '', color: t?.color_primary,
                      values: [r.position ? (r.time_text ?? '') : (ST[r.status] ?? ''), fmtPts(r.points)], dim: !r.position };
                  }),
                })} />
              </p>
              <div className="table-scroll">
                <table className="tower">
                  <thead><tr><th scope="col"><span className="sr-only">Posición</span></th><th scope="col">Piloto</th>{hasGrid && <th scope="col" className="num hide-sm">Largó</th>}<th scope="col" className="num">Puntos</th></tr></thead>
                  <tbody>
                    {rows.map((r) => {
                      const t = teamIn(b.team[r.team_id], season.number);
                      return (
                        <tr key={r.id}>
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
                          <td className="pts">{fmtPts(r.points)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
            <aside className="panel pad">
              <dl className="form" style={{ margin: 0 }}>
                <div><dt className="faint" style={{ fontWeight: 700, fontSize: '0.85rem' }}>Pole position</dt><dd style={{ margin: 0, fontWeight: 700 }}><DriverLink driver={b.driver[race.pole_driver_id]} /></dd></div>
                <div><dt className="faint" style={{ fontWeight: 700, fontSize: '0.85rem' }}>Vuelta rápida</dt><dd style={{ margin: 0, fontWeight: 700 }}><DriverLink driver={b.driver[fl?.driver_id]} /></dd></div>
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
