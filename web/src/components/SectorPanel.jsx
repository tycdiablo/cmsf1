import { useMemo } from 'react';
import { trackFor } from '../lib/track';
import { trackProfile, sessionSectors, sectorClass } from '../lib/telemetry';
import { fmtMs, TYRE } from '../lib/sim';
import { Name } from './ui';

const sec = (ms) => (ms == null ? '—' : (ms / 1000).toFixed(3));

/**
 * Tiempos de sector del piloto elegido, vuelta por vuelta, al estilo F1:
 * violeta = mejor de la sesión, verde = mejor del piloto, amarillo = más lento que su mejor.
 */
export default function SectorPanel({ driverId, info, laps, circuit, onClose, t = Infinity }) {
  const track = useMemo(() => trackFor(circuit), [circuit]);
  const prof = useMemo(() => trackProfile(track, { lengthKm: circuit?.length_km, baseLapMs: circuit?.base_lap_s ? circuit.base_lap_s * 1000 : null }), [track, circuit]);
  const data = useMemo(() => sessionSectors(laps, prof), [laps, prof]);
  // Sólo las vueltas que ya se vieron en la transmisión (el servidor publica unos segundos antes)
  const rows = (data.byDriver.get(driverId) ?? []).filter((r) => r.total_ms <= t);
  const valid = rows.filter((r) => r.secs);
  const pb = [0, 1, 2].map((i) => Math.min(...valid.map((r) => r.secs[i]), Infinity));
  const ideal = valid.length ? pb.reduce((a, b) => a + b, 0) : null;
  const bestLap = Math.min(...valid.map((r) => r.lap_ms), Infinity);
  const d = info[driverId];

  return (
    <section className="panel pad sector-panel" style={{ '--team': d?.color }} aria-label={`Tiempos de sector de ${d?.name ?? ''}`}>
      <div className="row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <p className="kicker" style={{ margin: 0 }}>Tiempos de sector</p>
          <h3 className="h3" style={{ margin: 0 }}><span className="sector-bar" /> <Name name={d?.name} /></h3>
        </div>
        <button type="button" className="btn small dark" onClick={onClose}>Cerrar</button>
      </div>

      {!valid.length ? <p className="muted" style={{ marginTop: 12 }}>Todavía no tiene vueltas con tiempo.</p> : (
        <>
          <div className="sector-sum">
            {[0, 1, 2].map((i) => (
              <div key={i} className={'sec-cell ' + sectorClass(pb[i], data.bestSec[i], pb[i])}>
                <small>Mejor S{i + 1}</small><b>{sec(pb[i])}</b>
              </div>
            ))}
            <div className="sec-cell"><small>Vuelta ideal</small><b>{ideal ? fmtMs(ideal) : '—'}</b></div>
            <div className="sec-cell"><small>Mejor vuelta</small><b>{fmtMs(bestLap)}</b></div>
          </div>
          <div className="table-scroll">
            <table className="tower sector-table">
              <thead><tr><th scope="col">V</th><th scope="col" className="num">S1</th><th scope="col" className="num">S2</th><th scope="col" className="num">S3</th><th scope="col" className="num">Tiempo</th><th scope="col"><span className="sr-only">Neumático</span></th></tr></thead>
              <tbody>
                {[...rows].reverse().map((r) => (
                  <tr key={r.lap} className={r.deleted ? 'deleted' : ''}>
                    <td>{r.segment && r.segment !== 'FP' ? <span className="tag">{r.segment}</span> : null} {r.lap}</td>
                    {[0, 1, 2].map((i) => <td key={i} className={'num sec ' + sectorClass(r.secs?.[i], data.bestSec[i], pb[i])}>{sec(r.secs?.[i])}</td>)}
                    <td className={'num' + (r.lap_ms === bestLap ? ' best' : '')}>{r.lap_ms ? fmtMs(r.lap_ms) : 'Sin tiempo'}{r.deleted && r.lap_ms ? ' (borrada)' : ''}</td>
                    <td>{r.tyre && <span className="ty" style={{ borderColor: TYRE[r.tyre]?.color }}>{TYRE[r.tyre]?.short}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="faint" style={{ fontSize: '0.8rem', margin: '8px 0 0' }}>{valid.some((r) => laps.get?.(`${r.lap}:${r.driver_id}`)?.secs) ? 'Parciales oficiales del motor, sector por sector.' : 'Parciales estimados según el trazado (suman el tiempo oficial de la vuelta).'}</p>
        </>
      )}
    </section>
  );
}
