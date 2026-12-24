// Atributos detallados de los pilotos (0–100). Se guardan en drivers.attrs (jsonb).
// Afectan la carrera: la función de simulación los mezcla con la valoración pública (ver effectiveRating).
export const ATTRS = [
  ['pace', 'Ritmo', 'Velocidad pura en carrera.'],
  ['qualy', 'Clasificación', 'Una vuelta lanzada.'],
  ['aggression', 'Agresividad', 'Más ataque, pero más riesgo de incidentes.'],
  ['defense', 'Defensa', 'Qué tan difícil es pasarlo.'],
  ['overtaking', 'Adelantamientos', 'Capacidad de ganar posiciones.'],
  ['consistency', 'Consistencia', 'Evita errores y abandonos.'],
  ['starts', 'Salidas', 'Reacción y arranque.'],
  ['wet', 'Lluvia', 'Rendimiento con la pista mojada.'],
  ['tyres', 'Cuidado de neumáticos', 'Desgaste y degradación.'],
];
export const ATTR_KEYS = ATTRS.map((a) => a[0]);

export const clamp = (n, lo = 1, hi = 99) => Math.max(lo, Math.min(hi, Math.round(n)));

/** Valores a mostrar: lo guardado, o la valoración pública si todavía no se cargó nada. */
export function attrsOf(driver) {
  const a = driver?.attrs ?? {};
  return Object.fromEntries(ATTR_KEYS.map((k) => [k, Number.isFinite(Number(a[k])) && a[k] !== '' && a[k] != null ? Number(a[k]) : null]));
}
export const hasAttrs = (driver) => Object.values(attrsOf(driver)).some((v) => v != null);

/** Misma fórmula que usa la simulación (supabase/functions/simulate-race). */
// Los atributos se comparan contra la propia valoración del piloto (no contra 50): un piloto de 90 con ritmo 92 gana un
// poquito y uno con ritmo 85 pierde un poquito. Antes se medían contra 50 y todos los pilotos con atributos altos
// quedaban topeados en 100 en la simulación.
export function effectiveRating(rating, attrs) {
  const a = attrs ?? {};
  const g = (k) => (Number.isFinite(Number(a[k])) && a[k] !== '' && a[k] != null ? Number(a[k]) : rating);
  if (!Object.keys(a).length) return rating;
  const delta = (g('pace') - rating) * 0.35 + (g('qualy') - rating) * 0.1 + (g('consistency') - rating) * 0.1 + (g('overtaking') - rating) * 0.05;
  return clamp(rating + delta, 1, 100);
}

/**
 * Calcula atributos a partir de los resultados cargados (FGC + la página).
 * results: filas de race_results del piloto (session 'carrera') con { position, grid, status, race_id }
 * field: cantidad típica de pilotos en la parrilla (para normalizar).
 * Cada atributo mezcla 50 % la valoración pública y 50 % lo que dicen los datos.
 */
export function computeAttrs(driver, results, poles = 0, field = 10) {
  const rs = results.filter((r) => r.session === 'carrera' || r.session == null);
  if (!rs.length) return null;
  const fin = rs.filter((r) => r.status === 'fin' && r.position);
  const n = rs.length;
  const dnfRate = rs.filter((r) => r.status === 'dnf').length / n;
  const avgPos = fin.length ? fin.reduce((s, r) => s + r.position, 0) / fin.length : field;
  const withGrid = fin.filter((r) => r.grid);
  const avgGrid = withGrid.length ? withGrid.reduce((s, r) => s + r.grid, 0) / withGrid.length : avgPos;
  const gain = withGrid.length ? withGrid.reduce((s, r) => s + (r.grid - r.position), 0) / withGrid.length : 0;
  const wins = rs.filter((r) => r.position === 1).length / n;
  const sd = fin.length > 1 ? Math.sqrt(fin.reduce((s, r) => s + (r.position - avgPos) ** 2, 0) / fin.length) : 3;
  const norm = (pos) => 100 - ((pos - 1) / Math.max(1, field - 1)) * 70;
  const prior = driver.rating ?? 70;
  const mix = (stat) => clamp(prior * 0.5 + stat * 0.5, 20, 99);
  return {
    pace: mix(norm(avgPos) + wins * 25),
    qualy: mix(norm(avgGrid) + Math.min(15, (poles / n) * 40)),
    aggression: mix(50 + gain * 3 + dnfRate * 40),
    defense: mix(prior + (avgPos < avgGrid ? 6 : -4)),
    overtaking: mix(50 + gain * 9),
    consistency: mix(100 - dnfRate * 150 - sd * 4),
    starts: mix(50 + gain * 5),
    wet: mix(prior),
    tyres: mix(100 - dnfRate * 60 - sd * 2),
  };
}
