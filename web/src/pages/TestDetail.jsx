import { Link, useParams } from 'react-router-dom';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtDateTime } from '../lib/format';
import { fmtMs } from '../lib/sim';
import { TEST_COLS, testSim, testStatus, testStatusLabel } from '../lib/upcoming';
import { Loading, ErrorBox, Empty, Pos, Stripe, DriverLink } from '../components/ui';
import Countdown from '../components/Countdown';

/** Un test de pretemporada: cuándo es, quiénes participan y, cuando termina, los tiempos. */
export default function TestDetail() {
  const { id } = useParams();
  const base = useBase();
  const q = useQuery(`pretest:${id}`, async () => {
    const test = await supabase.from('pretests').select(TEST_COLS).eq('id', id).maybeSingle().then(must);
    if (!test) return { test: null, results: [] };
    const sim = testSim(test);
    const results = sim ? await supabase.from('qualifying_results').select('*').eq('sim_id', sim.id).order('pos').then(must) : [];
    return { test, results };
  }, [id]);

  if (base.error || q.error) return <div className="wrap section"><ErrorBox error={base.error || q.error} /></div>;
  if (!base.data || !q.data) return <div className="wrap section"><Loading rows={8} /></div>;
  const b = base.data;
  const { test, results } = q.data;
  if (!test) return <div className="wrap section"><Empty title="No existe ese test"><Link to="/calendario">Volver al calendario</Link></Empty></div>;

  const c = b.circuit[test.circuit_id];
  const season = b.season[test.season_id];
  const sim = testSim(test);
  const st = testStatus(test);
  const teamOf = (driverId) => teamIn(b.team[test.pretest_drivers.find((x) => x.driver_id === driverId)?.team_id], season?.number);
  const hasTimes = results.length > 0 && results.some((r) => r.best_ms);
  const lead = results[0]?.best_ms;
  const roster = [...test.pretest_drivers].sort((x, y) =>
    (b.driver[x.driver_id]?.name ?? '').localeCompare(b.driver[y.driver_id]?.name ?? '', 'es'));

  return (
    <>
      <header className="page-head wrap">
        <p className="muted" style={{ fontWeight: 700, margin: '0 0 4px' }}>
          <Link to={`/calendario?temporada=${test.season_id}`}>{season?.name}</Link> · Test de pretemporada
        </p>
        <h1 className="display h1">{test.name}</h1>
        <p className="lede">
          {c ? `${c.name}${c.country ? `, ${c.country}` : ''}` : 'Circuito a confirmar'}
          {' · '}{fmtDateTime(test.starts_at)} · {test.duration_min} min
          {' '}<span className={'status ' + st}>{testStatusLabel[st]}</span>
        </p>
      </header>

      <div className="wrap section" style={{ paddingTop: 16 }}>
        {st === 'programada' && new Date(test.starts_at) > Date.now() && (
          <div className="soon" style={{ marginBottom: 24 }}>
            <p style={{ fontWeight: 700, margin: '0 0 10px' }}>El test empieza en</p>
            <Countdown to={test.starts_at} />
            <p style={{ marginTop: 14, color: '#c9c9d6' }}>El test se simula en el servidor y se transmite en vivo para todos al mismo tiempo en <Link to={sim ? `/vivo?sim=${sim.id}` : '/vivo'} style={{ color: '#fff' }}>En vivo</Link>.</p>
          </div>
        )}
        {st === 'en_vivo' && <Link className="btn" to={sim ? `/vivo?sim=${sim.id}` : '/vivo'}><span className="live-dot on" aria-hidden="true" />Ver en vivo</Link>}
        {st === 'terminada' && sim && <p style={{ margin: '0 0 16px' }}><Link className="btn ghost" to={`/vivo?sim=${sim.id}`}>Ver la transmisión</Link></p>}
        {st === 'cancelada' && <p className="panel pad" style={{ marginTop: 0 }}><strong>Test cancelado.</strong> Los admins lo dieron de baja.</p>}

        <div className="grid side">
          <div>
            {hasTimes ? (
              <div className="table-scroll">
                <table className="tower">
                  <thead>
                    <tr>
                      <th scope="col"><span className="sr-only">Posición</span></th>
                      <th scope="col">Piloto</th>
                      <th scope="col" className="num hide-sm">Vueltas</th>
                      <th scope="col" className="num">Mejor vuelta</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.map((r) => {
                      const t = teamOf(r.driver_id);
                      return (
                        <tr key={r.driver_id}>
                          <td style={{ width: 46 }}><Pos n={r.pos} /></td>
                          <td>
                            <div className="who">
                              <Stripe team={t} />
                              <div>
                                <DriverLink driver={b.driver[r.driver_id]} />
                                <div className="sub">{t?.name ?? 'Sin equipo'}</div>
                              </div>
                            </div>
                          </td>
                          <td className="num hide-sm">{r.laps ?? '—'}</td>
                          <td className="pts">
                            {r.best_ms ? fmtMs(r.best_ms) : '—'}
                            {r.best_ms && r.pos > 1 && lead ? <span className="faint" style={{ display: 'block', fontSize: '0.8rem' }}>+{((r.best_ms - lead) / 1000).toFixed(3)}</span> : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="table-scroll">
                <table className="tower">
                  <thead>
                    <tr><th scope="col">Piloto</th></tr>
                  </thead>
                  <tbody>
                    {roster.map((r) => {
                      const t = teamIn(b.team[r.team_id], season?.number);
                      return (
                        <tr key={r.driver_id}>
                          <td>
                            <div className="who">
                              <Stripe team={t} />
                              <div>
                                <DriverLink driver={b.driver[r.driver_id]} />
                                <div className="sub">{t?.name ?? 'Sin equipo'}</div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {!hasTimes && <p className="faint" style={{ fontSize: '0.85rem', marginTop: 10 }}>Pilotos que participan del test. Los tiempos aparecen cuando termina.</p>}
          </div>
          <aside className="panel pad">
            <dl className="form" style={{ margin: 0 }}>
              <div><dt className="faint" style={{ fontWeight: 700, fontSize: '0.85rem' }}>Circuito</dt><dd style={{ margin: 0, fontWeight: 700 }}>{c?.name ?? 'A confirmar'}</dd></div>
              <div><dt className="faint" style={{ fontWeight: 700, fontSize: '0.85rem' }}>Duración</dt><dd style={{ margin: 0, fontWeight: 700 }}>{test.duration_min} minutos</dd></div>
              <div><dt className="faint" style={{ fontWeight: 700, fontSize: '0.85rem' }}>Pilotos</dt><dd style={{ margin: 0, fontWeight: 700 }}>{test.pretest_drivers.length}</dd></div>
              {hasTimes && <div><dt className="faint" style={{ fontWeight: 700, fontSize: '0.85rem' }}>Más rápido</dt><dd style={{ margin: 0, fontWeight: 700 }}><DriverLink driver={b.driver[results[0].driver_id]} /></dd></div>}
            </dl>
          </aside>
        </div>
        {test.notes && <p className="muted" style={{ marginTop: 16 }}>{test.notes}</p>}
      </div>
    </>
  );
}
