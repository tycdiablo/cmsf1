import { Link, useParams } from 'react-router-dom';
import { img } from '../lib/img';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { teamVars, isLight, paragraphs, fmtPts, fmtStamp } from '../lib/format';
import { Loading, ErrorBox, Empty, Pos, Stripe, Name } from '../components/ui';
import { useReveal } from '../lib/reveal';
import NotFound from './NotFound';
import { DriverExtras } from '../components/ProfileExtras';
import BrandingHistory from '../components/BrandingHistory';
import Helmet from '../components/Helmet';
import { Achievements, achievementsOf, RivalDuel } from '../components/DriverFlair';

function HeadToHead({ b, driver, entries, results }) {
  // Por temporada: compañero(s) y cuántas veces terminó adelante en carrera.
  const rows = [];
  for (const e of entries.filter((x) => x.driver_id === driver.id)) {
    const mates = entries.filter((x) => x.season_id === e.season_id && x.team_id === e.team_id && x.driver_id !== driver.id);
    for (const m of mates) {
      let me = 0, them = 0;
      const races = new Set(results.filter((r) => r.session === 'carrera').map((r) => r.race_id));
      for (const raceId of races) {
        const a = results.find((r) => r.race_id === raceId && r.driver_id === driver.id && r.session === 'carrera');
        const c = results.find((r) => r.race_id === raceId && r.driver_id === m.driver_id && r.session === 'carrera');
        if (!a || !c || a.season_id !== e.season_id || a.team_id !== e.team_id || c.team_id !== e.team_id) continue; // sólo cuando corrieron para el mismo equipo
        const pa = a.position ?? 999, pc = c.position ?? 999;
        if (pa === pc) continue;
        if (pa < pc) me++; else them++;
      }
      if (me + them) rows.push({ team: e.team_id, season: b.season[e.season_id], mate: b.driver[m.driver_id], me, them });
    }
  }
  if (!rows.length) return <Empty title="Sin duelos todavía">Se calcula cuando comparte equipo y carreras con un compañero.</Empty>;
  return (
    <div className="list-admin">
      {rows.map((r) => (
        <div key={r.season.id + '-' + r.team + '-' + r.mate.id}>
          <span><strong>{r.season.name}</strong> <span className="muted">vs. <Link to={`/pilotos/${r.mate.slug}`}>{r.mate.name}</Link></span></span>
          <span className="display tnum" style={{ fontSize: '1.4rem' }}>{r.me}<span className="faint"> – </span>{r.them}</span>
        </div>
      ))}
    </div>
  );
}

