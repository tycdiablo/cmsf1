// Dónde está cada auto en una práctica / test, reconstruido SÓLO con lo que ya reveló el servidor.
//
// El motor no guarda "salidas a pista": cada vuelta lanzada trae su hora de cierre (total_ms) y su duración (lap_ms).
// De ahí salen los tramos:
//   · vuelta de salida (out lap): 1,25 vueltas base antes de la primera vuelta lanzada de la tanda (así la arma el motor)
//   · vueltas lanzadas: [total_ms - lap_ms, total_ms], una detrás de otra en la misma tanda
//   · vuelta de regreso (in lap): después de la última vuelta lanzada, hasta volver a boxes
// Una vuelta sin tiempo (lap_ms nulo) es la del choque o la falla: el auto avanza hasta el punto del accidente y queda parado.
// Entre tanda y tanda el auto está en boxes (no se dibuja).

const OUT_LAP = 1.25;   // x vuelta base (igual que el motor)
const IN_LAP = 1.1;     // x vuelta base (sólo visual)
const STOPPED_MS = 90000; // un auto parado se queda en pista este rato antes de que lo retiren

/** Armado de los tramos de un piloto: [{ s, e, kind: 'out' | 'fly' | 'in' | 'crash', pc? }] ordenados por hora. */
export function buildSchedule(rows, baseMs, driverId = 0) {
  const laps = rows.map((r) => ({ s: r.total_ms - (r.lap_ms ?? baseMs), e: r.total_ms, crash: r.lap_ms == null }))
    .sort((a, b) => a.s - b.s || a.e - b.e);

  // Las vueltas seguidas (una empieza donde termina la otra) forman una tanda
  const stints = [];
  for (const lap of laps) {
    // La vuelta del choque no trae duración: se la une a la tanda cuyo cierre queda a una vuelta de distancia
    const st = lap.crash
      ? stints.filter((x) => !x.crash && lap.e - x.end > 0.7 * baseMs && lap.e - x.end < 1.5 * baseMs)
        .sort((a, b) => Math.abs(lap.e - a.end - baseMs) - Math.abs(lap.e - b.end - baseMs))[0]
      : stints.find((x) => !x.crash && Math.abs(x.end - lap.s) <= 3);
    if (st && lap.crash) lap.s = st.end;
    if (st) { st.laps.push(lap); st.end = lap.e; st.crash = lap.crash; } else stints.push({ laps: [lap], end: lap.e, crash: lap.crash });
  }
  for (const st of stints) st.start = st.laps[0].s - OUT_LAP * baseMs;
  stints.sort((a, b) => a.start - b.start);

  // Un auto no puede estar en dos lugares: si una tanda empieza antes de que termine la anterior, no se dibuja
  const kept = [];
  for (const st of stints) {
    const prev = kept[kept.length - 1];
    if (prev && st.start < prev.end + (prev.crash ? STOPPED_MS : 0) - 5) continue;
    kept.push(st);
  }

  const out = [];
  kept.forEach((st, i) => {
    out.push({ s: st.start, e: st.laps[0].s, kind: 'out' });
    for (const lap of st.laps) out.push(lap.crash ? { s: lap.s, e: lap.e, kind: 'crash', pc: 0.12 + ((driverId * 37) % 70) / 100 } : { s: lap.s, e: lap.e, kind: 'fly' });
    if (st.crash) {
      out.push({ s: st.end, e: st.end + STOPPED_MS, kind: 'stopped', pc: 0.12 + ((driverId * 37) % 70) / 100 });
    } else {
      const next = kept[i + 1];
      const e = Math.min(st.end + IN_LAP * baseMs, next ? next.start : Infinity);
      if (e > st.end) out.push({ s: st.end, e, kind: 'in' });
    }
  });
  return out;
}

/** Posición del auto en el instante t: { progress (0..1 de la vuelta), kind } o null si está en boxes. */
export function locate(schedule, t) {
  for (const seg of schedule) {
    if (t < seg.s) return null;
    if (t >= seg.e) continue;
    const f = (t - seg.s) / Math.max(1, seg.e - seg.s);
    if (seg.kind === 'crash') return { progress: f * seg.pc, kind: 'crash' };
    if (seg.kind === 'stopped') return { progress: seg.pc, kind: 'stopped' };
    return { progress: f, kind: seg.kind };
  }
  return null;
}
