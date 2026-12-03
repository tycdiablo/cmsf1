/** Barras 0–100. items: [[etiqueta, valor, ayuda?]] */
export default function AttrBars({ items, color }) {
  return (
    <div className="attr-bars" style={color ? { '--team': color } : undefined}>
      {items.map(([label, v, hint]) => (
        <div className="attr-bar" key={label} title={hint}>
          <span>{label}</span>
          <span className="track" role="img" aria-label={`${label}: ${v ?? 'sin dato'} de 100`}><span className="fill" style={{ width: `${Math.max(0, Math.min(100, v ?? 0))}%` }} /></span>
          <b>{v ?? '–'}</b>
        </div>
      ))}
    </div>
  );
}
