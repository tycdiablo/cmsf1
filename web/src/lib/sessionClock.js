/** Reloj de las prácticas y la clasificación: tandas y banderas rojas (el reloj se detiene, como en el motor). */
/**
 * Banderas rojas ya transmitidas (hasta el tiempo t): [{ a: empieza, b: se reanuda }]. Como en el motor, el reloj se
 * detiene: la tanda en curso y las que siguen terminan más tarde.
 */
export function redPeriods(list, t) {
  const events = [...(list ?? [])].sort((x, y) => x.t - y.t); // por WebSocket pueden llegar desordenados
  const out = [];
  for (const e of events) {
    if (e.kind !== 'red' || e.t > t) continue;
    // Si todavía no se transmitió la reanudación, la roja sigue: el reloj queda congelado hasta ahora
    const g = events.find((x) => x.kind === 'green' && x.t > e.t && x.t <= t);
    out.push(g ? { a: e.t, b: g.t } : { a: e.t, b: Math.max(e.t, t), open: true });
  }
  return out.sort((x, y) => x.a - y.a);
}
export function withReds(segs, reds) {
  const out = segs.map((g) => ({ ...g }));
  for (const r of reds) {
    const dur = r.b - r.a;
    const i = out.findIndex((g) => r.a >= g.start && r.a < g.end);
    if (i < 0) continue;
    for (let k = i; k < out.length; k++) { if (k > i) out[k].start += dur; out[k].end += dur; out[k].flag += dur; }
  }
  return out;
}

/** Tandas de la clasificación en tiempo de sesión (igual que el motor). */
export function segments(sim) {
  const f = sim.input.format ?? {};
  const base = sim.input.circuit.base_lap_ms;
  if (sim.session.startsWith('practica')) { const d = f.duration_ms ?? 1800000; return [{ name: 'FP', start: 0, end: d, flag: d + base, keep: 0 }]; }
  const n = sim.input.drivers.length;
  const cut2 = n > 15 ? n - Math.ceil((n - 10) / 2) : n;
  const list = cut2 === n ? [[1, Math.min(10, n)], [3, 0]] : [[1, cut2], [2, Math.min(10, cut2)], [3, 0]];
  const durs = [f.q1_ms ?? 360000, f.q2_ms ?? 300000, f.q3_ms ?? 240000];
  let start = 0;
  return list.map(([seg, keep]) => {
    const dur = durs[seg - 1];
    const s = { name: 'Q' + seg, start, end: start + dur, flag: start + dur + base, keep };
    start = s.flag + (f.break_ms ?? 60000);
    return s;
  });
}


/** Estado del reloj en el tiempo de sesión t: tanda actual, si hay roja, lo que falta y lo que va. */
export function sessionClock(sim, events, t) {
  const reds = redPeriods(events, t);
  const segs = withReds(segments(sim), reds);
  const cur = segs.find((s) => t < s.flag) ?? segs[segs.length - 1];
  const paused = (from, to) => reds.reduce((acc, r) => acc + Math.max(0, Math.min(r.b, to) - Math.max(r.a, from)), 0);
  const red = reds.find((r) => r.open || (t >= r.a && t < r.b)) ?? null;
  const remaining = !cur ? 0 : t < cur.start ? cur.start - t : Math.max(0, cur.end - t - paused(t, cur.end));
  const elapsed = !cur ? 0 : Math.max(0, t - cur.start - paused(cur.start, t));
  return { reds, segs, cur, red, remaining, elapsed, paused };
}
