import { useMemo, useState } from 'react';
import { MICRO, telemetryAt } from '../lib/telemetry';
import { fmtMs } from '../lib/sim';
import { Name } from './ui';

const N = 144; // puntos por vuelta (múltiplo de MICRO)
const W = 600, H = 150, PAD = 28;

/**
 * Comparar hasta 4 pilotos: la mejor vuelta de cada uno, con la velocidad a lo largo de la vuelta
 * (ajustada a sus microsectores reales, así la curva cuadra con el tiempo de vuelta) y la diferencia
 * acumulada contra el primero elegido.
 */
export default function LapCompare({ sec, prof, info, drivers, t }) {
  const [ids, setIds] = useState([]);
  const toggle = (id) => setIds((x) => (x.includes(id) ? x.filter((y) => y !== id) : x.length >= 4 ? x : [...x, id]));

  const laps = useMemo(() => ids.map((id) => {
    const rows = (sec?.byDriver.get(id) ?? []).filter((r) => r.micro?.length && r.lap_ms > 0 && !r.deleted && r.total_ms <= t);
    const best = rows.reduce((m, r) => (!m || r.lap_ms < m.lap_ms ? r : m), null);
    return best ? { id, lap: best } : null;
  }).filter(Boolean), [ids, sec, Math.floor(t / 5000)]); // eslint-disable-line react-hooks/exhaustive-deps

  const data = useMemo(() => {
    if (!laps.length || !prof) return null;
    const fastest = Math.min(...laps.map((x) => x.lap.lap_ms));
    const per = N / MICRO;
    const base = Array.from({ length: N }, (_, i) => telemetryAt(prof, 0, i / N).speed);
    const series = laps.map(({ id, lap }) => {
      const speed = base.map((v, i) => {
        const m = Math.floor(i / per);
        const f = lap.micro[m] > 0 ? (prof.share[m] * lap.lap_ms) / lap.micro[m] : 1; // > 1 si ese microsector fue más rápido de lo típico
        return v * (fastest / lap.lap_ms) * f;
      });
      const cum = []; let acc = 0;
      for (const m of lap.micro) { acc += Number(m) || 0; cum.push(acc); }
      return { id, lap, speed, cum };
    });
    const ref = series[0];
    for (const s of series) s.delta = s.cum.map((c, m) => c - ref.cum[m]);
    const vMax = Math.max(...series.flatMap((s) => s.speed)), vMin = Math.min(...series.flatMap((s) => s.speed));
    const dAbs = Math.max(100, ...series.flatMap((s) => s.delta.map(Math.abs)));
    return { series, vMax, vMin, dAbs };
  }, [laps, prof]);

  const x = (f) => PAD + f * (W - PAD * 2);
  const ySpeed = (v) => H - PAD / 2 - ((v - data.vMin) / Math.max(1, data.vMax - data.vMin)) * (H - PAD * 1.5);
  const yDelta = (d) => H / 2 - (d / data.dAbs) * (H / 2 - 12);

  return (
    <section className="panel pad lap-compare" aria-labelledby="cmp-h">
      <h2 id="cmp-h" className="h3" style={{ marginTop: 0 }}>Comparar vueltas</h2>
      <p className="faint" style={{ marginTop: 0, fontSize: '0.85rem' }}>Elegí hasta 4 pilotos. Se compara la mejor vuelta de cada uno hasta este momento; la diferencia es contra el primero que elegiste.</p>
      <div className="dash-opts" role="group" aria-label="Pilotos a comparar">
        {drivers.map((d) => (
          <label key={d.id} className={'chip' + (ids.includes(d.id) ? ' on' : '')} style={{ '--team': info[d.id]?.color }}>
            <input type="checkbox" checked={ids.includes(d.id)} onChange={() => toggle(d.id)} disabled={!ids.includes(d.id) && ids.length >= 4} />
            <i className="chip-dot" style={{ background: info[d.id]?.color }} /><Name name={info[d.id]?.name ?? d.name} />
          </label>
        ))}
      </div>
      {ids.length > 0 && !data && <p className="muted">Todavía no hay vueltas completas de esos pilotos.</p>}
      {data && (
        <>
          <ul className="cmp-legend">
            {data.series.map((s) => (
              <li key={s.id}><i style={{ background: info[s.id]?.color }} /><Name name={info[s.id]?.name} /> <b className="mono">{fmtMs(s.lap.lap_ms)}</b>
                {s.id !== data.series[0].id && <span className="mono faint"> {s.lap.lap_ms - data.series[0].lap.lap_ms >= 0 ? '+' : ''}{((s.lap.lap_ms - data.series[0].lap.lap_ms) / 1000).toFixed(3)}</span>}</li>
            ))}
          </ul>
          <figure className="cmp-chart">
            <figcaption className="faint">Velocidad a lo largo de la vuelta</figcaption>
            <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Velocidad de cada piloto a lo largo de la vuelta">
              {[1 / 3, 2 / 3].map((f) => <line key={f} x1={x(f)} x2={x(f)} y1={4} y2={H - 4} className="cmp-sector" />)}
              {data.series.map((s) => (
                <polyline key={s.id} fill="none" stroke={info[s.id]?.color ?? '#888'} strokeWidth="2"
                  points={s.speed.map((v, i) => `${x(i / (N - 1)).toFixed(1)},${ySpeed(v).toFixed(1)}`).join(' ')} />
              ))}
            </svg>
          </figure>
          {data.series.length > 1 && (
            <figure className="cmp-chart">
              <figcaption className="faint">Diferencia acumulada (arriba = pierde contra {info[data.series[0].id]?.name})</figcaption>
              <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Diferencia de tiempo acumulada a lo largo de la vuelta">
                <line x1={x(0)} x2={x(1)} y1={H / 2} y2={H / 2} className="cmp-zero" />
                {[1 / 3, 2 / 3].map((f) => <line key={f} x1={x(f)} x2={x(f)} y1={4} y2={H - 4} className="cmp-sector" />)}
                {data.series.slice(1).map((s) => (
                  <polyline key={s.id} fill="none" stroke={info[s.id]?.color ?? '#888'} strokeWidth="2"
                    points={[`${x(0)},${H / 2}`, ...s.delta.map((d, m) => `${x((m + 1) / MICRO).toFixed(1)},${yDelta(d).toFixed(1)}`)].join(' ')} />
                ))}
                <text x={4} y={14} className="cmp-axis">+{(data.dAbs / 1000).toFixed(2)} s</text>
                <text x={4} y={H - 4} className="cmp-axis">−{(data.dAbs / 1000).toFixed(2)} s</text>
              </svg>
            </figure>
          )}
        </>
      )}
    </section>
  );
}
