/**
 * Qué está pasando con cada auto en el instante t (para los círculos del mapa):
 *  pit  → entró a boxes hace poco (titila celeste)
 *  inc  → choque, toque, trompo, error o falla reciente (titila amarillo)
 *  mech → falla mecánica reciente (además, humo)
 */
const INC = new Set(['crash', 'collision', 'spin', 'error', 'lockup', 'dnf']);
export function carAlerts(events, t) {
  const pit = new Set(), inc = new Set(), mech = new Set();
  if (t == null || t < 0) return { pit, inc, mech };
  for (const e of events ?? []) {
    if (e.t > t) continue;
    const age = t - e.t;
    if (e.kind === 'pit' && age < 22000) for (const d of e.drivers ?? []) pit.add(d);
    if (INC.has(e.kind) && age < 12000) for (const d of e.drivers ?? []) inc.add(d);
    if (e.kind === 'dnf' && age < 30000 && /falla|problema t[eé]cnico|abandona con el auto roto/i.test(e.text)) for (const d of e.drivers ?? []) mech.add(d);
  }
  return { pit, inc, mech };
}
