import { useEffect, useState } from 'react';

export default function Countdown({ to, compact = false }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const end = new Date(to).getTime();
  if (!to || !Number.isFinite(end)) return compact ? <span className="tnum">a confirmar</span> : <p className="muted">Fecha a confirmar</p>;
  const diff = Math.max(0, end - now);
  const d = Math.floor(diff / 86400000);
  const h = Math.floor((diff % 86400000) / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  const s = Math.floor((diff % 60000) / 1000);
  const cells = [[d, 'días'], [h, 'horas'], [m, 'min'], [s, 'seg']];
  if (compact) return <span role="timer" className="tnum">{d ? `${d} d ` : ''}{String(h).padStart(2, '0')}:{String(m).padStart(2, '0')}:{String(s).padStart(2, '0')}</span>;
  return (
    <div className="countdown" role="timer" aria-label={`Faltan ${d} días, ${h} horas y ${m} minutos`}>
      {cells.map(([v, l]) => (
        <div className="cell" key={l}>
          <div className="num" aria-hidden="true">{String(v).padStart(2, '0')}</div>
          <div className="lbl" aria-hidden="true">{l}</div>
        </div>
      ))}
    </div>
  );
}
