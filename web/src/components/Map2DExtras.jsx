import { useMemo, useState } from 'react';
import LineChart from './LineChart';
import { fmtLap } from '../sim/live';

/**
 * Agregados del mapa 2D de la transmisión (cada uno se prende y apaga en ⚙ del mapa):
 * clima vuelta a vuelta, mejor vuelta por sectores, gráfico de diferencias, comparar dos autos, compartir el mapa
 * como imagen y GIF de la última vuelta (después de la carrera).
 */
const secFmt = (ms) => (ms == null ? '—' : (ms / 1000).toFixed(3).replace('.', ','));

// ── Clima vuelta a vuelta (sólo las vueltas que ya pasaron)
export function WeatherStrip({ weather, lap, total }) {
  const byLap = useMemo(() => { const m = new Map(); for (const w of weather ?? []) m.set(w.lap, w); return m; }, [weather]);
  if (!byLap.size) return null;
  const ico = (w) => (!w ? '·' : w.rain >= 45 ? '🌧️' : w.rain > 0 ? '🌦️' : (w.wet ?? 0) > 0.2 ? '💧' : (w.humidity ?? 0) > 75 ? '🌥️' : '☀️');
  const laps = Array.from({ length: Math.max(1, Math.min(lap, total || lap)) }, (_, i) => i + 1);
  return (
    <div className="wx-strip" aria-label="Clima vuelta por vuelta">
      {laps.map((l) => { const w = byLap.get(l) ?? [...byLap.values()].filter((x) => x.lap <= l).at(-1); return <span key={l} title={`Vuelta ${l}: ${w ? `${w.rain > 0 ? `lluvia ${w.rain} %` : 'seco'} · pista ${w.track_c ?? '—'}°` : 'sin dato'}`}><i>{ico(w)}</i><small>{l}</small></span>; })}
    </div>
  );
}

// ── Mejor vuelta de la carrera por sectores: quién tiene el mejor S1, S2 y S3 (en el color de su equipo)
export function BestSectors({ track, byDriver, info }) {
  const best = useMemo(() => {
    const b = [null, null, null];
    for (const [id, rows] of byDriver) for (const r of rows) {
      if (!Array.isArray(r.secs) || r.secs.length !== 3 || !r.lap_ms || r.deleted) continue;
      r.secs.forEach((v, k) => { if (v > 0 && (!b[k] || v < b[k].ms)) b[k] = { ms: v, id }; });
    }
    return b;
  }, [byDriver]);
  if (!best.some(Boolean)) return null;
  const vb = track.viewBox.split(/[\s,]+/).map(Number), sc = Math.max(vb[2], vb[3]) / 1000;
  const cuts = [[0, 0.33], [0.33, 0.68], [0.68, 1]];
  return (
    <div className="best-sectors">
      <svg viewBox={track.viewBox} role="img" aria-label="Mejores sectores de la sesión">
        <path d={track.d} className="track-out" style={{ strokeWidth: 22 * sc }} />
        {cuts.map(([a, b], k) => (
          <path key={k} d={track.d} pathLength="1000" fill="none" stroke={info[best[k]?.id]?.color ?? '#666'} strokeWidth={12 * sc}
            strokeDasharray={`${(b - a) * 1000} 1000`} strokeDashoffset={-a * 1000} strokeLinecap="butt" />
        ))}
      </svg>
      <ul>{best.map((x, k) => <li key={k}><b style={{ color: info[x?.id]?.color }}>S{k + 1}</b> {x ? `${info[x.id]?.name ?? ''} · ${secFmt(x.ms)}` : '—'}</li>)}</ul>
    </div>
  );
}

