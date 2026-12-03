import { Link } from 'react-router-dom';
import { useBase, useRaces, useStandings, championsOf } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtDateTime, fmtDate, teamVars, isLight } from '../lib/format';
import Countdown from '../components/Countdown';
import { DriverTable, TeamTable } from '../components/StandingsTables';
import { Loading, ErrorBox } from '../components/ui';
import { useReveal } from '../lib/reveal';

function Hero({ base, races }) {
  const now = Date.now();
  const live = races?.find((r) => r.status === 'en_vivo');
  const next = races?.filter((r) => r.status === 'programada' && r.starts_at && new Date(r.starts_at).getTime() > now)
    .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at))[0];
  const race = live ?? next;
  const circuit = race && base.circuit[race.circuit_id];

  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="wrap">
        <div>
          <p className="hero-kicker">{base.current?.name ?? 'Temporada'}{race ? ` · Ronda ${race.round}` : ''}</p>
          {race ? (
            <>
              <h1 id="hero-title" className="display">{race.name}</h1>
              <div className="meta">
                {circuit && <span>{circuit.name}{circuit.country ? `, ${circuit.country}` : ''}</span>}
                <span>{fmtDateTime(race.starts_at)}</span>
                {race.sprint && <span>Fin de semana sprint</span>}
              </div>
            </>
          ) : (
            <>
              <h1 id="hero-title" className="display">Se viene la {base.current?.name ?? 'nueva temporada'}</h1>
              <div className="meta"><span>Calendario en preparación. Las carreras se simulan acá y se miran en vivo, todos al mismo tiempo.</span></div>
            </>
          )}
        </div>
        <div>
          {live ? (
            <Link className="btn" to="/vivo"><span className="live-dot on" aria-hidden="true" />Ver la carrera en vivo</Link>
          ) : race ? (
            <>
              <Countdown to={race.starts_at} />
              <div className="btn-row" style={{ marginTop: 14 }}>
                <Link className="btn dark" to={`/carreras/${race.id}`}>Previa de la carrera</Link>
              </div>
            </>
          ) : (
            <div className="btn-row">
              <Link className="btn dark" to="/historia">Temporadas anteriores</Link>
              <Link className="btn dark" to="/equipos">Los equipos</Link>
            </div>
          )}
        </div>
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
    <section className="section wrap reveal" aria-labelledby="champs">
      <div className="section-head"><h2 id="champs" className="display h2">Campeones</h2><Link className="more" to="/historia">Historia completa</Link></div>
      <div className="grid two">
        {data.map((c) => (
          <Link key={c.season.id} to={`/clasificacion?temporada=${c.season.id}`} className="panel pad" style={{ textDecoration: 'none', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <div>
              <div className="muted" style={{ fontWeight: 700 }}>{c.season.name}{c.season.suspended && (c.decreed ? ' · suspendida' : ' · suspendida, líder al cortarse')}</div>
              <div className="display" style={{ fontSize: '1.8rem' }}>{base.driver[c.driver.driver_id]?.name}</div>
              {c.team && <div className="muted">Constructores: <strong>{base.team[c.team.team_id]?.name}</strong>{c.decreed && <span className="faint"> · campeones decretados</span>}</div>}
            </div>
            <div className="display tnum" style={{ fontSize: '2rem', color: 'var(--red-ink)' }}>{Math.round(c.driver.points ?? 0)}<small className="faint" style={{ fontSize: '0.8rem', fontStyle: 'normal' }}> pts</small></div>
          </Link>
        ))}
      </div>
    </section>
  );
}

function LatestNews({ base }) {
  const { data } = useQuery('news:home', async () =>
    supabase.from('news').select('id, slug, title, dek, image_url, team_id, published_at').eq('status', 'publicada').order('published_at', { ascending: false }).limit(4).then(must));
  if (!data?.length) return null;
  const [lead, ...rest] = data;
  return (
    <section className="section wrap" aria-labelledby="news-h">
      <div className="section-head"><h2 id="news-h" className="display h2">Noticias</h2><Link className="more" to="/noticias">Todas</Link></div>
      <div className="grid side">
        <Link to={`/noticias/${lead.slug}`} className="news-lead reveal" style={teamVars(base.team[lead.team_id])}>
          <div className="img">{lead.image_url ? <img src={lead.image_url} alt="" /> : <div className="ph-img">CM&#8217;S F1</div>}</div>
          <div className="txt"><h3>{lead.title}</h3>{lead.dek && <p className="muted">{lead.dek}</p>}<div className="news-meta">{fmtDate(lead.published_at)}</div></div>
        </Link>
        <div className="reveal">
          {rest.map((n) => (
            <Link key={n.id} to={`/noticias/${n.slug}`} className="news-item"><h4>{n.title}</h4><div className="news-meta">{fmtDate(n.published_at)}</div></Link>
          ))}
        </div>
      </div>
    </section>
  );
}

export default function Home() {
  const base = useBase();
  const sid = base.data?.current?.id;
  const races = useRaces(sid);
  const st = useStandings(sid);
  useReveal(!!base.data && !!st.data);

  if (base.error) return <div className="wrap section"><ErrorBox error={base.error} /></div>;
  if (!base.data) return <div className="wrap section"><Loading rows={6} /></div>;
  const b = base.data;
  const active = b.teams.filter((t) => t.active);

  return (
    <>
      <Hero base={b} races={races.data} />

      <section className="section wrap" aria-labelledby="tablas">
        <div className="section-head"><h2 id="tablas" className="display h2">Campeonato</h2><Link className="more" to="/clasificacion">Tablas completas</Link></div>
        {st.data ? (
          <div className="grid two">
            <div className="reveal"><h3 className="h3" style={{ marginBottom: 8 }}>Pilotos</h3><DriverTable base={b} standings={st.data} limit={5} seasonId={sid} /></div>
            <div className="reveal"><h3 className="h3" style={{ marginBottom: 8 }}>Constructores</h3><TeamTable base={b} standings={st.data} limit={5} seasonId={sid} /></div>
          </div>
        ) : <Loading />}
      </section>

      <section className="section wrap" aria-labelledby="eq">
        <div className="section-head"><h2 id="eq" className="display h2">La parrilla</h2><Link className="more" to="/equipos">Equipos</Link></div>
        <div className="grid three stagger">
          {active.map((t, i) => (
            <Link key={t.id} to={`/equipos/${t.slug}`} className={`team-band reveal-x${isLight(t.color_primary) ? " lt" : ""}`} style={{ ...teamVars(t), '--i': i }}>
              <div>
                <h3 className="display">{t.name}</h3>
                <div className="tp">Jefe de equipo: {t.principal_name ?? 'a confirmar'}</div>
              </div>
              {t.logo_url && <img className="logo" src={t.logo_url} alt={`Logo de ${t.name}`} />}
            </Link>
          ))}
        </div>
      </section>

      <LatestNews base={b} />
      <Champions base={b} />
    </>
  );
}
