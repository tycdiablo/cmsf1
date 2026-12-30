import { useMemo, useRef, useState } from 'react';

/**
 * Gráfico de líneas en SVG (sin librerías): varias series, franjas (Safety Car, etc.), líneas de referencia
 * y un cursor que muestra los valores de todas las series en el punto más cercano.
 *  series: [{ key, label, color, dash?, points: [{ x, y, tip?, mark? }] }]
 *  bands:  [{ from, to, label, color }]   refs: [{ y, label, color }]
 */
export default function LineChart({ series, bands = [], refs = [], height = 240, xLabel = '', yLabel = '', xFmt = (x) => x, yFmt = (y) => y, yInvert = false, yMin, yMax, title, width = 720 }) {
  const box = useRef(null);
  const [hover, setHover] = useState(null);
  const W = width, H = height, L = 52, R = 14, T = 12, B = 30;
  const all = series.flatMap((s) => s.points).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  const ext = useMemo(() => {
    if (!all.length) return null;
    let x0 = Math.min(...all.map((p) => p.x)), x1 = Math.max(...all.map((p) => p.x));
    let y0 = yMin ?? Math.min(...all.map((p) => p.y), ...refs.map((r) => r.y)), y1 = yMax ?? Math.max(...all.map((p) => p.y), ...refs.map((r) => r.y));
    if (x0 === x1) { x0 -= 1; x1 += 1; }
    if (y0 === y1) { y0 -= 1; y1 += 1; }
    const pad = (y1 - y0) * 0.06;
    const lo = yMin ?? y0 - pad, hi = yMax ?? y1 + pad;
    return { x0, x1, y0: lo, y1: hi > lo ? hi : lo + 1 };
  }, [series, refs, yMin, yMax]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!ext) return <p className="muted" style={{ margin: '8px 0' }}>Todavía no hay datos para este gráfico.</p>;
  const sx = (x) => L + ((x - ext.x0) / (ext.x1 - ext.x0)) * (W - L - R);
  const sy = (y) => { const f = (y - ext.y0) / (ext.y1 - ext.y0); return yInvert ? T + f * (H - T - B) : H - B - f * (H - T - B); };
  const ticks = (a, b, n) => { if (!(b > a) || !Number.isFinite(b - a)) return []; const st = Math.pow(10, Math.floor(Math.log10((b - a) / n))); const step = [1, 2, 5, 10].map((m) => m * st).find((s) => (b - a) / s <= n) ?? st * 10; const out = []; for (let v = Math.ceil(a / step) * step; v <= b + 1e-9; v += step) out.push(+v.toFixed(6)); return out; };
  const xs = ticks(ext.x0, ext.x1, Math.max(3, Math.round(W / 72))), ys = ticks(ext.y0, ext.y1, 6);
  const move = (e) => {
    const r = box.current.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const x = ext.x0 + ((px - L) / (W - L - R)) * (ext.x1 - ext.x0);
    const near = series.map((s) => {
      let best = null;
      for (const p of s.points) if (!best || Math.abs(p.x - x) < Math.abs(best.x - x)) best = p;
      return best ? { s, p: best } : null;
    }).filter(Boolean);
    if (!near.length) return setHover(null);
    const hx = near.reduce((a, b) => (Math.abs(b.p.x - x) < Math.abs(a.p.x - x) ? b : a)).p.x;
    setHover({ x: hx, rows: near.filter((n) => n.p.x === hx) });
  };
  return (
    <figure className="lchart">
      {title && <figcaption className="lchart-title">{title}</figcaption>}
      <svg ref={box} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title ?? yLabel} onPointerMove={move} onPointerLeave={() => setHover(null)}>
        {bands.map((b, i) => (
          <g key={i}>
            <rect x={sx(b.from)} y={T} width={Math.max(1, sx(b.to) - sx(b.from))} height={H - T - B} fill={b.color ?? '#ffd40033'} />
            {b.label && <text x={sx(b.from) + 3} y={T + 10} className="lchart-band">{b.label}</text>}
          </g>
        ))}
        {ys.map((y) => <g key={'y' + y}><line x1={L} x2={W - R} y1={sy(y)} y2={sy(y)} className="lchart-grid" /><text x={L - 6} y={sy(y) + 4} textAnchor="end" className="lchart-tick">{yFmt(y)}</text></g>)}
        {xs.map((x) => <text key={'x' + x} x={sx(x)} y={H - B + 16} textAnchor="middle" className="lchart-tick">{xFmt(x)}</text>)}
        {refs.map((r, i) => <g key={'r' + i}><line x1={L} x2={W - R} y1={sy(r.y)} y2={sy(r.y)} stroke={r.color ?? '#e10600'} strokeDasharray="5 4" /><text x={W - R - 4} y={sy(r.y) - 4} textAnchor="end" className="lchart-ref" fill={r.color ?? '#e10600'}>{r.label}</text></g>)}
        {series.map((s) => (
          <g key={s.key}>
            <polyline fill="none" stroke={s.color} strokeWidth="2" strokeDasharray={s.dash} points={s.points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y)).map((p) => `${sx(p.x)},${sy(p.y)}`).join(' ')} />
            {s.points.filter((p) => p.mark && Number.isFinite(p.y)).map((p, i) => <circle key={i} cx={sx(p.x)} cy={sy(p.y)} r="3.5" fill={p.mark} stroke="#15151e" strokeWidth="1" />)}
          </g>
        ))}
        {hover && <line x1={sx(hover.x)} x2={sx(hover.x)} y1={T} y2={H - B} className="lchart-cursor" />}
        {hover && hover.rows.map(({ s, p }) => <circle key={s.key} cx={sx(p.x)} cy={sy(p.y)} r="4.5" fill={s.color} stroke="#fff" strokeWidth="1.5" />)}
        <text x={L} y={H - 4} className="lchart-axis">{xLabel}</text>
        <text x={4} y={T + 2} className="lchart-axis" dominantBaseline="hanging">{yLabel}</text>
      </svg>
      {hover && (
        <div className="lchart-tip" role="status">
          <b>{xFmt(hover.x)}</b>
          {hover.rows.map(({ s, p }) => <span key={s.key}><i style={{ background: s.color }} />{s.label}: <b>{yFmt(p.y)}</b>{p.tip ? <small> · {p.tip}</small> : null}</span>)}
        </div>
      )}
      {series.length > 1 && <div className="lchart-legend">{series.map((s) => <span key={s.key}><i style={{ background: s.color, borderStyle: s.dash ? 'dashed' : 'solid' }} />{s.label}</span>)}</div>}
    </figure>
  );
}
