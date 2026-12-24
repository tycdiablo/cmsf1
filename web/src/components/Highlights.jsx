import { useMemo } from 'react';

/**
 * Momentos destacados de una sesión terminada: largada, toques, accidentes, trompos, Safety Car, sanciones, los
 * adelantamientos de las primeras y las últimas vueltas, la vuelta rápida y la llegada. Cada uno se puede ver en la
 * repetición (salta 7 s antes y sigue al protagonista) y "Ver todos" los pasa uno detrás del otro.
 */
const KINDS = {
  start: ['🚦', 'Largada'], reaction: ['⏱️', 'Reacción'], crash: ['💥', 'Accidente'], collision: ['⚠️', 'Toque'], spin: ['🌀', 'Trompo'],
  error: ['↪️', 'Error'], lockup: ['🔒', 'Bloqueo'], sc: ['🚨', 'Safety Car'], vsc: ['🟡', 'VSC'], red: ['🟥', 'Bandera roja'],
  green: ['🟢', 'Relargada'], restart: ['🏁', 'Relanzada'], penalty: ['🟨', 'Sanción'], dnf: ['🔧', 'Abandono'], overtake: ['🔄', 'Adelantamiento'],
  fastest: ['🟣', 'Vuelta rápida'], finish: ['🏁', 'Llegada'],
};

export function pickHighlights(events, totalLaps) {
  const evs = (events ?? []).filter((e) => KINDS[e.kind]);
  const L = Number(totalLaps) || Math.max(1, ...evs.map((e) => e.lap ?? 1));
  const out = [];
  const lastFastest = evs.filter((e) => e.kind === 'fastest').at(-1);
  const ots = evs.filter((e) => e.kind === 'overtake');
  // Adelantamientos: los de las 2 primeras vueltas y las 5 últimas, y como mucho 8 del medio repartidos
  const mid = ots.filter((e) => e.lap > 2 && e.lap <= L - 5);
  const step = Math.max(1, Math.ceil(mid.length / 8));
  const keepOt = new Set([...ots.filter((e) => e.lap <= 2 || e.lap > L - 5).slice(0, 14), ...mid.filter((_, i) => i % step === 0)].map((e) => e.seq));
  for (const e of evs) {
    if (e.kind === 'green' && evs.some((x) => x.kind === 'restart' && x.t < e.t && e.t - x.t < 90000)) continue; // ya está la relanzada, que la muestra entera
    if (e.kind === 'overtake' && !keepOt.has(e.seq)) continue;
    if (e.kind === 'fastest' && e !== lastFastest) continue;
    if (e.kind === 'green' && !/Safety Car|relargada/i.test(e.text ?? '')) continue;
    out.push(e);
  }
  return out.sort((a, b) => a.t - b.t).slice(0, 60);
}

export default function Highlights({ events, totalLaps, mmss, info, current, onPlay, onPlayAll, onStop }) {
  const list = useMemo(() => pickHighlights(events, totalLaps), [events, totalLaps]);
  if (!list.length) return <p className="muted">Todavía no hay momentos destacados.</p>;
  return (
    <div className="highlights">
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
        {current == null
          ? <button type="button" className="btn small" onClick={() => onPlayAll(list)}>▶ Ver todos ({list.length})</button>
          : <button type="button" className="btn small" onClick={onStop}>■ Parar</button>}
        <small className="faint">Cada uno arranca 7 s antes y sigue al protagonista en el mapa 3D.</small>
      </div>
      <ol className="hl-list" style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: 6 }}>
        {list.map((e) => {
          const [ico, name] = KINDS[e.kind];
          const on = current === e.seq;
          const who = (e.drivers ?? []).map((id) => info?.[id]?.name).filter(Boolean).slice(0, 2).join(' · ');
          return (
            <li key={e.seq} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '6px 8px', borderRadius: 8, background: on ? 'rgba(225,6,0,.15)' : 'transparent', outline: on ? '1px solid var(--red, #e10600)' : 'none' }}>
              <button type="button" className="btn small dark" onClick={() => onPlay(e)} aria-label={`Ver la repetición: ${name}${who ? `, ${who}` : ''}`}>▶</button>
              <span style={{ fontSize: '0.86rem' }}>
                <strong>{ico} {name}</strong> <small className="faint">V{e.lap ?? '—'} · {mmss(e.t)}</small><br />
                <span className="muted">{(e.text ?? '').replace(/^\W+\s*/, '')}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
