import { Link } from 'react-router-dom';
import { useBase, championsOf, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtPts } from '../lib/format';
import { Loading, ErrorBox, PageHead, Pos } from '../components/ui';

export default function History() {
  const base = useBase();
  const q = useQuery('history', async () => {
    const [ds, cs, races, info, fl] = await Promise.all([
      supabase.from('driver_standings').select('*').then(must),
      supabase.from('constructor_standings').select('*').then(must),
      supabase.from('races').select('id, season_id, status, round, name, pole_driver_id').then(must),
      supabase.from('historic_race_info').select('race_id, pole_time, fastest_lap_time').then((r) => r.data ?? []),
      supabase.from('race_results').select('race_id, driver_id, races!inner(seasons!inner(source))').eq('races.seasons.source', 'fgc').eq('session', 'carrera').eq('fastest_lap', true).then((r) => r.data ?? []),
    ]);
    return { ds, cs, races, info: Object.fromEntries(info.map((x) => [x.race_id, x])), fl: Object.fromEntries(fl.map((x) => [x.race_id, x.driver_id])) };
  });
  if (base.error || q.error) return <div className="wrap section"><ErrorBox error={base.error || q.error} /></div>;
  if (!base.data || !q.data) return <div className="wrap section"><Loading rows={6} /></div>;
  const b = base.data;
  const seasons = b.seasons.filter((s) => s.status === 'historica').reverse();

  return (
    <>
      <PageHead title="Historia"><p className="lede">Las temporadas que se corrieron en Formula Game Companion, antes de que CM&#8217;S F1 simulara sus propias carreras.</p></PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <div className="grid">
          {seasons.map((s) => {
            const d = q.data.ds.filter((x) => x.season_id === s.id).sort((a, c) => c.points - a.points).slice(0, 3);
            const champ = championsOf(s, q.data.ds, q.data.cs);
            const c = champ.team;
            const cRow = q.data.cs.find((x) => x.season_id === s.id && x.team_id === c?.team_id);
            const n = q.data.races.filter((r) => r.season_id === s.id && r.status === 'terminada').length;
            return (
              <section key={s.id} className="panel pad reveal" aria-labelledby={`s${s.id}`}>
                <div className="section-head" style={{ marginBottom: 8 }}>
                  <h2 id={`s${s.id}`} className="display h2">{s.name}</h2>
                  <span className="muted">{n} grandes premios{s.suspended && <> · <span className="tag">Suspendida</span></>}</span>
                </div>
                {s.notes && <p className="muted" style={{ marginTop: 0 }}>{s.notes}</p>}
                <div className="table-scroll">
                <table className="tower">
                  <tbody>
                    {d.map((r, i) => (
                      <tr key={r.driver_id}>
                        <td style={{ width: 46 }}><Pos n={i + 1} /></td>
                        <td><Link to={`/pilotos/${b.driver[r.driver_id].slug}`} style={{ fontWeight: 700 }}>{b.driver[r.driver_id].name}</Link>{r.driver_id === champ.driver?.driver_id && <span className="tag red" style={{ marginLeft: 8 }}>{s.champion_driver_id ? 'Campeón decretado' : s.suspended ? 'Líder al suspenderse' : 'Campeón'}</span>}</td>
                        <td className="pts">{fmtPts(r.points)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
                {c && <p style={{ margin: '12px 0' }}>Constructores: <Link to={`/equipos/${b.team[c.team_id].slug}`} style={{ fontWeight: 700 }}>{teamIn(b.team[c.team_id], s.number).name}</Link> <span className="muted">{s.champion_team_id ? '(campeón decretado' : '('}{cRow?.official_total ? `${s.champion_team_id ? ', ' : ''}${fmtPts(cRow.points)} pts oficiales)` : `${s.champion_team_id ? ', ' : ''}recalculado con los resultados)`}</span></p>}
                <details style={{ margin: '12px 0' }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Poles y vueltas rápidas</summary>
                  <div className="table-scroll">
                    <table className="tower">
                      <thead><tr><th scope="col">Carrera</th><th scope="col">Pole</th><th scope="col">Vuelta rápida</th></tr></thead>
                      <tbody>
                        {q.data.races.filter((r) => r.season_id === s.id && r.status === 'terminada').sort((x, y) => x.round - y.round).map((r) => (
                          <tr key={r.id}>
                            <td><Link to={`/carreras/${r.id}`}>{r.name}</Link></td>
                            <td>{b.driver[r.pole_driver_id]?.name ?? '—'}<span className="muted tnum" style={{ display: 'block' }}>{q.data.info[r.id]?.pole_time}</span></td>
                            <td>{b.driver[q.data.fl[r.id]]?.name ?? '—'}<span className="muted tnum" style={{ display: 'block' }}>{q.data.info[r.id]?.fastest_lap_time}</span></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
                <div className="btn-row">
                  <Link className="btn small" to={`/clasificacion?temporada=${s.id}`}>Tabla completa</Link>
                  <Link className="btn small ghost" to={`/calendario?temporada=${s.id}`}>Carrera por carrera</Link>
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </>
  );
}
