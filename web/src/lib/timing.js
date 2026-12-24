// Cronometraje en vivo (sin dependencias: se puede probar con Node).

/** Bandera roja en carrera: mientras dura, los autos esperan quietos (el motor corre sus tiempos la duración de la pausa). */
export function freezeT(positions, t) {
  const f = positions?.freeze;
  return f && t >= Number(f.from) && t < Number(f.until) ? Number(f.until) : t;
}

/**
 * Camino exacto de un auto (motor paso a paso): puntos [avance, ms, marca] cada ~4,5 s. Donde hay camino no se estima nada.
 * En carrera el avance son vueltas recorridas; en prácticas y clasificación, el de la vuelta en curso.
 */
export function trailAt(tr, t) {
  if (!Array.isArray(tr) || !tr.length || t < tr[0][1]) return null;
  let i = tr.length - 1;
  while (i > 0 && tr[i][1] > t) i -= 1;
  const a = tr[i], b = tr[i + 1];
  if (b) return { p: a[0] + (b[0] - a[0]) * Math.min(1, (t - a[1]) / Math.max(1, b[1] - a[1])), mark: a[2] ?? 0 };
  // Pasó lo último que se sabe: sigue un poco al mismo ritmo hasta que llegue el dato siguiente
  const z = tr[i - 1], v = z && a[1] > z[1] ? (a[0] - z[0]) / (a[1] - z[1]) : 0;
  return { p: a[0] + Math.min(0.03, v * (t - a[1])), mark: z?.[2] ?? 0 };
}
/** Cuándo pasó por ese punto (null si el camino guardado no llega). */
export function trailTime(tr, p) {
  if (!Array.isArray(tr) || !tr.length || p < tr[0][0] || p > tr[tr.length - 1][0]) return null;
  for (let i = 1; i < tr.length; i++) if (tr[i][0] >= p) { const a = tr[i - 1], b = tr[i]; return b[0] > a[0] ? a[1] + (b[1] - a[1]) * (p - a[0]) / (b[0] - a[0]) : b[1]; }
  return tr[0][1];
}
/** Suma lo nuevo del camino a lo que ya se había recibido (carrera), para medir diferencias grandes con el mismo detalle. */
export function keepTrails(prev, next) {
  if (!prev?.cars || next?.kind !== 'race') return next;
  const old = new Map(prev.cars.map((c) => [c.id, c.tr]));
  return { ...next, cars: next.cars.map((c) => {
    const o = old.get(c.id);
    if (!c.tr?.length || !o?.length) return c;
    return { ...c, tr: [...o.filter((x) => x[1] < c.tr[0][1] && x[0] <= c.tr[0][0]), ...c.tr].slice(-90) };
  }) };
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


/**
 * Cronometraje CONTINUO (lo que muestra la transmisión): en cada instante, dónde está cada auto dentro de su sector
 * (el motor sabe cuándo empezó y cuándo termina el sector en curso) y, para la diferencia, cuánto antes pasó el líder
 * (o el de adelante) por ESE MISMO punto de la pista. Así orden y diferencias se mueven todo el tiempo, igual que el mapa.
 * Devuelve Map(id → { pos, p (vueltas recorridas), gapMs, intMs, lapsDown, lapsDownInt, out, fin }) o null.
 */
export function liveTower(positions, byDriver, t) {
  if (!positions?.cars?.length) return null;
  const tt = freezeT(positions, t);
  // Hora en que el auto pasó (o va a pasar, si el motor ya lo sabe) por la línea g = inicio del sector g%3 de la vuelta g/3+1
  const lineAt = (c, g) => {
    if (g < 0) return null;
    const gs = 3 * (c.lap ?? 0) + (c.s ?? 0);
    if (c.w === 'track' && g === gs && c.t0 != null) return Number(c.t0);
    if (c.w === 'track' && g === gs + 1 && c.te != null) return Number(c.te);
    const rows = byDriver.get(c.id) ?? [];
    const L = Math.floor(g / 3) + 1, k = g % 3, cur = (c.lap ?? 0) + 1;
    const row = rows.find((r) => r.lap === L);
    let start, secs;
    if (L === cur && c.ls != null) { start = Number(c.ls); secs = c.sm; }
    else if (row?.lap_ms != null && Array.isArray(row.secs)) { start = row.total_ms - row.lap_ms; secs = row.secs; }
    else if (L === cur - 1 && (c.s ?? 0) === 0 && c.ls != null && Array.isArray(c.sm)) { secs = c.sm; start = Number(c.ls) - c.sm.reduce((a, v) => a + (Number(v) || 0), 0); }
    else { if (k === 0) { const p = rows.find((r) => r.lap === L - 1); return L === 1 ? 0 : p?.total_ms ?? null; } return null; }
    let at = start;
    for (let j = 0; j < k; j++) { const v = Number(secs?.[j]); if (!Number.isFinite(v)) return null; at += v; }
    return at;
  };
  const list = [];
  for (const c of positions.cars) {
    if (c.w === 'out') { list.push({ id: c.id, out: true, p: -1, c }); continue; }
    if (c.w === 'fin') {
      const row = (byDriver.get(c.id) ?? []).find((r) => r.lap === c.lap);
      if (row && row.total_ms <= tt) { list.push({ id: c.id, fin: true, p: c.lap ?? 0, at: row.total_ms, c }); continue; }
    }
    if (c.tr?.length) { // camino exacto
      const p = trailAt(c.tr, tt)?.p ?? c.tr[0][0], g3 = Math.floor(p * 3 + 1e-6);
      list.push({ id: c.id, p, g: g3, f: Math.max(0, p * 3 - g3), c }); continue;
    }
    // Sector en el que está para el que mira (el motor puede ir unos segundos adelante)
    let g = 3 * (c.lap ?? 0) + (c.s ?? 0);
    if (c.w === 'fin') g = 3 * (c.lap ?? 0) - 1;
    let a = lineAt(c, g);
    for (let back = 0; (a == null || a > tt) && back < 4 && g > 0; back++) { g -= 1; a = lineAt(c, g); }
    if (a == null || a > tt) { list.push({ id: c.id, p: 0, g: 0, f: 0, c }); continue; }
    const b = lineAt(c, g + 1);
    const f = b != null && b > a ? Math.max(0, Math.min(0.999, (tt - a) / (b - a))) : 0;
    list.push({ id: c.id, p: (g + f) / 3, g, f, c });
  }
  list.sort((x, y) => (x.out - y.out) || (y.p - x.p) || ((x.at ?? 0) - (y.at ?? 0)));
  const lead = list[0];
  const timeAt = (ref, g, f) => {
    const exact = trailTime(ref.c.tr, (g + f) / 3);
    if (exact != null) return exact;
    const a = lineAt(ref.c, g), b = lineAt(ref.c, g + 1);
    if (a == null) return null;
    return b != null && b > a ? a + f * (b - a) : a;
  };
  const diff = (x, ref) => {
    if (!ref || ref === x || ref.out) return { ms: 0, laps: 0 };
    if (x.fin && ref.fin) {
      const laps = Math.round(ref.p - x.p);
      return laps >= 1 ? { ms: null, laps } : { ms: Math.max(0, x.at - ref.at), laps: 0 };
    }
    const laps = Math.floor(ref.p - x.p + 1e-9);
    if (laps >= 1) return { ms: null, laps };
    const T = x.fin ? x.at : timeAt(ref, x.g, x.f);
    const T2 = x.fin ? timeAt(ref, 3 * Math.round(x.p), 0) : T;
    if (T2 == null) return { ms: null, laps: 0 };
    return { ms: Math.max(0, (x.fin ? x.at : tt) - T2), laps: 0 };
  };
  const out = new Map();
  list.forEach((x, i) => {
    if (x.out) { out.set(x.id, { pos: i + 1, out: true }); return; }
    const prev = list[i - 1];
    const gl = diff(x, lead), gi = diff(x, prev);
    out.set(x.id, { pos: i + 1, p: x.p, fin: !!x.fin, gapMs: gl.ms, intMs: gi.ms, lapsDown: gl.laps, lapsDownInt: gi.laps });
  });
  return out;
}
