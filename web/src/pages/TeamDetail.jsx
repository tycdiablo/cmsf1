import { Suspense, useState } from 'react';
import { lazyPage } from '../lib/lazyPage';
import { img } from '../lib/img';
import { Link, useParams } from 'react-router-dom';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { teamVars, isLight, paragraphs, fmtPts, safeUrl } from '../lib/format';
import { Loading, ErrorBox, Empty, Pos, LogoPlate } from '../components/ui';
import { useReveal } from '../lib/reveal';
import NotFound from './NotFound';
import { TeamExtras } from '../components/ProfileExtras';
import BrandingHistory from '../components/BrandingHistory';
import { ATTRS } from '../lib/carAttrs';

const CarViewer = lazyPage(() => import('../components/CarViewer'));

const BAND = { alto: 'Alto', medio: 'Medio', bajo: 'Bajo', parejo: 'Parejo' };

/** Rendimiento público: rangos por atributo (no valores exactos) y puesto del auto carrera a carrera. */
function TeamPerformance({ team, season }) {
  const q = useQuery(`perf:${season.id}:${team.id}`, async () => {
    const [bands, trend, races] = await Promise.all([
      supabase.rpc('car_bands', { p_season: season.id }).then(must),
      supabase.rpc('car_trend', { p_season: season.id }).then(must),
      supabase.from('races').select('id, round, name').eq('season_id', season.id).order('round').then(must),
    ]);
    return { bands: bands.filter((x) => x.team_id === team.id), trend, races, teams: new Set(trend.map((t) => t.team_id)).size };
  }, [team.id, season.id]);
  if (!q.data) return null;
  const { bands, trend, races, teams } = q.data;
  const mine = races.map((r) => ({ r, rank: trend.find((t) => t.race_id === r.id && t.team_id === team.id)?.rank })).filter((x) => x.rank);
  const W = 600, H = 160, n = Math.max(teams, 2);
  const x = (i) => 30 + (i / Math.max(1, mine.length - 1)) * (W - 60), y = (rank) => 16 + ((rank - 1) / (n - 1)) * (H - 32);
  return (
    <section className="section" aria-labelledby="perf">
      <h2 id="perf" className="h2" style={{ marginBottom: 6 }}>Rendimiento del auto</h2>
      <p className="muted" style={{ marginTop: 0 }}>Para cuidar el secreto de cada equipo se muestran rangos, no números. Los valores exactos se publican al terminar la temporada.</p>
      {bands.length ? (
        <div className="grid two">
          <dl className="attr-list" style={{ marginTop: 0 }}>
            {ATTRS.map(([k, l]) => {
              const bd = bands.find((x) => x.attr === k)?.band ?? 'parejo';
              return <div key={k}><dt>{l}</dt><dd><span className={'band ' + bd}>{BAND[bd]}</span></dd></div>;
            })}
          </dl>
          <div>
            {mine.length > 1 ? (
              <svg viewBox={`0 0 ${W} ${H}`} className="pos-chart" role="img" aria-label="Puesto del auto en la grilla carrera a carrera">
                <polyline fill="none" stroke={team.color_primary} strokeWidth="3" points={mine.map((m, i) => `${x(i)},${y(m.rank)}`).join(' ')} />
                {mine.map((m, i) => <g key={m.r.id}><circle cx={x(i)} cy={y(m.rank)} r="4" fill={team.color_primary} /><text x={x(i)} y={H - 2} fontSize="10" textAnchor="middle" fill="currentColor">R{m.r.round}</text></g>)}
              </svg>
            ) : <p className="faint">El puesto del auto en la grilla se muestra desde la segunda carrera.</p>}
          </div>
        </div>
      ) : <p className="faint">Sin datos todavía.</p>}
    </section>
  );
}

