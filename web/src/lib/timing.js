// Cronometraje en vivo (sin dependencias: se puede probar con Node).

/** Bandera roja en carrera: mientras dura, los autos esperan quietos (el motor corre sus tiempos la duración de la pausa). */
export function freezeT(positions, t) {
  const f = positions?.freeze;
  return f && t >= Number(f.from) && t < Number(f.until) ? Number(f.until) : t;
}

/**
 * Cronometraje en vivo como en la F1: posiciones y diferencias en cada línea de cronometraje (el final de cada sector,
 * 3 por vuelta). La diferencia de un auto es cuánto después que el otro pasó por la última línea que cruzó.
 * Usa las vueltas ya transmitidas (con sus parciales) y el estado en vivo de la vuelta en curso (inicio y parciales).
 * Nada se estima: por eso no salta al cruzar la meta. Devuelve Map(id → { g, at, gapMs, intMs, lapsDown, lapsDownInt, pos })
 * o null si no hay datos en vivo.
 */
export function timingTower(positions, byDriver, t) {
  if (!positions?.cars?.length) return null;
  const tt = freezeT(positions, t);
  const cross = (c, g) => {
    if (g < 0) return null;
    const rows = byDriver.get(c.id) ?? [];
    const L = Math.floor(g / 3) + 1, k = g % 3; // línea g = inicio del sector k de la vuelta L
    const cur = (c.lap ?? 0) + 1;
    let start, secs;
    const row = rows.find((r) => r.lap === L);
    if (L === cur && c.ls != null) { start = Number(c.ls); secs = c.sm; }
    else if (row?.lap_ms != null && Array.isArray(row.secs)) { start = row.total_ms - row.lap_ms; secs = row.secs; }
    else if (L === cur - 1 && (c.s ?? 0) === 0 && c.ls != null && Array.isArray(c.sm)) {
      // El motor va unos segundos adelante de la transmisión: el auto ya empezó otra vuelta, pero para el que mira
      // sigue en la anterior (todavía no publicada). Sus parciales siguen en el estado hasta que se pisan.
      secs = c.sm; start = Number(c.ls) - c.sm.reduce((a, v) => a + (Number(v) || 0), 0);
    } else {
      start = L === 1 ? 0 : rows.find((r) => r.lap === L - 1)?.total_ms;
      secs = row?.secs;
    }
    if (start == null) return null;
    let at = start;
    for (let j = 0; j < k; j++) { const v = Number(secs?.[j]); if (!Number.isFinite(v)) return null; at += v; }
    return at <= tt ? at : null;
  };
  const list = [];
  for (const c of positions.cars) {
    if (c.w === 'out') { list.push({ id: c.id, out: true, g: -1, at: Infinity, c }); continue; }
    // Última línea que cruzó (para el que mira, con la demora de la transmisión)
    let g = c.w === 'fin' ? 3 * (c.lap ?? 0) : 3 * (c.lap ?? 0) + (c.s ?? 0);
    const finRow = c.w === 'fin' ? (byDriver.get(c.id) ?? []).find((r) => r.lap === c.lap) : null;
    let at = c.w === 'fin' ? (finRow && finRow.total_ms <= tt ? finRow.total_ms : null) : (c.t0 != null && Number(c.t0) <= tt ? Number(c.t0) : null);
    for (let back = 0; at == null && back < 4 && g > 0; back++) { g -= 1; at = cross(c, g); }
    if (at == null) { g = 0; at = 0; }
    list.push({ id: c.id, g, at, c });
  }
  list.sort((a, b) => (a.out - b.out) || (b.g - a.g) || (a.at - b.at));
  const lead = list[0];
  const out = new Map();
  list.forEach((x, i) => {
    if (x.out) { out.set(x.id, { pos: i + 1, out: true }); return; }
    const prev = list[i - 1];
    const diff = (ref) => {
      if (!ref || ref === x) return { ms: 0, laps: 0 };
      const laps = Math.floor((ref.g - x.g) / 3);
      if (laps >= 1) return { ms: null, laps };
      const rt = cross(ref.c, x.g);
      return { ms: rt == null ? null : Math.max(0, x.at - rt), laps: 0 };
    };
    const gl = diff(lead), gi = diff(prev && !prev.out ? prev : null);
    out.set(x.id, { pos: i + 1, g: x.g, at: x.at, gapMs: gl.ms, lapsDown: gl.laps, intMs: gi.ms, lapsDownInt: gi.laps });
  });
  return out;
}

