// Wordmark provisorio de CM'S F1 (se reemplaza por el logo oficial cuando llegue).
export default function Logo({ title = "CM'S F1" }) {
  return (
    <svg viewBox="0 0 210 40" role="img" aria-label={title}>
      <title>{title}</title>
      <path d="M4 34 L18 6 H58 L54 14 H26 L22 22 H46 L42 30 H18 L16 34Z" fill="#E10600" />
      <text x="66" y="31" fontFamily="Titillium Web, sans-serif" fontWeight="900" fontStyle="italic" fontSize="29" fill="currentColor" letterSpacing="-0.5">
        CM&#8217;S F1
      </text>
    </svg>
  );
}
