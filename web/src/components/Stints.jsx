import { TYRE } from '../lib/sim';

/** Neumáticos usados por cada piloto, vuelta por vuelta (una barra por piloto, un color por compuesto). */
export default function Stints({ byDriver, order, info, total: laps }) {
  const total = Math.max(1, Number(laps) || 0);
  return (
    <div className="stints" role="img" aria-label="Neumáticos usados por cada piloto, vuelta por vuelta">
      {order.map((id) => {
        const rows = (byDriver.get(id) ?? []).filter((r) => r.status !== 'dnf');
        const stints = [];
        for (const r of rows) {
          const cur = stints[stints.length - 1];
          // Mismo juego: mismo compuesto y la goma envejeció lo que corresponde (un usado del mismo compuesto es otro stint)
          const grew = cur ? (r.tyre_age ?? 0) - cur.age : 0;
          if (cur && cur.tyre === r.tyre && grew > 0 && grew <= r.lap - cur.to) { cur.to = r.lap; cur.age = r.tyre_age; } else stints.push({ tyre: r.tyre, from: r.lap, to: r.lap, age: r.tyre_age ?? 0 });
        }
        return (
          <div key={id} className="stint-row">
            <span className="sn">{info[id]?.code}</span>
            <span className="st">
              {stints.map((s, i) => (
                <i key={i} style={{ left: `${((s.from - 1) / total) * 100}%`, width: `${((s.to - s.from + 1) / total) * 100}%`, background: TYRE[s.tyre]?.color }} title={`${TYRE[s.tyre]?.name}: vueltas ${s.from}–${s.to}`} />
              ))}
            </span>
          </div>
        );
      })}
      <div className="stint-legend">{Object.entries(TYRE).map(([k, t]) => <span key={k}><i style={{ background: t.color }} />{t.name}</span>)}</div>
    </div>
  );
}