export default function DriverDetail() {
  const { slug } = useParams();
  const base = useBase();
  const driver = base.data?.drivers.find((d) => d.slug === slug);
  const q = useQuery(driver ? `driver:${driver.id}` : null, async () => {
    const [history, standings, entries, myResults, races] = await Promise.all([
      supabase.from('driver_rating_history').select('*').eq('driver_id', driver.id).order('changed_at', { ascending: false }).then(must),
      supabase.from('driver_standings').select('*').then(must),
      supabase.from('season_entries').select('*').then(must),
      supabase.from('race_results').select('*').eq('driver_id', driver.id).then(must),
      // Sin la temporada oculta de pruebas: sus carreras no cuentan para las estadísticas del piloto
      supabase.from('races').select('id, season_id, round, name, seasons!inner(hidden)').eq('seasons.hidden', false).then(must),
    ]);
    const raceById = Object.fromEntries(races.map((r) => [r.id, r]));
    const myEntries = entries.filter((e) => e.driver_id === driver.id);
    const mateIds = entries.filter((e) => myEntries.some((m) => m.season_id === e.season_id && m.team_id === e.team_id)).map((e) => e.driver_id);
    const mateResults = mateIds.length
      ? await supabase.from('race_results').select('*').in('driver_id', [...new Set(mateIds)]).eq('session', 'carrera').then(must)
      : [];
    const tag = (r) => ({ ...r, season_id: raceById[r.race_id]?.season_id });
    const real = (r) => !!raceById[r.race_id];
    const [flair, dotd, market, numbers] = await Promise.all([
      supabase.from('driver_flair').select('*').eq('driver_id', driver.id).maybeSingle().then((r) => r.data),
      supabase.from('races').select('id', { count: 'exact', head: true }).eq('driver_of_day_id', driver.id).then((r) => r.count ?? 0),
      supabase.from('driver_market').select('*').eq('driver_id', driver.id).eq('published', true).order('updated_at', { ascending: false }).limit(1).maybeSingle().then((r) => r.data ?? null, () => null),
      supabase.from('historic_numbers').select('season_id, number').eq('driver_id', driver.id).then((r) => Object.fromEntries((r.data ?? []).map((x) => [x.season_id, x.number]))),
    ]);
    const rivalResults = flair?.rival_id ? await supabase.from('race_results').select('*').eq('driver_id', flair.rival_id).then((r) => (r.data ?? []).filter(real)) : [];
    return { history, standings, entries, results: myResults.filter(real).map(tag), h2h: [...mateResults.filter(real).map(tag)], raceById, flair, dotd, rivalResults, market, numbers };
  }, [driver?.id]);
  useReveal(!!q.data);

  if (base.error || q.error) return <div className="wrap section"><ErrorBox error={base.error || q.error} /></div>;
  if (!base.data) return <div className="wrap section"><Loading rows={6} /></div>;
  if (!driver) return <NotFound />;
  const b = base.data;
  const team = b.team[driver.team_id] ?? (q.data && b.team[q.data.entries.filter((e) => e.driver_id === driver.id).sort((a, c) => c.season_id - a.season_id)[0]?.team_id]);

  const seasons = q.data ? b.seasons.map((s) => {
    const table = q.data.standings.filter((x) => x.season_id === s.id).sort((a, c) => c.points - a.points);
    const idx = table.findIndex((x) => x.driver_id === driver.id);
    if (idx < 0) return null;
    // Si pasó por más de un equipo, el de más carreras
    const runs = (t) => q.data.results.filter((r) => r.season_id === s.id && r.team_id === t && r.session === 'carrera').length;
    const e = q.data.entries.filter((x) => x.season_id === s.id && x.driver_id === driver.id).sort((x, y) => runs(y.team_id) - runs(x.team_id))[0];
    return { s, row: table[idx], pos: idx + 1, team: teamIn(b.team[e?.team_id], s.number) };
  }).filter(Boolean).reverse() : [];

  return (
    <>
      <section className={'team-hero' + (team && isLight(team.color_primary) ? ' lt' : '')} style={teamVars(team)}>
        <div className="wrap" style={{ display: 'grid', gap: 18, gridTemplateColumns: driver.photo_url ? '1fr auto' : '1fr', alignItems: 'end' }}>
          <div>
            <p className="kicker" style={{ color: '#a3a3b5' }}>{team?.name ?? 'Sin equipo'}{driver.nationality ? ` · ${driver.nationality}` : ''}</p>
            <h1 className="display h1">{driver.number != null && <span style={{ opacity: 0.55 }}>{driver.number} </span>}<Name name={driver.name} /></h1>
            {driver.code && <p className="display" style={{ fontSize: '1.6rem', margin: '6px 0 0' }}>{driver.code}</p>}
            {q.data?.flair?.catchphrase && <p className="flair-quote">«{q.data.flair.catchphrase}»</p>}
          </div>
          {driver.photo_url && <img src={img(driver.photo_url, 700)} alt={`Foto de ${driver.name}`} style={{ maxHeight: 220, width: 'auto' }} />}
        </div>
      </section>

      <div className="wrap section" style={{ paddingTop: 24 }}>
        <div className="grid side">
          <div>
            {driver.bio && <div className="prose reveal" style={{ marginBottom: 32 }}>{paragraphs(driver.bio).map((p, i) => <p key={i}>{p}</p>)}</div>}
            <DriverExtras driver={driver} base={b} color={undefined} />
            <BrandingHistory driverId={driver.id} />

            <h2 className="display h2 reveal" style={{ marginBottom: 12 }}>Temporadas</h2>
            {!q.data ? <Loading /> : !seasons.length ? <Empty title="Todavía no corrió" /> : (
              <div className="table-scroll reveal">
                <table className="tower">
                  <thead><tr><th scope="col">Temporada</th><th scope="col">Pos.</th><th scope="col" className="hide-sm">Equipo</th><th scope="col" className="num">Vict.</th><th scope="col" className="num">Podios</th><th scope="col" className="num">Puntos</th></tr></thead>
                  <tbody>
                    {seasons.map(({ s, row, pos, team: t }) => (
                      <tr key={s.id}>
                        <td><Link to={`/clasificacion?temporada=${s.id}`}>{s.name}</Link>{q.data.numbers[s.id] != null && <span className="faint tnum" title="Número que usó esa temporada"> #{q.data.numbers[s.id]}</span>}</td>
                        <td><Pos n={pos} /></td>
                        <td className="hide-sm"><div className="who"><Stripe team={t} />{t?.name ?? '—'}</div></td>
                        <td className="num">{row.wins}</td>
                        <td className="num">{row.podiums}</td>
                        <td className="pts">{fmtPts(row.points)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <h2 className="display h2 reveal" style={{ margin: '40px 0 12px' }}>Carrera por carrera</h2>
            {q.data && (q.data.results.length ? (
              <div className="table-scroll reveal">
                <table className="tower">
                  <thead><tr><th scope="col">Carrera</th><th scope="col">Resultado</th><th scope="col" className="num">Puntos</th></tr></thead>
                  <tbody>
                    {q.data.results.map((r) => ({ ...r, race: q.data.raceById[r.race_id] }))
                      .sort((a, c) => c.race.season_id - a.race.season_id || c.race.round - a.race.round || (a.session === 'sprint' ? 1 : -1))
                      .map((r) => (
                        <tr key={r.id}>
                          <td><Link to={`/carreras/${r.race_id}`}>{r.race.name}</Link> <span className="faint">{b.season[r.race.season_id]?.name.replace('Temporada ', 'T')}{r.session === 'sprint' ? ' · Sprint' : ''}</span></td>
                          <td>{r.position ? <Pos n={r.position} /> : <span className="tag">{r.status.toUpperCase()}</span>}{r.fastest_lap && <span className="tag red" style={{ marginLeft: 6 }}>VR</span>}</td>
                          <td className="pts">{fmtPts(r.points)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            ) : <Empty title="Sin resultados" />)}
          </div>

          <aside className="grid">
            {driver.active && (
              <div className="panel pad reveal">
                <h2 className="h3">Valoración pública</h2>
                <div className="display tnum" style={{ fontSize: '3.4rem', lineHeight: 1 }}>{driver.rating}<small className="faint" style={{ fontSize: '1rem' }}>/100</small></div>
                <div className="bar" style={{ margin: '10px 0 14px' }}><i style={{ width: `${driver.rating}%` }} /></div>
                <h3 className="faint" style={{ fontSize: '0.85rem', fontWeight: 700, marginBottom: 4 }}>Historial de cambios</h3>
                <ul className="log">
                  {(q.data?.history ?? []).map((h) => (
                    <li key={h.id} style={{ gridTemplateColumns: '1fr', padding: '8px 0' }}>
                      <span><b className="tnum">{h.old_rating ?? '—'} → {h.new_rating}</b> <span className="muted">por {h.changed_by_name}</span></span>
                      <time dateTime={h.changed_at}>{fmtStamp(h.changed_at)}</time>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {q.data?.market && driver.active && (
              <div className="panel pad reveal">
                <h2 className="h3">Mercado y contrato</h2>
                <dl className="market-facts">
                  <div><dt>Precio</dt><dd>{q.data.market.asking_price_m != null ? `$ ${Number(q.data.market.asking_price_m).toLocaleString('es-AR', { maximumFractionDigits: 2 })} M` : <span className="faint">No disponible</span>}</dd></div>
                  {q.data.market.release_clause_m != null && <div><dt>Cláusula de salida</dt><dd>{`$ ${Number(q.data.market.release_clause_m).toLocaleString('es-AR', { maximumFractionDigits: 2 })} M`}</dd></div>}
                  {q.data.market.contract_until && <div><dt>Contrato hasta</dt><dd>{q.data.market.contract_until}</dd></div>}
                  {q.data.market.contract_role && <div><dt>Rol</dt><dd>{{ titular: 'Titular', reserva: 'Reserva', probador: 'Probador' }[q.data.market.contract_role] ?? q.data.market.contract_role}</dd></div>}
                  {q.data.market.contract_option && <div><dt>Opción</dt><dd>{q.data.market.contract_option}</dd></div>}
                </dl>
                <p className="faint" style={{ margin: '8px 0 0', fontSize: '0.82rem' }}>Lo carga el jefe del equipo. Mirá todas las fichas en <Link to="/mercado">Mercado de pilotos</Link>.</p>
              </div>
            )}
            {q.data && (
              <div className="panel pad reveal flair-card">
                <h2 className="h3" style={{ marginTop: 0 }}>Casco y perfil</h2>
                {driver.helmet_url && !q.data.flair?.helmet_pattern ? <img src={img(driver.helmet_url, 800)} alt={`Casco de ${driver.name}`} /> : <Helmet flair={q.data.flair} fallback={team?.color_primary} number={driver.number} size={200} title={`Casco de ${driver.name}`} />}
                {(q.data.flair?.celebration || q.data.flair?.walkout_song) && (
                  <dl className="market-facts">
                    {q.data.flair.celebration && <div><dt>Festejo</dt><dd>{q.data.flair.celebration}</dd></div>}
                    {q.data.flair.walkout_song && <div><dt>Canción de entrada</dt><dd>🎵 {q.data.flair.walkout_song}</dd></div>}
                  </dl>
                )}
                {!q.data.flair && <p className="faint" style={{ fontSize: '0.8rem', margin: '6px 0 0' }}>El piloto puede elegir su casco, frase, festejo y rival desde Mi cuenta.</p>}
              </div>
            )}
            {q.data && (
              <div className="panel pad reveal">
                <h2 className="h3" style={{ marginTop: 0 }}>Logros</h2>
                <Achievements list={achievementsOf(q.data.results, q.data.dotd)} />
              </div>
            )}
            {q.data?.flair?.rival_id && b.driver[q.data.flair.rival_id] && (
              <div className="panel pad reveal">
                <h2 className="h3" style={{ marginTop: 0 }}>Rivalidad</h2>
                <RivalDuel me={driver} rival={b.driver[q.data.flair.rival_id]} myResults={q.data.results} rivalResults={q.data.rivalResults} />
              </div>
            )}
            {driver.helmet_url && q.data?.flair?.helmet_pattern && <figure className="panel pad reveal" style={{ margin: 0 }}><img src={img(driver.helmet_url, 800)} alt={`Casco de ${driver.name}`} /><figcaption className="faint">Casco</figcaption></figure>}
            <div className="panel pad reveal">
              <h2 className="h3" style={{ marginBottom: 10 }}>Contra el compañero</h2>
              {q.data ? <HeadToHead b={b} driver={driver} entries={q.data.entries} results={[...q.data.results, ...q.data.h2h]} /> : <Loading rows={2} />}
              <p style={{ margin: '14px 0 0' }}><Link className="btn small ghost" to={`/comparar?a=${driver.slug}`}>Comparar con otro piloto</Link></p>
            </div>
          </aside>
        </div>
      </div>
    </>
  );
}