// ── Diferencia con el líder vuelta a vuelta (los 6 de adelante o los equipos que seguís)
export function GapGraph({ byDriver, info, order, highlight }) {
  const series = useMemo(() => {
    const leadBy = new Map();
    for (const rows of byDriver.values()) for (const r of rows) if (r.total_ms && r.status !== 'dnf' && (!leadBy.has(r.lap) || r.total_ms < leadBy.get(r.lap))) leadBy.set(r.lap, r.total_ms);
    const ids = order.filter((id) => highlight.has(info[id]?.team_id)).concat(order).filter((v, i, a) => a.indexOf(v) === i).slice(0, 6);
    return ids.map((id) => ({ key: String(id), label: info[id]?.name ?? '', color: info[id]?.color ?? '#888',
      points: (byDriver.get(id) ?? []).filter((r) => r.total_ms && leadBy.has(r.lap)).map((r) => ({ x: r.lap, y: (r.total_ms - leadBy.get(r.lap)) / 1000 })) }));
  }, [byDriver, order.join(','), highlight]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!series.some((s) => s.points.length > 1)) return null;
  return <LineChart title="Diferencia con el líder" series={series} height={200} xLabel="Vuelta" yLabel="Segundos" yInvert yFmt={(y) => `+${y.toFixed(1)}`} />;
}

// ── Comparar dos autos
export function CompareCars({ rows, byDriver, info }) {
  const ids = rows.map((r) => r.id);
  const [a, setA] = useState(null), [b, setB] = useState(null);
  const A = a ?? ids[0], B = b ?? ids[1];
  const ra = rows.find((r) => r.id === A), rb = rows.find((r) => r.id === B);
  if (!ra || !rb) return null;
  const laps = (id) => (byDriver.get(id) ?? []).filter((r) => r.lap_ms);
  const best = (id) => Math.min(...laps(id).map((r) => r.lap_ms), Infinity);
  const last5 = (id) => laps(id).slice(-5).reverse();
  const gap = (rb.gapMs ?? 0) - (ra.gapMs ?? 0);
  const col = (id, r) => (
    <div>
      <strong style={{ color: info[id]?.color }}>{info[id]?.name}</strong>
      <small className="faint"> P{r.pos} · {r.row?.tyre ?? '—'} {r.row?.tyre_age ?? 0} v · {r.row?.pits ?? 0} {(r.row?.pits ?? 0) === 1 ? 'parada' : 'paradas'}</small>
      <p style={{ margin: '4px 0' }}>Mejor vuelta: <b className="mono">{Number.isFinite(best(id)) ? fmtLap(best(id)) : '—'}</b></p>
      <ol className="mono" style={{ margin: 0, paddingLeft: 18, fontSize: '0.85rem' }}>{last5(id).map((l) => <li key={l.lap} value={l.lap}>{fmtLap(l.lap_ms)}</li>)}</ol>
    </div>
  );
  return (
    <section className="panel pad compare-cars">
      <div className="form-row" style={{ gap: 8, alignItems: 'end' }}>
        <div className="field"><label htmlFor="cmp-a">Auto A</label><select id="cmp-a" value={A} onChange={(e) => setA(Number(e.target.value))}>{ids.map((id) => <option key={id} value={id}>{info[id]?.name}</option>)}</select></div>
        <div className="field"><label htmlFor="cmp-b">Auto B</label><select id="cmp-b" value={B} onChange={(e) => setB(Number(e.target.value))}>{ids.map((id) => <option key={id} value={id}>{info[id]?.name}</option>)}</select></div>
        <p style={{ margin: 0 }}><b className="mono">{gap >= 0 ? '+' : '−'}{(Math.abs(gap) / 1000).toFixed(1).replace('.', ',')} s</b> <small className="faint">entre los dos ahora</small></p>
      </div>
      <div className="grid" style={{ gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 8 }}>{col(A, ra)}{col(B, rb)}</div>
    </section>
  );
}

