import { Link, useSearchParams } from 'react-router-dom';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtPts } from '../lib/format';
import { ATTRS, attrsOf, hasAttrs } from '../lib/attrs';
import { cumulative, duels, statsOf, teammates, weekends } from '../lib/h2h';
import { Loading, ErrorBox, Empty, PageHead, Stripe, DriverLink } from '../components/ui';
import LineChart from '../components/LineChart';
import ShareImageButton from '../components/ShareImageButton';

const COLORS = ['#e10600', '#1f7ae0']; // rojo y azul: comprobados para daltónicos y contra los dos fondos
const RESULT = 'race_id, driver_id, team_id, session, position, grid, status, points, fastest_lap, races!inner(season_id, round, name, seasons!inner(hidden))';
const flat = (l) => l.map(({ races, ...r }) => ({ ...r, season_id: races.season_id, round: races.round, name: races.name }));
const one = (n) => (n == null ? '—' : n.toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
const signed = (n) => (n == null ? '—' : `${n > 0 ? '+' : ''}${one(n)}`);
const short = (name) => name.replace(/temporada\s*/i, 'T');

/** Clasificaciones de esas filas: las de Formula Game Companion y las corridas en la página */
async function qualiOf(filter) {
  const [old, now] = await Promise.all([
    filter(supabase.from('historic_quali').select('race_id, driver_id, session, position, races!inner(season_id)')).then(must),
    filter(supabase.from('qualifying_results').select('race_id, driver_id, pos, race_sims!inner(session, status), races!inner(season_id)'))
      .eq('race_sims.status', 'terminada').in('race_sims.session', ['clasificacion', 'clasificacion_sprint']).then(must),
  ]);
  return [...old.map((x) => ({ race_id: x.race_id, driver_id: x.driver_id, session: x.session, pos: x.position })),
    ...now.map((x) => ({ race_id: x.race_id, driver_id: x.driver_id, session: x.race_sims.session, pos: x.pos }))];
}

function Dot({ i }) { return <i className="h2h-dot" style={{ background: COLORS[i] }} aria-hidden="true" />; }

/** Duelo: una barra partida entre los dos */
function Duel({ label, v, names, fmt = (x) => x, hint }) {
  const sum = v[0] + v[1];
  return (
    <div className="h2h-duel" title={hint}>
      <b className={'tnum' + (v[0] > v[1] ? ' win' : '')}>{fmt(v[0])}</b><span>{label}</span><b className={'tnum' + (v[1] > v[0] ? ' win' : '')}>{fmt(v[1])}</b>
      <div className="h2h-split" role="img" aria-label={`${label}: ${names[0]} ${fmt(v[0])}, ${names[1]} ${fmt(v[1])}`}>
        {sum === 0 ? <i style={{ flex: 1, background: 'var(--panel-2)' }} /> : v.map((x, i) => x > 0 && <i key={i} style={{ flex: x, background: COLORS[i] }} />)}
      </div>
    </div>
  );
}

/** Barras espejadas desde el medio: a la izquierda el primero, a la derecha el segundo */
function Mirror({ rows, names, max }) {
  const top = max ?? Math.max(1, ...rows.flatMap(([, v]) => v.map((x) => x ?? 0)));
  return (
    <div className="h2h-mirror">
      {rows.map(([label, v, hint]) => (
        <div key={label} title={`${label}: ${names[0]} ${v[0] ?? '—'}, ${names[1]} ${v[1] ?? '—'}${hint ? `. ${hint}` : ''}`}>
          <span className="lab">{label}</span>
          {[0, 1].map((i) => (
            <span key={i} className={i ? 'side r' : 'side'}>
              <b className="tnum">{v[i] ?? '—'}</b><span className="bar"><i style={{ width: `${((v[i] ?? 0) / top) * 100}%`, background: COLORS[i] }} /></span>
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

const Legend = ({ names }) => <p className="h2h-legend">{names.map((n, i) => <span key={i}><Dot i={i} />{n}</span>)}</p>;

function Pair({ b, ids, sid, setParams }) {
  const q = useQuery(`h2h:${ids.join('-')}`, async () => {
    const mine = (x) => x.in('driver_id', ids);
    const [res, st, hist, quali] = await Promise.all([
      mine(supabase.from('race_results').select(RESULT)).eq('races.seasons.hidden', false).in('session', ['carrera', 'sprint']).then(must),
      mine(supabase.from('driver_standings').select('season_id, driver_id, points, poles, adjustments, official_total, computed_points')).then(must),
      mine(supabase.from('driver_rating_history').select('driver_id, new_rating, changed_at')).order('changed_at').then(must),
      qualiOf(mine),
    ]);
    return { res: flat(res), st, hist, quali };
  }, [ids.join('-')]);
  if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data) return <Loading rows={8} />;

  const names = ids.map((id) => b.driver[id].name), codes = ids.map((id) => b.driver[id].code ?? b.driver[id].name.slice(0, 3).toUpperCase());
  const order = Object.fromEntries(b.seasons.map((s) => [s.id, s.number]));
  const all = weekends(q.data.res, q.data.quali, ids, order);
  const seasons = b.seasons.filter((s) => all.some((w) => w.season === s.id));
  const scope = seasons.some((s) => s.id === sid) ? sid : null;
  const ws = scope ? all.filter((w) => w.season === scope) : all;
  const d = duels(ws), S = [0, 1].map((i) => statsOf(ws, i));
  const table = (i, k) => q.data.st.filter((x) => x.driver_id === ids[i] && order[x.season_id] && (!scope || x.season_id === scope)).reduce((a, x) => a + Number(x[k] ?? 0), 0);
  const official = [0, 1].map((i) => table(i, 'points'));
  const differs = official.some((p, i) => p !== S[i].points);
  const tag = (w) => `${scope ? '' : `${short(b.season[w.season].name)} · `}F${w.round}`;
  const at = (x) => (Number.isInteger(x) && ws[x] ? tag(ws[x]) : '');
  const line = (f, tip) => [0, 1].map((i) => ({ key: i, label: names[i], color: COLORS[i], points: ws.map((w, x) => ({ x, y: f(w, i, x), tip: tip?.(w, i), mark: COLORS[i] })).filter((p) => p.y != null) }));
  const acc = cumulative(ws);
  const attrs = ids.map((id) => attrsOf(b.driver[id]));
  const days = q.data.hist.map((h) => ({ i: ids.indexOf(h.driver_id), x: Date.parse(h.changed_at), y: h.new_rating }));
  const day = (t) => new Date(t).toLocaleDateString('es-AR', { day: 'numeric', month: 'numeric' });

  // [etiqueta, valores, cómo se escribe, 1 = gana el más alto · -1 = gana el más bajo · 0 = no compite]
  const rows = [
    ['Carreras', 'starts', String, 0], ['Puntos', official, fmtPts, 1], ['Puntos por carrera', official.map((p, i) => (S[i].starts ? p / S[i].starts : null)), one, 1],
    ['Victorias', 'wins', String, 1], ['Podios', 'podiums', String, 1], ['Entre los diez', 'top10', String, 1], ['Poles', [table(0, 'poles'), table(1, 'poles')], String, 1],
    ['Vueltas rápidas', 'fast', String, 1], ['Mejor resultado', 'best', (x) => (x == null ? '—' : `P${x}`), -1], ['Llegada promedio', 'avgFinish', one, -1],
    ['Clasificación promedio', 'avgQuali', one, -1], ['Puestos ganados por carrera', 'gained', signed, 1], ['Abandonos', 'dnf', String, -1],
    ['Racha más larga en los puntos', 'streak', String, 1], ['Sprints ganadas', 'sprintWins', String, 1],
  ].map(([l, v, f, dir]) => { const x = Array.isArray(v) ? v : S.map((s) => s[v]); const w = !dir || x[0] == null || x[1] == null || x[0] === x[1] ? null : (x[0] - x[1]) * dir > 0 ? 0 : 1; return [l, x.map(f), w]; });
  const duelRows = [
    ['Carrera', d.carrera, String, 'Quién terminó adelante. Si uno abandonó, gana el que llegó; si abandonaron los dos, no cuenta.'], ['Carrera, llegando los dos', d.ambos, String, 'Sin contar los abandonos.'],
    ['Clasificación', d.clasificacion, String], ...(d.sprint[0] + d.sprint[1] ? [['Sprint', d.sprint, String]] : []), ['Puntos sumados', d.puntos, fmtPts, 'En las carreras y sprints que corrieron los dos.'],
  ];
  const wide = window.innerWidth < 700 ? 360 : 560; // para que los números de los ejes se lean también en el celular
  const cell = (r) => (!r ? '—' : r.position ?? { dnf: 'AB', dns: 'NL', dsq: 'DQ' }[r.status] ?? '—');

  return (
    <div className="grid">
      <div className="h2h-heads">
        {ids.map((id, i) => {
          const dr = b.driver[id], t = b.team[dr.team_id];
          return (
            <div key={id} className="panel pad" style={{ borderTop: `4px solid ${COLORS[i]}` }}>
              <h2 className="h3" style={{ margin: 0 }}><DriverLink driver={dr} /></h2>
              <span className="muted">{t?.name ?? 'Sin equipo'}{dr.number != null && ` · #${dr.number}`}</span>
              {dr.active && dr.rating != null && <p style={{ margin: '6px 0 0' }}><b className="display tnum" style={{ fontSize: '2rem' }}>{dr.rating}</b> <span className="faint">valoración</span></p>}
            </div>
          );
        })}
      </div>
      <div className="btn-row">
        <div className="seg" role="group" aria-label="Temporada">
          <button type="button" className={!scope ? 'on' : ''} aria-pressed={!scope} onClick={() => setParams({ temporada: null })}>Todas</button>
          {seasons.map((s) => <button key={s.id} type="button" className={scope === s.id ? 'on' : ''} aria-pressed={scope === s.id} onClick={() => setParams({ temporada: s.id })}>{short(s.name)}</button>)}
        </div>
        <ShareImageButton label="Compartir" build={() => ({
          title: 'Cara a cara', even: true, subtitle: `${names.join(' vs. ')} · ${scope ? b.season[scope].name : 'Todas las temporadas'}`, file: `cara-a-cara-${ids.map((id) => b.driver[id].slug).join('-')}`, columns: codes,
          rows: [...(d.juntos ? duelRows.map(([l, v, f]) => ({ pos: '', name: l, team: 'Duelo directo', color: v[0] === v[1] ? '#888888' : COLORS[v[0] > v[1] ? 0 : 1], values: v.map(f) })) : []),
            ...rows.slice(0, 13).map(([l, v, w]) => ({ pos: '', name: l, team: '', color: w == null ? '#888888' : COLORS[w], values: v }))],
        })} />
      </div>

      <section className="panel pad">
        <h2 className="h3" style={{ marginTop: 0 }}>Duelo directo</h2>
        {!d.juntos ? <Empty title="Nunca corrieron juntos">{scope ? 'En esa temporada no coincidieron en ninguna carrera.' : 'No coincidieron en ninguna carrera.'}</Empty> : (
          <>
            <Legend names={names} />
            {duelRows.map(([l, v, f, hint]) => <Duel key={l} label={l} v={v} names={names} fmt={f} hint={hint} />)}
            <p className="faint" style={{ margin: '10px 0 0', fontSize: '0.85rem' }}>{d.juntos === 1 ? 'Una carrera' : `${d.juntos} carreras`} con los dos en pista. Si uno abandona, gana el que llegó.{ws.some((w) => w.grilla) && ' Donde no hay clasificación cargada se usa el lugar de largada.'}</p>
          </>
        )}
      </section>

      <div className="cmp-grid">
        <section className="panel pad">
          <h2 className="h3" style={{ marginTop: 0 }}>Los números</h2>
          <div className="table-scroll">
            <table className="tower h2h-table">
              <thead><tr><th scope="col"><span className="sr-only">Dato</span></th>{codes.map((n, i) => <th key={i} scope="col" className="num" title={names[i]}><Dot i={i} />{n}</th>)}</tr></thead>
              <tbody>{rows.map(([l, v, w]) => <tr key={l}><th scope="row">{l}</th>{v.map((x, i) => <td key={i} className={'num tnum' + (w === i ? ' win' : '')}>{x}{w === i && <span className="sr-only"> (mejor)</span>}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </section>
        <div className="grid" style={{ alignContent: 'start' }}>
          <section className="panel pad">
            <h2 className="h3" style={{ marginTop: 0 }}>Dónde terminan</h2>
            <Legend names={names} />
            <Mirror names={names} rows={['Victoria', '2.º y 3.º', '4.º a 10.º', '11.º o peor', 'No llegó'].map((l, k) => [l, S.map((s) => s.spread[k])])} />
          </section>
          {ids.every((id) => hasAttrs(b.driver[id])) && (
            <section className="panel pad">
              <h2 className="h3" style={{ marginTop: 0 }}>Atributos de hoy</h2>
              <Legend names={names} />
              <Mirror names={names} max={100} rows={ATTRS.map(([k, l, h]) => [l, attrs.map((a) => a[k]), h])} />
            </section>
          )}
        </div>
      </div>

      <div className="cmp-grid">
        <section className="panel pad"><LineChart width={wide} title="Puntos acumulados" series={line((w, i, x) => acc[x][i], (w) => w.name)} xFmt={at} yMin={0} yFmt={fmtPts} />
          {differs && <p className="faint" style={{ fontSize: '0.82rem', margin: '6px 0 0' }}>Suma carrera por carrera, sin los descuentos ni ajustes de la tabla.</p>}</section>
        <section className="panel pad"><LineChart width={wide} title="Llegada en carrera" series={line((w, i) => (w.carrera[i]?.status === 'fin' ? w.carrera[i].position : null), (w) => w.name)} xFmt={at} yInvert yFmt={(y) => (Number.isInteger(y) && y > 0 ? `P${y}` : '')} />
          <p className="faint" style={{ fontSize: '0.82rem', margin: '6px 0 0' }}>Arriba es mejor. Los abandonos no se dibujan.</p></section>
        <section className="panel pad"><LineChart width={wide} title="Clasificación" series={line((w, i) => w.q[i], (w) => w.name)} xFmt={at} yInvert yFmt={(y) => (Number.isInteger(y) && y > 0 ? `P${y}` : '')} /></section>
        {days.length > 1 && <section className="panel pad"><LineChart width={wide} title="Valoración en el tiempo" xFmt={day} yFmt={(y) => (Number.isInteger(y) ? y : '')}
          series={[0, 1].map((i) => ({ key: i, label: names[i], color: COLORS[i], points: days.filter((h) => h.i === i).map((h) => ({ ...h, mark: COLORS[i] })) }))} /></section>}
      </div>

      {!scope && seasons.length > 1 && (
        <section>
          <h2 className="h3">Temporada por temporada</h2>
          <div className="table-scroll"><table className="tower">
            <thead><tr><th scope="col">Temporada</th><th scope="col" className="num">Carrera</th><th scope="col" className="num">Clasif.</th>{codes.map((c, i) => <th key={i} scope="col" className="num"><Dot i={i} />Pts {c}</th>)}</tr></thead>
            <tbody>{[...seasons].reverse().map((s) => {
              const x = duels(all.filter((w) => w.season === s.id));
              return <tr key={s.id}><td>{s.name}</td><td className="num tnum">{x.juntos ? x.carrera.join(' – ') : '—'}</td><td className="num tnum">{x.juntos ? x.clasificacion.join(' – ') : '—'}</td>
                {ids.map((id) => { const r = q.data.st.find((y) => y.driver_id === id && y.season_id === s.id); return <td key={id} className="num tnum">{r ? fmtPts(r.points) : '—'}</td>; })}</tr>;
            })}</tbody>
          </table></div>
        </section>
      )}

      <details className="panel pad">
        <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Carrera por carrera ({ws.length})</summary>
        <div className="table-scroll" style={{ marginTop: 10 }}><table className="tower h2h-table">
          <thead><tr><th scope="col">Gran Premio</th>{codes.flatMap((c, i) => [<th key={`q${i}`} scope="col" className="num"><Dot i={i} />{c} clasif.</th>, <th key={`r${i}`} scope="col" className="num">{c} carrera</th>])}</tr></thead>
          <tbody>{[...ws].reverse().map((w) => {
            const x = duels([w]);
            return <tr key={w.id}><td><Link to={`/carreras/${w.id}`}>{w.name}</Link> <span className="faint">{tag(w)}</span></td>
              {[0, 1].flatMap((i) => [<td key={`q${i}`} className={'num tnum' + (x.clasificacion[i] ? ' win' : '')}>{w.q[i] ?? '—'}</td>, <td key={`r${i}`} className={'num tnum' + (x.carrera[i] ? ' win' : '')}>{cell(w.carrera[i])}</td>])}</tr>;
          })}</tbody>
        </table></div>
        <p className="faint" style={{ fontSize: '0.82rem', margin: '8px 0 0' }}>AB: abandonó · NL: no largó · DQ: descalificado.</p>
      </details>
    </div>
  );
}

function Mates({ b, sid, setParams }) {
  const season = b.seasons.find((s) => s.id === sid) ?? b.current;
  const q = useQuery(`h2h:mates:${season.id}`, async () => {
    const of = (x) => x.eq('races.season_id', season.id);
    const [res, quali] = await Promise.all([of(supabase.from('race_results').select(RESULT)).in('session', ['carrera', 'sprint']).then(must), qualiOf(of)]);
    return teammates(flat(res), quali, { [season.id]: 1 });
  }, [season.id]);
  const list = (q.data ?? []).filter((p) => p.ids.every((id) => b.driver[id])).sort((x, y) => y.d.puntos[0] + y.d.puntos[1] - x.d.puntos[0] - x.d.puntos[1]);
  return (
    <>
      <div style={{ marginBottom: 16 }}><div className="seg" role="group" aria-label="Temporada">
        {b.seasons.map((s) => <button key={s.id} type="button" className={season.id === s.id ? 'on' : ''} aria-pressed={season.id === s.id} onClick={() => setParams({ temporada: s.id })}>{short(s.name)}</button>)}
      </div></div>
      {q.error ? <ErrorBox error={q.error} /> : !q.data ? <Loading rows={6} /> : !list.length ? <Empty title="Todavía no hay duelos en esta temporada" /> : (
        <div className="cmp-grid">
          {list.map((p) => {
            const names = p.ids.map((id) => b.driver[id].name), t = teamIn(b.team[p.team], season.number);
            return (
              <section key={p.key} className="panel pad">
                <div className="who" style={{ marginBottom: 6 }}><Stripe team={t} /><div><b>{t?.name}</b><div className="sub">{p.d.juntos === 1 ? '1 carrera juntos' : `${p.d.juntos} carreras juntos`}</div></div></div>
                <p className="h2h-legend" style={{ justifyContent: 'space-between' }}>{p.ids.map((id, i) => <span key={id}><Dot i={i} /><DriverLink driver={b.driver[id]} /></span>)}</p>
                <Duel label="Carrera" v={p.d.carrera} names={names} /><Duel label="Clasificación" v={p.d.clasificacion} names={names} />
                {p.d.sprint[0] + p.d.sprint[1] > 0 && <Duel label="Sprint" v={p.d.sprint} names={names} />}
                <Duel label="Puntos" v={p.d.puntos} names={names} fmt={fmtPts} />
                <button type="button" className="btn small ghost" style={{ marginTop: 10 }} onClick={() => { setParams({ a: b.driver[p.ids[0]].slug, b: b.driver[p.ids[1]].slug, ver: null }); window.scrollTo(0, 0); }}>Ver la comparación completa</button>
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}

function Pick({ b }) {
  const [params, set] = useSearchParams();
  const setParams = (o) => set((p) => { const n = new URLSearchParams(p); for (const [k, v] of Object.entries(o)) if (v == null) n.delete(k); else n.set(k, v); return n; }, { replace: true });
  const drivers = b.drivers;
  const picked = ['a', 'b'].map((k) => drivers.find((d) => d.slug === params.get(k)));
  const need = !picked[0] || !picked[1];
  // Sin elegir: los dos primeros del campeonato; con uno solo, contra su compañero
  const top = useQuery(need ? `h2h:top:${b.current.id}` : null, () => supabase.from('driver_standings').select('driver_id').eq('season_id', b.current.id).order('points', { ascending: false }).limit(3).then(must), [need]);
  const lead = (top.data ?? []).map((x) => b.driver[x.driver_id]).filter(Boolean);
  const fill = (other) => drivers.find((d) => other?.team_id && d.id !== other.id && d.active && d.role_kind === 'titular' && d.team_id === other.team_id) ?? lead.find((d) => d.id !== other?.id);
  const one = picked[0] ?? (picked[1] ? fill(picked[1]) : lead[0]);
  const two = picked[1] ?? (picked[0] ? fill(picked[0]) : lead[1]);
  const mates = params.get('ver') === 'companeros';
  const sid = Number(params.get('temporada')) || null;
  const pair = [one, two];
  const sorted = [...drivers].sort((x, y) => Number(y.active) - Number(x.active) || x.name.localeCompare(y.name, 'es'));
  return (
    <>
      <div style={{ marginBottom: 16 }}><div className="seg" role="tablist">
        <button type="button" role="tab" aria-selected={!mates} className={!mates ? 'on' : ''} onClick={() => setParams({ ver: null })}>Dos pilotos</button>
        <button type="button" role="tab" aria-selected={mates} className={mates ? 'on' : ''} onClick={() => setParams({ ver: 'companeros' })}>Compañeros de equipo</button>
      </div></div>
      {mates ? <Mates b={b} sid={sid} setParams={setParams} /> : (
        <>
          <div className="h2h-pick">
            {pair.map((d, i) => (
              <label key={i}><span className="sr-only">Piloto {i + 1}</span>
                <select className="inline" value={d?.slug ?? ''} onChange={(e) => setParams({ a: one?.slug, b: two?.slug, [i ? 'b' : 'a']: e.target.value })}>
                  {!d && <option value="">Elegí un piloto</option>}
                  <optgroup label="Corren ahora">{sorted.filter((x) => x.active).map((x) => <option key={x.id} value={x.slug} disabled={x.id === pair[1 - i]?.id}>{x.name}</option>)}</optgroup>
                  <optgroup label="Sin equipo o de otras temporadas">{sorted.filter((x) => !x.active).map((x) => <option key={x.id} value={x.slug} disabled={x.id === pair[1 - i]?.id}>{x.name}</option>)}</optgroup>
                </select>
              </label>
            ))}
          </div>
          {top.error ? <ErrorBox error={top.error} /> : !one || !two ? <Loading rows={8} /> : one.id === two.id ? <Empty title="Elegí dos pilotos distintos" /> : <Pair key={`${one.id}-${two.id}`} b={b} ids={[one.id, two.id]} sid={sid} setParams={setParams} />}
        </>
      )}
    </>
  );
}

export default function Compare() {
  const base = useBase();
  return (
    <>
      <PageHead title="Cara a cara"><p className="lede">Dos pilotos frente a frente: duelos en carrera y clasificación, estadísticas y gráficos de todas las temporadas.</p></PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <ErrorBox error={base.error} />
        {!base.data ? <Loading rows={8} /> : <Pick b={base.data} />}
      </div>
    </>
  );
}
