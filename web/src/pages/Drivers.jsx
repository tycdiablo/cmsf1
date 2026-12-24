import { Link } from 'react-router-dom';
import { championsOf, useBase } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { teamVars, fmtPts } from '../lib/format';
import { Loading, ErrorBox, Empty, PageHead, Stripe } from '../components/ui';

export default function Drivers() {
  const base = useBase();
  const all = useQuery('standings:all', async () => supabase.from('driver_standings').select('*').then(must));
  if (base.error) return <div className="wrap section"><ErrorBox error={base.error} /></div>;
  if (!base.data) return <div className="wrap section"><Loading rows={8} /></div>;
  const b = base.data;
  const active = b.drivers.filter((d) => d.active).sort((a, c) => (a.team_id ?? 99) - (c.team_id ?? 99) || (a.number ?? 99) - (c.number ?? 99));

  // Carrera completa de cada piloto
  const career = {};
  for (const r of all.data ?? []) {
    const c = (career[r.driver_id] ??= { points: 0, wins: 0, podiums: 0, titles: 0, seasons: 0 });
    c.points += Number(r.points); c.wins += r.wins; c.podiums += r.podiums; c.seasons += 1;
  }
  for (const s of b.seasons.filter((x) => x.status === 'historica')) {
    const champ = championsOf(s, all.data ?? [], []).driver; // el que figura como campeón oficial; si no, por puntos con desempate
    if (champ && career[champ.driver_id]) career[champ.driver_id].titles += 1;
  }
  const veterans = b.drivers.filter((d) => career[d.id]).sort((a, c) => career[c.id].points - career[a.id].points);

  return (
    <>
      <PageHead title="Pilotos" />
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <h2 className="display h2" style={{ marginBottom: 12 }}>{b.current?.name}</h2>
        {active.length ? (
          <div className="driver-list">
            {active.map((d) => {
              const t = b.team[d.team_id];
              return (
                <Link key={d.id} to={`/pilotos/${d.slug}`} className="driver-row reveal" style={teamVars(t)}>
                  <span className="driver-num">{d.number ?? '–'}</span>
                  <span><strong>{d.name}</strong> {d.code && <span className="tag">{d.code}</span>}<span className="muted" style={{ display: 'block', fontSize: '0.9rem' }}>{t?.name ?? 'Sin equipo'}{d.nationality ? ` · ${d.nationality}` : ''}</span></span>
                  <span className="rating" title="Valoración pública">{d.rating}<small>/100</small></span>
                </Link>
              );
            })}
          </div>
        ) : <Empty title="Pilotos a confirmar">Cuando los equipos confirmen sus pilotos, aparecen acá con su número, valoración e historial.</Empty>}

        <h2 className="display h2" style={{ margin: '56px 0 12px' }}>Todos los pilotos de la historia</h2>
        {!all.data ? <Loading rows={6} /> : (
          <div className="table-scroll reveal">
            <table className="tower">
              <thead><tr><th scope="col">Piloto</th><th scope="col" className="num">Títulos</th><th scope="col" className="num hide-sm">Temporadas</th><th scope="col" className="num">Victorias</th><th scope="col" className="num hide-sm">Podios</th><th scope="col" className="num">Puntos</th></tr></thead>
              <tbody>
                {veterans.map((d) => {
                  const c = career[d.id];
                  return (
                    <tr key={d.id}>
                      <td><div className="who"><Stripe team={b.team[d.team_id]} /><Link to={`/pilotos/${d.slug}`}>{d.name}</Link></div></td>
                      <td className="num">{c.titles || ''}</td>
                      <td className="num hide-sm">{c.seasons}</td>
                      <td className="num">{c.wins}</td>
                      <td className="num hide-sm">{c.podiums}</td>
                      <td className="pts">{fmtPts(c.points)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
