import { Link } from 'react-router-dom';
import { useBase, useRaces, useStandings, championsOf, teamIn, sortNews, newsDate } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtDateTime, fmtDate } from '../lib/format';
import Countdown from '../components/Countdown';
import { DriverTable, TeamTable } from '../components/StandingsTables';
import { Loading, ErrorBox, DriverLink } from '../components/ui';
import TeamCard from '../components/TeamCard';
import NewsImage from '../components/NewsImage';
import { useLiveRace } from '../lib/live';
import { useReveal } from '../lib/reveal';
import { useUpcoming, nextEvent, SESSION_NAME } from '../lib/upcoming';

function LiveHero({ base, race }) {
  const c = base.circuit[race.circuit_id];
  return (
    <section className="live-hero" aria-labelledby="live-title">
      <div className="wrap">
        <p className="live-pill"><span className="live-dot on" aria-hidden="true" />{race.previa ? 'Por largar' : 'En vivo'}</p>
        <h1 id="live-title">{race.name}</h1>
        <p className="meta">{/^Test de pretemporada/.test(race.name) ? 'Test de pretemporada' : <>{race.seasons?.hidden ? 'Carrera de prueba' : base.season[race.season_id]?.name} · Ronda {race.round}</>}{c ? ` · ${c.name}` : ''}</p>
        <Link className="btn big" to="/vivo">{race.previa ? 'Ver la previa y la carrera' : 'Mirar la carrera'}</Link>
      </div>
    </section>
  );
}

function SeasonStrip({ base, races }) {
  const ups = useUpcoming();
  const ev = nextEvent(ups.data);
  // Carreras sin fecha: no se muestra nada, ni "a confirmar".
  return (
    <section className="strip" aria-label="Próxima sesión">
      <div className="wrap">
        <div>
          <p className="kicker">{base.current?.name}{ev ? (ev.kind === 'test' ? ` · ${SESSION_NAME.test}` : ` · Ronda ${ev.round} · ${SESSION_NAME[ev.session] ?? ev.session}`) : ''}</p>
          <p className="strip-title">{ev ? ev.raceName : 'Calendario en preparación'}</p>
          {ev && <p className="muted" style={{ margin: 0 }}>{fmtDateTime(ev.at)}</p>}
        </div>
        {ev ? <Countdown to={ev.at} /> : <Link className="btn ghost" to="/reglamento">Ver el reglamento</Link>}
      </div>
    </section>
  );
}

function Champions({ base }) {
  const hist = base.seasons.filter((s) => s.status === 'historica');
  const { data } = useQuery(`champs:${hist.map((s) => s.id).join(',')}`, async () => {
    const ids = hist.map((s) => s.id);
    const [ds, cs] = await Promise.all([
      supabase.from('driver_standings').select('season_id, driver_id, points').in('season_id', ids).then(must),
      supabase.from('constructor_standings').select('season_id, team_id, points').in('season_id', ids).then(must),
    ]);
    return hist.map((s) => ({ season: s, ...championsOf(s, ds, cs) })).filter((c) => c.driver).reverse();
  });
  if (!data?.length) return null;
  return (
    <section className="section wrap" aria-labelledby="champs">
      <div className="section-head"><h2 id="champs" className="h2">Campeones</h2><Link className="more" to="/historia">Historia</Link></div>
      <div className="table-scroll">
        <table className="tower">
          <thead><tr><th scope="col">Temporada</th><th scope="col">Pilotos</th><th scope="col" className="hide-sm">Constructores</th><th scope="col" className="num">Puntos</th></tr></thead>
          <tbody>
            {data.map((c) => (
              <tr key={c.season.id}>
                <td><Link to={`/clasificacion?temporada=${c.season.id}`} style={{ textDecoration: 'none' }}>{c.season.name}</Link>{c.season.suspended && <span className="faint show-md"> · {c.decreed ? 'decretado' : 'suspendida'}</span>}</td>
                <td><DriverLink driver={base.driver[c.driver.driver_id]} /></td>
                <td className="hide-sm">{c.team ? teamIn(base.team[c.team.team_id], c.season.number)?.name : '—'}</td>
                <td className="pts">{Math.round(c.driver.points ?? 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function LatestNews({ base }) {
  const { data } = useQuery('news:home', async () =>
    supabase.from('news').select('id, slug, title, dek, image_url, team_id, published_at, created_at, sim_id, featured, ai_generated').eq('status', 'publicada').order('featured', { ascending: false }).order('created_at', { ascending: false }).limit(30).then(must).then((r) => sortNews(r).slice(0, 5)));
  if (!data) return <div className="wrap section"><Loading rows={4} /></div>;
  if (!data.length) return null;
  const [lead, ...rest] = data;
  return (
    <section className="wrap news-top" aria-labelledby="news-h">
      <h2 id="news-h" className="sr-only">Noticias</h2>
      <Link to={`/noticias/${lead.slug}`} className="news-lead">
        <div className="img"><NewsImage news={lead} team={base.team[lead.team_id]} /></div>
        <div className="txt">
          <h3>{lead.title}</h3>
          {lead.dek && <p className="muted">{lead.dek}</p>}
          <div className="news-meta">{fmtDate(newsDate(lead))}</div>
        </div>
      </Link>
      <div className="news-side">
        {rest.map((n) => (
          <Link key={n.id} to={`/noticias/${n.slug}`} className="news-card">
            <div className="img"><NewsImage news={n} team={base.team[n.team_id]} /></div>
            <div><h4>{n.title}</h4><div className="news-meta">{fmtDate(newsDate(n))}</div></div>
          </Link>
        ))}
        <Link className="more" to="/noticias">Todas las noticias</Link>
      </div>
    </section>
  );
}

export default function Home() {
  const liveRace = useLiveRace();
  const base = useBase();
  const sid = base.data?.current?.id;
  const races = useRaces(sid);
  const st = useStandings(sid);
  useReveal(!!base.data && !!st.data);

  if (base.error) return <div className="wrap section"><ErrorBox error={base.error} /></div>;
  if (!base.data) return <div className="wrap section"><Loading rows={6} /></div>;
  const b = base.data;
  const active = b.teams.filter((t) => t.active);
  const live = liveRace; // cualquier carrera en vivo visible (incluye pruebas marcadas para mostrarse)

  return (
    <>
      {live ? <LiveHero base={b} race={live} /> : null}
      <LatestNews base={b} />
      {!live && <SeasonStrip base={b} races={races.data} />}

      <section className="section wrap" aria-labelledby="tablas">
        <div className="section-head"><h2 id="tablas" className="h2">Campeonato</h2><Link className="more" to="/clasificacion">Tablas completas</Link></div>
        {st.data ? (
          <div className="grid two">
            <div><h3 className="h3" style={{ marginBottom: 8 }}>Pilotos</h3><DriverTable base={b} standings={st.data} limit={5} seasonId={sid} /></div>
            <div><h3 className="h3" style={{ marginBottom: 8 }}>Constructores</h3><TeamTable base={b} standings={st.data} limit={5} seasonId={sid} /></div>
          </div>
        ) : <Loading />}
      </section>

      <section className="section wrap" aria-labelledby="eq">
        <div className="section-head"><h2 id="eq" className="h2">Equipos</h2><Link className="more" to="/equipos">Ver todos</Link></div>
        <div className="grid two">
          {active.map((t) => <TeamCard key={t.id} base={b} team={t} />)}
        </div>
      </section>

      <Champions base={b} />
    </>
  );
}
