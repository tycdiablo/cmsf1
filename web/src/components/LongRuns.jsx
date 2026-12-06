import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { fmtMs, TYRE } from '../lib/sim';

/**
 * Lo que aprendieron los pilotos del equipo en las tandas largas de las prácticas de este fin de semana:
 * vueltas de tanda larga por compuesto, ritmo medio y cuánto se cae por vuelta. En carrera, cada piloto
 * gasta menos los compuestos que probó (hasta −12% de degradación con 12 vueltas o más de datos).
 */
export default function LongRuns({ raceId, drivers }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    let alive = true;
    supabase.rpc('my_long_runs', { p_race: raceId }).then(({ data }) => { if (alive) setRows(data ?? []); });
    return () => { alive = false; };
  }, [raceId]);
  if (!rows) return null;
  const name = (id) => drivers.find((d) => d.id === id)?.name ?? `#${id}`;
  return (
    <section className="panel pad" aria-labelledby="lr-h" style={{ marginTop: 16 }}>
      <h3 id="lr-h" className="h3" style={{ marginTop: 0 }}>Datos de tandas largas</h3>
      <p className="faint" style={{ marginTop: 0, fontSize: '0.85rem' }}>
        Las tandas largas de las prácticas (vueltas con la goma de 5 o más vueltas, a ritmo) enseñan cómo se gasta cada compuesto.
        En carrera, cada piloto cuida mejor los compuestos que probó: hasta −12% de desgaste con 12 vueltas de datos.
      </p>
      {!rows.length ? <p className="muted">Todavía no hay tandas largas este fin de semana. Mandá a tus pilotos a hacer una en las prácticas.</p> : (
        <div className="table-scroll"><table className="sessions-table">
          <thead><tr><th scope="col">Piloto</th><th scope="col">Compuesto</th><th scope="col">Vueltas</th><th scope="col">Ritmo medio</th><th scope="col">Caída por vuelta</th><th scope="col">Menos desgaste en carrera</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.driver_id}${r.tyre}`}>
                <td>{name(r.driver_id)}</td>
                <td><span className="ty" style={{ borderColor: TYRE[r.tyre]?.color }}>{TYRE[r.tyre]?.short}</span> {TYRE[r.tyre]?.name}</td>
                <td className="mono">{r.laps}</td>
                <td className="mono">{fmtMs(r.avg_ms)}</td>
                <td className="mono">{r.deg_ms > 0 ? `+${(r.deg_ms / 1000).toFixed(3)} s` : '—'}</td>
                <td className="mono">−{Math.round(12 * Math.min(1, r.laps / 12))}%</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </section>
  );
}
