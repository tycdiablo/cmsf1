import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useBase, useRaces } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { Loading, ErrorBox, PageHead, Empty } from '../components/ui';
import ProdeCard from '../components/ProdeCard';
import ShareImageButton from '../components/ShareImageButton';

export default function Prode() {
  const base = useBase();
  const { me } = useAuth();
  const season = base.data?.current;
  const races = useRaces(season?.id);
  const ranking = useQuery(season ? `prode:ranking:${season.id}` : null, async () =>
    supabase.rpc('prode_ranking', { p_season: season.id }).then(must), [season?.id]);
  const mine = useQuery(me && season ? `prode:my:${season.id}:${me.id}` : null, async () =>
    supabase.rpc('my_predictions', { p_season: season.id }).then(must), [season?.id, me?.id]);

  if (base.error || races.error) return <div className="wrap section"><ErrorBox error={base.error || races.error} /></div>;
  if (!base.data || !races.data) return <div className="wrap section"><Loading rows={6} /></div>;
  const b = base.data;
  const next = races.data.filter((r) => r.status === 'programada').sort((x, y) => (x.starts_at ? new Date(x.starts_at) : Infinity) - (y.starts_at ? new Date(y.starts_at) : Infinity) || x.round - y.round)[0];
  const raceName = Object.fromEntries(races.data.map((r) => [r.id, `F${r.round} · ${r.name}`]));

  return (
    <>
      <PageHead title="Prode">
        <p className="lede">Pronosticá el podio de cada carrera antes del parc fermé y sumá puntos en el ranking de {season?.name ?? 'la temporada'}.</p>
      </PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <div className="grid side">
          <div className="grid">
            {next ? <ProdeCard race={next} /> : <Empty title="No hay carreras por pronosticar">Cuando se cargue la próxima fecha del calendario, aparece acá.</Empty>}

            <section aria-labelledby="rk">
              <h2 id="rk" className="h2">Ranking</h2>
              {!ranking.data ? <Loading rows={3} /> : !ranking.data.length ? <p className="muted">Todavía no hay carreras puntuadas.</p> : (
                <>
                <p style={{ margin: '0 0 10px' }}>
                  <ShareImageButton label="Compartir el ranking" build={() => ({
                    title: 'Ranking del Prode', subtitle: season?.name ?? '', file: `prode-${season?.name ?? ''}`, columns: ['Carreras', 'Puntos'],
                    rows: ranking.data.map((r, i) => ({ pos: i + 1, name: r.name, team: r.perfect ? `${r.perfect} ${r.perfect === 1 ? 'podio exacto' : 'podios exactos'}` : '', color: '#e10600', values: [r.races, r.points] })),
                  })} />
                </p>
                <div className="table-scroll">
                  <table className="tower">
                    <thead><tr><th scope="col"><span className="sr-only">Posición</span></th><th scope="col">Usuario</th><th scope="col" className="num">Carreras</th><th scope="col" className="num hide-sm">Podios exactos</th><th scope="col" className="num">Puntos</th></tr></thead>
                    <tbody>
                      {ranking.data.map((r, i) => (
                        <tr key={r.user_id} className={r.user_id === me?.id ? 'mine' : ''}>
                          <td style={{ width: 46 }}><span className="pos">{i + 1}</span></td>
                          <td>{r.name}{r.user_id === me?.id && <span className="tag" style={{ marginLeft: 6 }}>Vos</span>}</td>
                          <td className="num">{r.races}</td>
                          <td className="num hide-sm">{r.perfect}</td>
                          <td className="pts">{r.points}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                </>
              )}
            </section>

            {me && mine.data?.length > 0 && (
              <section aria-labelledby="mis">
                <h2 id="mis" className="h2">Mis pronósticos</h2>
                <ul className="list-plain">
                  {mine.data.sort((x, y) => x.race_id - y.race_id).map((p) => (
                    <li key={p.race_id}>
                      <Link to={`/carreras/${p.race_id}`}>{raceName[p.race_id] ?? 'Carrera'}</Link>: {[p.p1, p.p2, p.p3].map((id) => b.driver[id]?.name).join(' · ')}
                      {' '}<strong>{p.points === null ? '' : `${p.points} pts`}</strong>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
          <aside className="panel pad">
            <h2 className="h3" style={{ marginTop: 0 }}>Cómo se juega</h2>
            <ul className="list-plain">
              <li><strong>3 puntos</strong> por cada piloto en su posición exacta.</li>
              <li><strong>1 punto</strong> si está en el podio pero en otro lugar.</li>
              <li><strong>+2</strong> si acertás el podio completo en orden (máximo 11 por carrera).</li>
              <li>Podés cambiar tu pronóstico hasta que empieza el parc fermé. Después se ven los de todos.</li>
              <li>En la página de cada carrera también se vota el <strong>Piloto del Día</strong>: un voto por cuenta, desde la largada hasta 30 minutos después.</li>
            </ul>
          </aside>
        </div>
      </div>
    </>
  );
}
