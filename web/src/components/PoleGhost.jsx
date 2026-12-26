import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { lazyPage } from '../lib/lazyPage';
import { fmtLap } from '../sim/live';

const Map3D = lazyPage(() => import('./Map3D'));

/**
 * Después de una práctica o clasificación: la mejor vuelta de un piloto contra la vuelta de la pole, al mismo tiempo,
 * con el auto de la pole como fantasma (transparente, no choca con nadie). Las dos vueltas arrancan juntas y avanzan
 * con sus parciales reales, así se ve dónde gana o pierde cada uno.
 */
export default function PoleGhost({ laps, info, track, circuit, baseMs, split }) {
  const best = useMemo(() => {
    const m = new Map();
    for (const r of laps.values()) {
      if (!r.lap_ms || r.deleted || !Array.isArray(r.secs) || r.secs.length !== 3) continue;
      const b = m.get(r.driver_id);
      if (!b || r.lap_ms < b.lap_ms) m.set(r.driver_id, r);
    }
    return m;
  }, [laps]);
  const order = useMemo(() => [...best.values()].sort((a, b) => a.lap_ms - b.lap_ms), [best]);
  const pole = order[0];
  const [who, setWho] = useState(null);
  const mine = best.get(who ?? order[1]?.driver_id ?? pole?.driver_id);
  const [on, setOn] = useState(false);
  const [t, setT] = useState(0);
  const carsRef = useRef([]);
  const t0 = useRef(performance.now()), endRef = useRef(1);
  useEffect(() => {
    if (!on || !pole || !mine) return undefined;
    t0.current = performance.now();
    const end = Math.max(pole.lap_ms, mine.lap_ms) + 2500;
    endRef.current = end;
    const id = setInterval(() => { if (!document.hidden) setT((performance.now() - t0.current) % end); }, 100);
    return () => clearInterval(id);
  }, [on, pole?.driver_id, mine?.driver_id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!pole) return null;
  // Avance dentro de la vuelta (en vueltas "de tiempo", sector por sector)
  const progOf = (row, ms) => {
    let acc = 0;
    for (let k = 0; k < 3; k++) { const d = Number(row.secs[k]) || 0; if (d > 0 && ms < acc + d) return (k + (ms - acc) / d) / 3; acc += d; }
    return 0.999;
  };
  const ghostId = -pole.driver_id;
  const same = mine?.driver_id === pole.driver_id;
  carsRef.current = mine ? [
    { id: mine.driver_id, at: (x) => progOf(mine, x), prog: progOf(mine, t), kind: 'run', pos: 1, tyre: mine.tyre },
    ...(same ? [] : [{ id: ghostId, at: (x) => progOf(pole, x), prog: progOf(pole, t), kind: 'ghost', pos: 2, tyre: pole.tyre }]),
  ] : [];
  const ginfo = { ...info, [ghostId]: { ...info[pole.driver_id], name: `Pole: ${info[pole.driver_id]?.name ?? ''}`, ghost: true } };
  // Diferencia en vivo: cuánto tiempo después pasa el piloto por el lugar donde está ahora el fantasma
  const pp = progOf(pole, t), pm = mine ? progOf(mine, t) : 0;
  const atProg = (row, p) => { const k = Math.min(2, Math.floor(p * 3)); return row.secs.slice(0, k).reduce((a, x) => a + x, 0) + (p * 3 - k) * row.secs[k]; };
  const delta = mine && !same && t < Math.min(mine.lap_ms, pole.lap_ms) ? (t - atProg(pole, pm)) / 1000 : null;
  return (
    <section className="panel pad" style={{ marginTop: 12 }} aria-labelledby="ghost-h">
      <h2 id="ghost-h" className="h3" style={{ marginTop: 0 }}>👻 Contra la vuelta de la pole</h2>
      <p className="faint" style={{ marginTop: 0, fontSize: '0.85rem' }}>
        La mejor vuelta de cada piloto contra la de {info[pole.driver_id]?.name} ({fmtLap(pole.lap_ms)}), que va transparente.
      </p>
      <div className="form-row" style={{ alignItems: 'end', gap: 8 }}>
        <div className="field"><label htmlFor="ghost-who">Piloto</label>
          <select id="ghost-who" value={mine?.driver_id ?? ''} onChange={(e) => setWho(Number(e.target.value))}>
            {order.map((r, i) => <option key={r.driver_id} value={r.driver_id}>{i + 1}. {info[r.driver_id]?.name} · {fmtLap(r.lap_ms)}{i ? ` (+${((r.lap_ms - pole.lap_ms) / 1000).toFixed(3)})` : ''}</option>)}
          </select></div>
        <button type="button" className="btn small" onClick={() => setOn(!on)}>{on ? '■ Parar' : '▶ Ver las dos vueltas'}</button>
        {on && delta != null && <strong className="mono" style={{ color: delta <= 0 ? '#16a34a' : '#eab308' }}>{delta <= 0 ? '' : '+'}{delta.toFixed(3).replace('.', ',')} s</strong>}
        {on && <small className="faint">{pp >= 0.999 && pm >= 0.999 ? 'Terminaron las dos vueltas' : 'En pista'}</small>}
      </div>
      {on && mine && (
        <Suspense fallback={<div className="track-map soon3d"><strong>Cargando el mapa 3D…</strong></div>}>
          <div style={{ marginTop: 10 }}>
            <Map3D clock={() => ({ t: (performance.now() - t0.current) % endRef.current, rate: 1 })} track={track} circuitSlug={circuit?.slug} baseLapMs={baseMs} split={split} timing="sector" events={[]} simT={null}
              lengthKm={circuit?.length_km} carsRef={carsRef} info={ginfo} followId={mine.driver_id} initialMode="chase" session="clasificacion" />
          </div>
        </Suspense>
      )}
    </section>
  );
}
