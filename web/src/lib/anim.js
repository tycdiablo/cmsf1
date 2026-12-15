import { useEffect, useState } from 'react';

/**
 * Animaciones de la página, cada sección se prende o apaga por separado (se guarda en el navegador).
 * Se aplican con atributos en <html> (data-anim-<sección>="off") que lee styles.css. Si el sistema pide menos
 * movimiento (prefers-reduced-motion), arrancan apagadas hasta que la persona las prenda.
 */
export const ANIM_SECTIONS = [
  ['page', 'Cambio de página', 'La página nueva entra con un fundido suave.'],
  ['cards', 'Tarjetas y paneles', 'Aparecen subiendo de a poco al abrir una página.'],
  ['lists', 'Listas y tablas', 'Las filas entran una detrás de la otra.'],
  ['chat', 'Chat y comunidad', 'Los mensajes y posteos nuevos entran deslizándose.'],
  ['buttons', 'Botones y pestañas', 'Se levantan al pasar el mouse y se hunden al tocarlos.'],
  ['live', 'Transmisión en vivo', 'Avisos, banderas y carteles que entran y salen con movimiento.'],
  ['menu', 'Menú y avisos', 'El menú del celular y los mensajes de la página se deslizan.'],
];
const KEY = 'cmsf1-anim';

export function readAnim() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { /* sin storage */ }
  const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return Object.fromEntries(ANIM_SECTIONS.map(([k]) => [k, saved && typeof saved[k] === 'boolean' ? saved[k] : !reduced]));
}

export function applyAnim(prefs) {
  const el = document.documentElement;
  for (const [k] of ANIM_SECTIONS) {
    if (prefs[k]) delete el.dataset[`anim${k[0].toUpperCase()}${k.slice(1)}`];
    else el.dataset[`anim${k[0].toUpperCase()}${k.slice(1)}`] = 'off';
  }
}

export function useAnimPrefs() {
  const [prefs, setPrefs] = useState(readAnim);
  useEffect(() => { applyAnim(prefs); }, [prefs]);
  const set = (k, v) => setPrefs((p) => {
    const n = k === '*' ? Object.fromEntries(ANIM_SECTIONS.map(([kk]) => [kk, v])) : { ...p, [k]: v };
    try { localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* sin storage */ }
    return n;
  });
  return [prefs, set];
}

// Al cargar la página
if (typeof document !== 'undefined') applyAnim(readAnim());
