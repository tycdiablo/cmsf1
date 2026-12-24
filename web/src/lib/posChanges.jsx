import { useEffect, useRef, useState } from 'react';

/**
 * Flechitas de posición estilo F1: cuando un piloto gana o pierde lugares, devuelve 'up' o 'down'
 * para ese piloto durante unos segundos. `order` = ids en el orden actual.
 */
export function usePosChanges(order, ms = 4000) {
  const prev = useRef(null), timers = useRef(new Set()), turn = useRef({});
  useEffect(() => { const all = timers.current; return () => { all.forEach(clearTimeout); all.clear(); }; }, []);
  const [marks, setMarks] = useState({});
  const key = order.join(',');
  useEffect(() => {
    const now = Object.fromEntries(order.map((id, i) => [id, i]));
    if (prev.current) {
      const add = {};
      for (const id of order) {
        const before = prev.current[id];
        if (before != null && before !== now[id]) add[id] = now[id] < before ? 'up' : 'down';
      }
      if (Object.keys(add).length) {
        setMarks((m) => ({ ...m, ...add }));
        // Si vuelve a cambiar de lugar antes de que se apague, manda el último cambio
        const mine = {}; for (const id of Object.keys(add)) { mine[id] = (turn.current[id] ?? 0) + 1; turn.current[id] = mine[id]; }
        const tm = setTimeout(() => { timers.current.delete(tm); setMarks((m) => { const n = { ...m }; for (const id of Object.keys(mine)) if (turn.current[id] === mine[id]) delete n[id]; return n; }); }, ms);
        timers.current.add(tm);
      }
    }
    prev.current = now;
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return marks;
}

export function PosArrow({ dir }) {
  if (!dir) return null;
  return <span className={'pos-arrow ' + dir} aria-label={dir === 'up' ? 'Ganó posición' : 'Perdió posición'}>{dir === 'up' ? '▲' : '▼'}</span>;
}
