import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useBase } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { Loading, ErrorBox, Empty, PageHead } from '../components/ui';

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
        {!base.data ? <Loading rows={6} /> : <><p><Link className="btn" to="/comparar">Cara a cara entre dos pilotos</Link></p><TeamChart b={base.data} /></>}
      </div>
    </>
  );
}
