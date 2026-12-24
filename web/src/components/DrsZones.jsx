/**
 * Zonas de DRS dibujadas sobre el trazado. Cada zona es una fracción de la vuelta {desde, hasta} (0–1),
 * cargada en Panel → Circuitos. Si una zona cruza la línea de meta (desde > hasta) se dibuja en dos partes.
 */
export default function DrsZones({ d, zones, scale = 1 }) {
  const ok = (x) => x != null && x !== '' && Number.isFinite(Number(x));
  const list = (Array.isArray(zones) ? zones : []).filter((z) => ok(z?.desde) && ok(z?.hasta));
  if (!list.length) return null;
  const parts = list.flatMap((z) => {
    const a = Math.max(0, Math.min(1, Number(z.desde))), b = Math.max(0, Math.min(1, Number(z.hasta)));
    return a <= b ? [[a, b]] : [[a, 1], [0, b]];
  });
  return (
    <g className="drs-zones" aria-hidden="true">
      {parts.map(([a, b], i) => (
        <path key={i} d={d} pathLength="1000" className="drs-zone" fill="none"
          style={{ strokeWidth: 6 * scale, strokeDasharray: `${(b - a) * 1000} ${1000 - (b - a) * 1000}`, strokeDashoffset: -a * 1000 }} />
      ))}
    </g>
  );
}
