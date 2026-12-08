import { useState } from 'react';
import { useBase } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtPts } from '../lib/format';
import { ATTRS, attrsOf } from '../lib/attrs';
import { Loading, ErrorBox, Empty, PageHead } from '../components/ui';
import AttrBars from '../components/AttrBars';

const COLORS = ['#e10600', '#3aa0ff'];

/** Gráfico de líneas simple en SVG. series: [{ name, color, points: [[x, y]] }], xLabels: etiquetas por índice de x */
function LineChart({ series, xLabels, height = 220, yLabel }) {
  const W = 640, H = height, P = { l: 38, r: 12, t: 12, b: 28 };
  const all = series.flatMap((s) => s.points.map((p) => p[1]));
  if (!all.length) return <Empty title="Sin datos para graficar" />;
  const max = Math.max(1, ...all), min = Math.min(0, ...all);
  const n = Math.max(1, xLabels.length - 1);
  const X = (i) => P.l + (i / n) * (W - P.l - P.r);
  const Y = (v) => H - P.b - ((v - min) / (max - min || 1)) * (H - P.t - P.b);
  return (
    <figure style={{ margin: 0 }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={yLabel} style={{ width: '100%', height: 'auto', background: 'var(--panel)' }}>
        {[0, 0.5, 1].map((t) => { const v = min + (max - min) * t; return <g key={t}><line x1={P.l} x2={W - P.r} y1={Y(v)} y2={Y(v)} stroke="var(--line)" /><text x={P.l - 6} y={Y(v) + 4} textAnchor="end" fontSize="11" fill="var(--muted)">{Math.round(v)}</text></g>; })}
        {xLabels.map((l, i) => <text key={i} x={X(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--muted)">{l}</text>)}
        {series.map((s) => (
          <g key={s.name}>
            <polyline fill="none" stroke={s.color} strokeWidth="2.5" points={s.points.map(([x, y]) => `${X(x)},${Y(y)}`).join(' ')} />
            {s.points.map(([x, y]) => <circle key={x} cx={X(x)} cy={Y(y)} r="3.5" fill={s.color} />)}
          </g>
        ))}
      </svg>
      <figcaption className="faint" style={{ fontSize: '0.85rem', display: 'flex', gap: 14, flexWrap: 'wrap' }}>
        {series.map((s) => <span key={s.name}><span style={{ display: 'inline-block', width: 10, height: 10, background: s.color, marginRight: 4 }} />{s.name}</span>)}
        {yLabel && <span>· {yLabel}</span>}
      </figcaption>
    </figure>
  );
}

function DriverCompare({ b }) {
  const drivers = [...b.drivers].sort((x, y) => x.name.localeCompare(y.name, 'es'));
  const [ids, setIds] = useState([null, null]);
  const ready = ids[0] && ids[1];
  const q = useQuery(ready ? `cmp:${ids.join('-')}` : null, async () => {
    const [st, rr, hist] = await Promise.all([
      supabase.from('driver_standings').select('*').in('driver_id', ids).then(must),
      supabase.from('race_results').select('race_id, driver_id, position, grid, status, session, races!inner(round, season_id, name, seasons!inner(hidden))').in('driver_id', ids).eq('session', 'carrera').eq('races.seasons.hidden', false).then(must),
      supabase.from('driver_rating_history').select('driver_id, new_rating, changed_at').in('driver_id', ids).order('changed_at').then(must),
    ]);
    return { st, rr, hist };
  }, [ids.join('-')]);

  const seasons = b.seasons.filter((s) => q.data?.st.some((x) => x.season_id === s.id));
  const sum = (id, k) => (q.data?.st ?? []).filter((x) => x.driver_id === id).reduce((a, x) => a + Number(x[k] ?? 0), 0);
  const rows = [['Temporadas', (id) => q.data.st.filter((x) => x.driver_id === id).length], ['Puntos', (id) => fmtPts(sum(id, 'points'))], ['Carreras', (id) => sum(id, 'starts')],
    ['Victorias', (id) => sum(id, 'wins')], ['Podios', (id) => sum(id, 'podiums')], ['Poles', (id) => sum(id, 'poles')], ['Abandonos', (id) => sum(id, 'dnfs')],
    ['Vueltas rápidas', (id) => sum(id, 'fastest_laps')]];

  // Duelo directo: carreras donde corrieron los dos
  const duel = (() => {
    if (!q.data) return null;
    const byRace = {};
    for (const r of q.data.rr) (byRace[r.race_id] ??= {})[r.driver_id] = r;
    const both = Object.values(byRace).filter((x) => x[ids[0]] && x[ids[1]]);
    let a = 0, c = 0;
    for (const x of both) { const pa = x[ids[0]].position ?? 99, pc = x[ids[1]].position ?? 99; if (pa < pc) a++; else if (pc < pa) c++; }
    return { n: both.length, a, c };
  })();

  return (
    <section className="section" aria-labelledby="cmp-d">
      <h2 id="cmp-d" className="display h2" style={{ marginBottom: 12 }}>Comparador de pilotos</h2>
      <div className="btn-row" style={{ marginBottom: 16 }}>
        {[0, 1].map((i) => (
          <label key={i}><span className="sr-only">Piloto {i + 1}</span>
            <select className="inline" value={ids[i] ?? ''} onChange={(e) => setIds(ids.map((x, j) => (j === i ? Number(e.target.value) || null : x)))}>
              <option value="">Elegí piloto {i + 1}</option>
              {drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
        ))}
      </div>
      {!ready ? <Empty title="Elegí dos pilotos">Se comparan sus números, atributos y su evolución.</Empty> : !q.data ? <Loading rows={5} /> : (
        <div className="grid">
          <div className="table-scroll">
            <table className="tower">
              <thead><tr><th scope="col"></th>{ids.map((id, i) => <th key={id} className="num" style={{ color: COLORS[i] }}>{b.driver[id].name}</th>)}</tr></thead>
              <tbody>{rows.map(([l, f]) => <tr key={l}><td>{l}</td>{ids.map((id) => <td key={id} className="num">{f(id)}</td>)}</tr>)}</tbody>
            </table>
          </div>
          {duel?.n > 0 && <p className="muted">Cara a cara en {duel.n} carreras: <strong style={{ color: COLORS[0] }}>{b.driver[ids[0]].name} {duel.a}</strong> · <strong style={{ color: COLORS[1] }}>{b.driver[ids[1]].name} {duel.c}</strong>.</p>}
          <div className="cmp-grid">
            {ids.map((id, i) => (
              <div key={id} className="panel pad">
                <h3 className="h3" style={{ marginTop: 0, color: COLORS[i] }}>{b.driver[id].name}</h3>
                <AttrBars items={ATTRS.map(([k, l, h]) => [l, attrsOf(b.driver[id])[k], h])} color={COLORS[i]} />
              </div>
            ))}
          </div>
          <div>
            <h3 className="h3">Puntos por temporada</h3>
            <LineChart xLabels={seasons.map((s) => s.name.replace(/temporada\s*/i, 'T'))} yLabel="Puntos"
              series={ids.map((id, i) => ({ name: b.driver[id].name, color: COLORS[i], points: seasons.map((s, x) => [x, Number(q.data.st.find((r) => r.driver_id === id && r.season_id === s.id)?.points ?? 0)]) }))} />
          </div>
        </div>
      )}
    </section>
  );
}

function TeamChart({ b }) {
  const [sid, setSid] = useState(null);
  const season = sid ?? b.current?.id;
  const q = useQuery(season ? `tools:team:${season}` : null, async () => {
    const [races, res] = await Promise.all([
      supabase.from('races').select('id, round').eq('season_id', season).eq('status', 'terminada').order('round').then(must),
      supabase.from('race_results').select('race_id, team_id, points').in('race_id', (await supabase.from('races').select('id').eq('season_id', season).then(must)).map((r) => r.id)).then(must),
    ]);
    return { races, res };
  }, [season]);
  const teamIds = q.data ? [...new Set(q.data.res.map((r) => r.team_id).filter(Boolean))] : [];
  const palette = (t) => b.team[t]?.color_primary ?? '#888';
  const series = teamIds.map((t) => {
    let acc = 0;
    return { name: b.team[t]?.name ?? `Equipo ${t}`, color: palette(t), points: q.data.races.map((r, i) => { acc += q.data.res.filter((x) => x.race_id === r.id && x.team_id === t).reduce((a, x) => a + Number(x.points), 0); return [i, acc]; }) };
  });
  return (
    <section className="section" aria-labelledby="cmp-t">
      <h2 id="cmp-t" className="display h2" style={{ marginBottom: 12 }}>Campeonato de constructores, carrera a carrera</h2>
      <label><span className="sr-only">Temporada</span>
        <select className="inline" value={season ?? ''} onChange={(e) => setSid(Number(e.target.value))}>{[...b.seasons].reverse().map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      </label>
      <div style={{ marginTop: 12 }}>
        {!q.data ? <Loading rows={4} /> : !q.data.races.length ? <Empty title="Todavía no hay carreras corridas en esta temporada" /> : <LineChart xLabels={q.data.races.map((r) => `F${r.round}`)} series={series} yLabel="Puntos acumulados" />}
      </div>
    </section>
  );
}

export default function Tools() {
  const base = useBase();
  return (
    <>
      <PageHead title="Herramientas"><p className="lede">Comparadores y gráficos con los datos del campeonato.</p></PageHead>
      <div className="wrap" style={{ paddingTop: 8 }}>
        <ErrorBox error={base.error} />
        {!base.data ? <Loading rows={6} /> : <><DriverCompare b={base.data} /><TeamChart b={base.data} /></>}
      </div>
    </>
  );
}