export default function TeamDetail() {
  const { slug } = useParams();
  const base = useBase();
  const team = base.data?.teams.find((t) => t.slug === slug);
  const q = useQuery(team ? `team:${team.id}` : null, async () => {
    const [sponsors, photos, standings, entries] = await Promise.all([
      supabase.from('sponsors').select('*').eq('team_id', team.id).order('sort').then(must),
      supabase.from('team_photos').select('*').eq('team_id', team.id).order('sort').then(must),
      supabase.from('constructor_standings').select('*').then(must),
      supabase.from('season_entries').select('*').eq('team_id', team.id).then(must),
    ]);
    return { sponsors, photos, standings, entries };
  }, [team?.id]);
  const [zoom, setZoom] = useState(null);
  useReveal(!!q.data);

  if (base.error) return <div className="wrap section"><ErrorBox error={base.error} /></div>;
  if (!base.data) return <div className="wrap section"><Loading rows={6} /></div>;
  if (!team) return <NotFound />;
  const b = base.data;
  const drivers = b.drivers.filter((d) => d.active && d.team_id === team.id);

  const seasonRows = q.data ? b.seasons.map((s) => {
    const table = q.data.standings.filter((x) => x.season_id === s.id).sort((a, c) => c.points - a.points);
    const idx = table.findIndex((x) => x.team_id === team.id);
    const names = q.data.entries.filter((e) => e.season_id === s.id).map((e) => b.driver[e.driver_id]?.name);
    return idx < 0 && !names.length ? null : { s, row: table[idx], pos: idx + 1, names };
  }).filter(Boolean).reverse() : [];

  return (
    <>
      <section className={'team-hero' + (isLight(team.color_primary) ? ' lt' : '')} style={teamVars(team)}>
        <div className="wrap">
          <div>
            <p className="kicker" style={{ color: '#a3a3b5' }}>{team.active ? `${b.current?.name}` : 'Equipo de temporadas anteriores'}{team.sponsor_title ? ` · Patrocinado por ${team.sponsor_title}` : ''}</p>
            <h1 className="display h1">{team.full_name || team.name}</h1>
            {team.motto && <p style={{ margin: '10px 0 0', color: '#c9c9d6', fontStyle: 'italic' }}>«{team.motto}»</p>}
            {(team.aliases ?? []).length > 0 && <p className="kicker" style={{ color: '#a3a3b5', margin: '8px 0 0' }}>Antes: {team.aliases.map((a) => `${a.name} (T${a.seasons.join(', T')})`).join(' · ')}</p>}
          </div>
          {team.logo_url && <LogoPlate team={team} />}
        </div>
      </section>

      <div className="wrap section" style={{ paddingTop: 24 }}>
        <dl className="facts reveal">
          <div><dt>Jefe de equipo</dt><dd>{team.principal_name ?? '—'}</dd></div>
          <div><dt>Base</dt><dd>{team.base ?? 'A confirmar'}</dd></div>
          <div><dt>Fundación</dt><dd>{team.founded ?? 'A confirmar'}</dd></div>
          <div><dt>Colores</dt><dd><span className="swatch" style={{ background: team.color_primary }} /> <span className="swatch" style={{ background: team.color_secondary }} /></dd></div>
        </dl>

        <div className="grid side section" style={{ paddingTop: 32 }}>
          <div className="reveal">
            <h2 className="display h2" style={{ marginBottom: 12 }}>Historia</h2>
            {team.history ? <div className="prose">{paragraphs(team.history).map((p, i) => <p key={i}>{p}</p>)}</div>
              : <p className="muted">La historia del equipo se carga desde el panel.</p>}
          </div>
          <div className="reveal">
            <h2 className="h3" style={{ marginBottom: 8 }}>Pilotos {b.current?.name}</h2>
            {drivers.length ? (
              <div className="driver-list" style={teamVars(team)}>
                {drivers.map((d) => (
                  <Link key={d.id} to={`/pilotos/${d.slug}`} className="driver-row">
                    <span className="driver-num">{d.number ?? '–'}</span>
                    <strong>{d.name}</strong>
                    <span className="rating">{d.rating}<small>/100</small></span>
                  </Link>
                ))}
              </div>
            ) : <Empty title="Pilotos a confirmar" />}
          </div>
        </div>

        {q.data?.sponsors.length > 0 && (
          <div className="sponsor-row stagger" style={{ marginTop: 40 }} aria-label="Sponsors">
            {q.data.sponsors.map((s, i) => {
              const inner = s.logo_url ? <img src={img(s.logo_url, 400)} alt={s.name} /> : <span className="name">{s.name}</span>;
              return (
                <span key={s.id} className="reveal" style={{ '--i': i }}>
                  {safeUrl(s.url) ? <a href={safeUrl(s.url)} target="_blank" rel="noreferrer noopener">{inner}</a> : inner}
                </span>
              );
            })}
          </div>
        )}

        <section className="section" aria-labelledby="look">
          <h2 id="look" className="display h2" style={{ marginBottom: 12 }}>Auto, cascos y traje</h2>
          <div className="grid three">
            <figure className="reveal" style={{ margin: 0 }}>
              {team.livery_url ? <img src={img(team.livery_url, 1600)} alt={`Livery de ${team.name}`} /> : <div className="slot">Livery del auto<br />(pendiente)</div>}
              <figcaption className="faint" style={{ marginTop: 6 }}>Livery</figcaption>
            </figure>
            {team.suit_url && (
              <figure className="reveal" style={{ margin: 0 }}>
                <img src={img(team.suit_url, 1000)} alt={`Traje de ${team.name}`} />
                <figcaption className="faint" style={{ marginTop: 6 }}>Traje</figcaption>
              </figure>
            )}
            <div className="reveal">
              <Suspense fallback={<div className="slot">Cargando el auto 3D…</div>}><CarViewer team={team} height={260} /></Suspense>
            </div>
          </div>
          {drivers.some((d) => d.helmet_url) && (
            <div className="grid three" style={{ marginTop: 16 }}>
              {drivers.filter((d) => d.helmet_url).map((d) => (
                <figure key={d.id} className="reveal" style={{ margin: 0 }}><img src={img(d.helmet_url, 800)} alt={`Casco de ${d.name}`} /><figcaption className="faint">Casco de {d.name}</figcaption></figure>
              ))}
            </div>
          )}
        </section>

        {q.data?.photos.length > 0 && (
          <section className="section" aria-labelledby="fotos">
            <h2 id="fotos" className="display h2" style={{ marginBottom: 12 }}>Fotos</h2>
            <div className="gallery">
              {q.data.photos.map((p) => (
                <button key={p.id} onClick={() => setZoom(p)} aria-label={`Ampliar foto${p.caption ? `: ${p.caption}` : ''}`}>
                  <img src={img(p.url, 900)} alt={p.caption ?? ''} loading="lazy" />
                </button>
              ))}
            </div>
          </section>
        )}

        <TeamExtras team={team} base={b} />
        <BrandingHistory teamId={team.id} />

        {team.active && b.current && <TeamPerformance team={team} season={b.current} />}

        <section className="section" aria-labelledby="temps">
          <h2 id="temps" className="display h2" style={{ marginBottom: 12 }}>Temporada por temporada</h2>
          {!q.data ? <Loading /> : !seasonRows.length ? <Empty title="Todavía sin historial" /> : (
            <div className="table-scroll reveal">
              <table className="tower">
                <thead><tr><th scope="col">Temporada</th><th scope="col">Pos.</th><th scope="col" className="hide-sm">Pilotos</th><th scope="col" className="num">Victorias</th><th scope="col" className="num">Puntos</th></tr></thead>
                <tbody>
                  {seasonRows.map(({ s, row, pos, names }) => (
                    <tr key={s.id}>
                      <td><Link to={`/clasificacion?temporada=${s.id}`}>{s.name}</Link>{teamIn(team, s.number).name !== team.name && <span className="faint"> · como {teamIn(team, s.number).name}</span>}</td>
                      <td>{row ? <Pos n={pos} /> : '—'}</td>
                      <td className="hide-sm muted">{names.join(', ')}</td>
                      <td className="num">{row?.wins ?? 0}</td>
                      <td className="pts">{fmtPts(row?.points ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="faint" style={{ fontSize: '0.85rem' }}>En temporadas importadas, los puntos de constructores se recalculan con los resultados carrera por carrera.</p>
            </div>
          )}
        </section>
      </div>

      {zoom && (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label="Foto ampliada" onClick={() => setZoom(null)} onKeyDown={(e) => e.key === 'Escape' && setZoom(null)}>
          <button className="icon-btn close" autoFocus onClick={() => setZoom(null)}>Cerrar</button>
          <figure style={{ margin: 0 }}>
            <img src={img(zoom.url, 2000)} alt={zoom.caption ?? ''} />
            {zoom.caption && <figcaption style={{ color: '#ddd', marginTop: 8 }}>{zoom.caption}</figcaption>}
          </figure>
        </div>
      )}
    </>
  );
}
