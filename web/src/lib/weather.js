// Lluvia: cómo llamarla según la intensidad del motor (0–100 por vuelta) y su ícono.
export function rainLevel(rain) {
  const r = Number(rain) || 0;
  if (r <= 0) return null;
  if (r < 20) return { key: 'llovizna', label: 'Llovizna', icon: '🌦️' };
  if (r < 45) return { key: 'lluvia', label: 'Lluvia', icon: '🌧️' };
  if (r < 70) return { key: 'fuerte', label: 'Lluvia fuerte', icon: '🌧️' };
  return { key: 'diluvio', label: 'Diluvio', icon: '⛈️' };
}
/** Texto corto del estado de la pista para las tarjetas: "Seca", "Húmeda", "Mojada", "Muy mojada". */
export function trackWetness(wet) {
  const w = Number(wet) || 0;
  return w < 0.1 ? 'Seca' : w < 0.35 ? 'Húmeda' : w < 0.7 ? 'Mojada' : 'Muy mojada';
}
