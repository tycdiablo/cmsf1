import { useEffect, useMemo, useRef } from 'react';
import { CLASSES } from '../sim/endurance';

/** Mapa del circuito real con los autos moviéndose. Sólo se redibujan los puntitos, no la página. */
export default function EnduroMap({ track, live, entries, picked, onPick, filter, wet = [], slow = [], flag, night = 0 }) {
  const box = useRef(null), dots = useRef(new Map()), sc = useRef(null), L = useRef(live), F = useRef(flag);
  L.current = live; F.current = flag;
  const byId = useMemo(() => Object.fromEntries((entries ?? []).map((e) => [e.id, e])), [entries]);
  const r = 11, pad = 46, vb = `${-pad} ${-pad} ${track.w + pad * 2} ${track.h + pad * 2}`;
  useEffect(() => {
    if (!live) return undefined;
    let raf, last = 0; const box0 = track.at(0), q = track.at(0.002), n = Math.hypot(q[0] - box0[0], q[1] - box0[1]) || 1, off = [-(q[1] - box0[1]) / n * 26, (q[0] - box0[0]) / n * 26];
    const draw = (ts) => {
      raf = requestAnimationFrame(draw); if (ts - last < 32) return; last = ts;
      const t = L.current.now();
      for (const [id, el] of dots.current) {
        const c = L.current.pos(id, t); if (!el) continue;
        if (!c || c.s === 'gar' || c.s === 'out' || c.s === 'nc') { el.style.display = 'none'; continue; }
        const pit = c.s === 'pit', [x, y] = track.point(c.p); el.style.display = ''; el.style.opacity = pit ? 0.55 : ''; el.setAttribute('transform', `translate(${(x + (pit ? off[0] : 0)).toFixed(1)} ${(y + (pit ? off[1] : 0)).toFixed(1)})`);
      }
      if (sc.current && F.current) { const [x, y] = track.point(F.current.p); sc.current.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})`); }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [track, !!live]); // eslint-disable-line react-hooks/exhaustive-deps
  const cars = live?.snap?.cars ?? [], [fx, fy] = track.at(0), [gx, gy] = track.at(0.003), a = Math.atan2(gy - fy, gx - fx) * 57.3;
  return (
    <figure className="en-map" ref={box} style={{ '--night': night }}>
      <svg viewBox={vb} role="img" aria-label="Mapa del circuito con la posición de los autos">
        <path d={track.d} className="edge" /><path d={track.d} className="road" />
        {wet.map((w, z) => w > 0.1 && <path key={`w${z}`} d={track.zones[z]} className="wet" style={{ opacity: Math.min(1, 0.35 + w) }} />)}
        {slow.map((z) => <path key={`s${z}`} d={track.zones[z]} className="slow" />)}
        {flag && <path d={track.d} className="slow" />}
        <g transform={`translate(${fx} ${fy}) rotate(${a})`}><rect x="-3" y="-19" width="6" height="38" className="line" /><path d="M14 -30l16 7l-16 7z" className="line" /></g>
        {track.names.map(([n, g]) => { const [x, y] = track.at(g), right = x > track.w / 2; return <text key={n} x={x + (right ? -20 : 20)} y={y + 6} textAnchor={right ? 'end' : 'start'} className="place">{n}</text>; })}
        {flag && <g ref={sc}><rect x="-19" y="-12" width="38" height="24" rx="5" className="sc" /><text y="7" textAnchor="middle" className="sc-t">SC</text></g>}
        {[...cars].reverse().map((c) => { const e = byId[c.id]; if (!e) return null; const on = picked === c.id; return (
          <g key={c.id} ref={(el) => { if (el) dots.current.set(c.id, el); else dots.current.delete(c.id); }} className={`car${on ? ' on' : ''}${filter && filter !== e.cls ? ' dim' : ''}`} onClick={() => onPick?.(on ? null : c.id)} style={{ display: 'none' }}>
            <circle r={on ? r + 7 : r + 2} fill={CLASSES[e.cls].color} /><circle r={on ? r + 2 : r - 3} fill={e.color} />
            <text y={-20} textAnchor="middle">{e.num}</text>
          </g>); })}
      </svg>
      <figcaption>Trazado: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a></figcaption>
    </figure>
  );
}
