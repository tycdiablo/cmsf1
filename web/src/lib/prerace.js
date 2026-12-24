// Lo que pasa antes de largar, igual en la transmisión y en el Dashboard:
//   previa (intro, cartel y globo, circuito, neumáticos, grilla) → vuelta de formación → semáforo → largada.
import { BROADCAST_DELAY_MS } from './sim';

/** El último minuto antes de la hora de largada es la vuelta de formación. */
export const FORMATION_MS = 60000;
/** La previa entera dura ~2 min 50: se abre con margen para terminar antes de la vuelta de formación. */
export const PREVIA_MS = 190000;
// [lo mínimo que tiene que faltar para la vuelta de formación (ms), pantalla por la que se engancha el que entra tarde]
const PREVIA_FROM = [[172000, 'intro'], [125000, 'titulo'], [107000, 'circuito'], [85000, 'neumaticos'], [17000, 'grilla']];
export const previaStage = (toFormation) => PREVIA_FROM.find(([min]) => toFormation >= min)?.[1] ?? null;

/** Grilla real de largada: el mismo orden que arma el motor (live.js → initRace) */
export function startGrid(input) {
  let g = [...input.grid];
  const teamOf = Object.fromEntries((input.drivers ?? []).map((d) => [d.id, d.team_id]));
  const ids = Object.keys(teamOf).map(Number).sort((a, b) => a - b);
  g = g.filter((id) => teamOf[id] != null);
  for (const id of ids) if (!g.includes(id)) g.push(id);
  for (const pen of input.grid_penalties ?? []) {
    for (const id of ids.filter((x) => teamOf[x] === pen.team_id && (pen.driver_id == null || pen.driver_id === x))) {
      const i = g.indexOf(id);
      g.splice(i, 1); g.splice(Math.min(g.length, i + pen.places), 0, id);
    }
  }
  const pits = (input.pit_start ?? []).map((x) => x.driver_id);
  return [...g.filter((id) => !pits.includes(id)), ...g.filter((id) => pits.includes(id))];
}

// Arranca y frena suave (12 % del tiempo cada una) y va parejo en el medio
const RAMP = 0.12;
function ease(u) {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const v = 1 / (1 - RAMP);
  if (u < RAMP) return (v * u * u) / (2 * RAMP);
  if (u > 1 - RAMP) return 1 - (v * (1 - u) ** 2) / (2 * RAMP);
  return v * (u - RAMP / 2);
}

/**
 * Dónde está cada auto antes de largar. `sinceStart`: ms desde la hora de largada (negativo = falta).
 * Salen de a uno desde su cajón, dan la vuelta en fila y vuelven a formarse; los que largan desde boxes esperan ahí.
 */
export function formationCars(gridIds, sinceStart, lengthKm, pitIds = []) {
  const lengthM = (Number(lengthKm) || 5) * 1000, t = sinceStart + FORMATION_MS;
  const gap = Math.min(250, 5000 / Math.max(1, gridIds.length));
  return gridIds.map((id, i) => {
    if (pitIds.includes(id)) return { id, pos: i + 1, progress: 0.985 - 0.002 * (i % 8), pit: true, side: 0, form: true };
    const s = ease((t - i * gap) / 53000);
    const p = 1 - ((i + 1) * 8) / lengthM + s;
    return { id, pos: i + 1, progress: ((p % 1) + 1) % 1, pit: false, side: s > 0 && s < 1 ? 0 : i % 2 ? -1 : 1, form: true };
  });
}
