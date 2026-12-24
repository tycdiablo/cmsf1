import { useMemo } from 'react';

/** Partículas de lluvia sobre un mapa (2D): más gotas, más rápidas y más inclinadas cuanto más fuerte llueve. */
export default function RainOverlay({ rain }) {
  const r = Math.max(0, Math.min(100, Number(rain) || 0));
  const drops = useMemo(() => {
    const n = Math.round(18 + r * 1.4);
    // pseudoaleatorio fijo (no cambia en cada render)
    let s = 7;
    const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
    return Array.from({ length: n }, () => ({ x: rnd() * 104 - 2, d: rnd() * 1.2, l: 8 + rnd() * 10 + r * 0.12, o: 0.25 + rnd() * 0.45 }));
  }, [r > 0 ? 1 + Math.round(r / 10) : 0]); // eslint-disable-line react-hooks/exhaustive-deps
  if (r <= 0) return null;
  const dur = Math.max(0.35, 0.9 - r * 0.005);
  return (
    <div className="rain-overlay" aria-hidden="true" style={{ '--rain-dur': `${dur}s`, '--rain-tilt': `${8 + r * 0.12}deg` }}>
      {drops.map((p, i) => <i key={i} style={{ left: `${p.x}%`, height: `${p.l}px`, opacity: p.o, animationDelay: `-${p.d}s` }} />)}
    </div>
  );
}
