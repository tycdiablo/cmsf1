/** Casco del piloto en SVG (vista lateral), con los colores y el diseño que elige desde su cuenta. */
export const HELMET_PATTERNS = [
  ['liso', 'Liso'], ['franja', 'Franja'], ['rayo', 'Rayo'], ['estrellas', 'Estrellas'],
  ['cuadros', 'Cuadros'], ['llamas', 'Llamas'], ['bandera', 'Bandera argentina'],
];

export default function Helmet({ flair, fallback = '#e10600', number, size = 160, title }) {
  const a = flair?.helmet_primary ?? fallback;
  const b = flair?.helmet_secondary ?? '#f4f4f7';
  const v = flair?.helmet_visor ?? '#1b1b24';
  const p = flair?.helmet_pattern ?? 'franja';
  const id = `hc${Math.abs([...`${a}${b}${p}`].reduce((h, c) => (h * 31 + c.charCodeAt(0)) | 0, 7))}`;
  const shell = 'M20 92 C18 50 50 16 98 16 C142 16 172 44 176 86 L178 112 C178 122 170 128 160 128 L44 128 C30 128 20 116 20 104 Z';
  return (
    <svg viewBox="0 0 200 140" width={size} height={size * 0.7} role="img" aria-label={title ?? 'Casco'}>
      <defs>
        <clipPath id={id}><path d={shell} /></clipPath>
        <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".35" /><stop offset=".5" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity=".25" /></linearGradient>
      </defs>
      <path d={shell} fill={a} />
      <g clipPath={`url(#${id})`}>
        {p === 'franja' && <rect x="0" y="54" width="200" height="16" fill={b} />}
        {p === 'rayo' && <path d="M30 40 L90 40 L70 66 L120 66 L60 120 L78 78 L36 78 Z" fill={b} />}
        {p === 'estrellas' && [[60, 40], [100, 30], [140, 48], [80, 72], [130, 86], [50, 100]].map(([x, y], i) => (
          <path key={i} transform={`translate(${x} ${y}) scale(.9)`} d="M0 -10 L3 -3 L10 -3 L4 2 L6 10 L0 5 L-6 10 L-4 2 L-10 -3 L-3 -3 Z" fill={b} />
        ))}
        {p === 'cuadros' && Array.from({ length: 13 }, (_, x) => Array.from({ length: 9 }, (_, y) => ((x + y) % 2 ? <rect key={`${x}-${y}`} x={x * 16} y={y * 16} width="16" height="16" fill={b} /> : null)))}
        {p === 'llamas' && <path d="M20 128 L20 96 C40 104 44 84 58 92 C64 70 80 86 88 70 C96 86 110 64 118 82 C128 70 136 90 150 80 C150 96 168 92 178 98 L178 128 Z" fill={b} />}
        {p === 'bandera' && <><rect x="0" y="16" width="200" height="38" fill="#74acdf" /><rect x="0" y="54" width="200" height="28" fill="#fff" /><rect x="0" y="82" width="200" height="50" fill="#74acdf" /><circle cx="70" cy="68" r="8" fill="#f6b40e" /></>}
        <rect x="0" y="0" width="200" height="140" fill={`url(#${id}g)`} />
      </g>
      {/* Visera */}
      <path d="M92 56 C120 50 158 54 176 66 L178 92 C150 88 118 88 96 90 C88 80 86 64 92 56 Z" fill={v} stroke="#000" strokeOpacity=".3" />
      <path d="M100 60 C124 56 150 58 168 66" stroke="#fff" strokeOpacity=".35" strokeWidth="3" fill="none" />
      <path d={shell} fill="none" stroke="#000" strokeOpacity=".35" strokeWidth="2" />
      {number != null && <text x="52" y="84" fontSize="26" fontWeight="800" fill={b} stroke="#000" strokeOpacity=".35" strokeWidth="1" textAnchor="middle" fontFamily="inherit">{number}</text>}
    </svg>
  );
}
