import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { TYRE } from '../lib/sim';
import { Name } from './ui';

/** Juegos de neumáticos que le quedan a cada piloto para el resto del fin de semana (se guarda al terminar la sesión). */
export default function TyreSets({ simId, info }) {
  const q = useQuery(`tyresets:${simId}`, async () => supabase.from('tyre_usage').select('driver_id, new_left, used').eq('sim_id', simId).then(must), [simId]);
  if (!q.data?.length) return null;
  const keys = ['S', 'M', 'H', 'I', 'W'];
  return (
    <section className="panel pad" style={{ marginTop: 16 }} aria-labelledby="ts-h">
      <h2 id="ts-h" className="h3" style={{ marginTop: 0 }}>Juegos de neumáticos que quedan</h2>
      <p className="faint" style={{ marginTop: 0, fontSize: '0.85rem' }}>Nuevos sin usar · entre paréntesis, los usados (se pueden volver a poner, ya gastados).</p>
      <div className="lt-wrap">
        <table className="lt-table">
          <thead><tr><th scope="col">Piloto</th>{keys.map((k) => <th key={k} scope="col"><span className="ty" style={{ borderColor: TYRE[k].color }}>{TYRE[k].short}</span></th>)}</tr></thead>
          <tbody>
            {[...q.data].sort((a, b) => (info[a.driver_id]?.name ?? '').localeCompare(info[b.driver_id]?.name ?? '')).map((r) => (
              <tr key={r.driver_id} style={{ '--team': info[r.driver_id]?.color }}>
                <td><span className="lt-drv"><span className="lt-bar" /><Name name={info[r.driver_id]?.name ?? `#${r.driver_id}`} /></span></td>
                {keys.map((k) => <td key={k} className="mono">{r.new_left?.[k] ?? 0}{r.used?.[k]?.length ? <small className="faint"> ({r.used[k].length})</small> : null}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