// ── Compartir el mapa como imagen (PNG)
export async function shareMapPng(svgEl, title) {
  if (!svgEl) return;
  const xml = new XMLSerializer().serializeToString(svgEl);
  const vb = svgEl.viewBox.baseVal, W = 1200, H = Math.round(1200 * (vb.height / vb.width));
  const css = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules].map((r) => r.cssText).filter((t) => /\.(track-|car|pit-lane|drs|sc-car)/.test(t)); } catch { return []; } }).join('\n');
  const withCss = xml.replace('>', `><style>${css}</style>`);
  const img = new Image();
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(withCss);
  await new Promise((r, j) => { img.onload = r; img.onerror = j; });
  const c = document.createElement('canvas'); c.width = W; c.height = H + 60;
  const g = c.getContext('2d'); g.fillStyle = '#15151e'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, W, H);
  g.fillStyle = '#fff'; g.font = 'bold 28px sans-serif'; g.fillText(title ?? "CM'S F1", 24, H + 42);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const file = new File([blob], 'mapa-cmsf1.png', { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title }); return; } catch { /* cancelado */ } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// ── GIF de la última vuelta (después de la carrera): los autos sobre el trazado, con los tiempos reales de cada vuelta
export async function lastLapGif({ track, byDriver, info, title }) {
  const { GIFEncoder, quantize, applyPalette } = await import('gifenc');
  const rows = [...byDriver.entries()];
  const lastLap = Math.max(...rows.flatMap(([, r]) => r.map((x) => x.lap)));
  const leadRow = rows.map(([, r]) => r.find((x) => x.lap === lastLap)).filter(Boolean).sort((a, b) => a.total_ms - b.total_ms)[0];
  if (!leadRow) return;
  const t1 = leadRow.total_ms + 6000, t0 = leadRow.total_ms - (leadRow.lap_ms ?? 90000);
  // Avance de cada auto en el instante T (lineal dentro de cada vuelta)
  const progAt = (r, T) => { let prevT = 0; for (const x of r) { if (!x.total_ms) continue; if (T <= x.total_ms) return x.lap - 1 + Math.max(0, Math.min(1, (T - prevT) / Math.max(1, x.total_ms - prevT))); prevT = x.total_ms; } return null; };
  const vb = track.viewBox.split(/[\s,]+/).map(Number), W = 480, H = Math.round(480 * vb[3] / vb[2]);
  const svgNS = 'http://www.w3.org/2000/svg', path = document.createElementNS(svgNS, 'path'); path.setAttribute('d', track.d);
  const svg = document.createElementNS(svgNS, 'svg'); svg.appendChild(path); svg.style.position = 'absolute'; svg.style.left = '-9999px'; document.body.appendChild(svg);
  const len = path.getTotalLength();
  const c = document.createElement('canvas'); c.width = W; c.height = H + 30; const g = c.getContext('2d');
  const sx = W / vb[2], tx = (x) => (x - vb[0]) * sx, ty = (y) => (y - vb[1]) * sx;
  const enc = GIFEncoder();
  const frames = 48;
  for (let f = 0; f < frames; f++) {
    const T = t0 + ((t1 - t0) * f) / (frames - 1);
    g.fillStyle = '#15151e'; g.fillRect(0, 0, c.width, c.height);
    g.save(); g.translate(-vb[0] * sx, -vb[1] * sx); g.scale(sx, sx); g.strokeStyle = '#3a3a4a'; g.lineWidth = 16 * Math.max(vb[2], vb[3]) / 1000; g.lineJoin = 'round'; g.stroke(new Path2D(track.d)); g.restore();
    for (const [id, r] of rows) {
      const p = progAt(r, T); if (p == null) continue;
      const pt = path.getPointAtLength(((p % 1) + 1) % 1 * len);
      g.beginPath(); g.arc(tx(pt.x), ty(pt.y), 6, 0, Math.PI * 2); g.fillStyle = info[id]?.color ?? '#888'; g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.5; g.stroke();
    }
    g.fillStyle = '#fff'; g.font = 'bold 14px sans-serif'; g.fillText(`${title ?? "CM'S F1"} · última vuelta`, 10, H + 20);
    const { data } = g.getImageData(0, 0, c.width, c.height);
    const pal = quantize(data, 64), idx = applyPalette(data, pal);
    enc.writeFrame(idx, c.width, c.height, { palette: pal, delay: 120 });
  }
  enc.finish(); svg.remove();
  const blob = new Blob([enc.bytes()], { type: 'image/gif' });
  const file = new File([blob], 'ultima-vuelta-cmsf1.gif', { type: 'image/gif' });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title }); return; } catch { /* cancelado */ } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
