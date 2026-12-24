import { lazy } from 'react';

const KEY = 'cmsf1-recarga';
/** ¿El error es de un pedazo de la página que ya no existe (se publicó una versión nueva con la pestaña abierta)? */
export const isChunkError = (e) => /dynamically imported module|Importing a module script failed|Failed to fetch|Unable to preload|ChunkLoadError/i.test(String(e?.message ?? e));
/** Recarga una sola vez por minuto, para no quedar en un bucle si lo que falla es la conexión. */
export function reloadOnce() {
  let last = 0;
  try { last = Number(sessionStorage.getItem(KEY)) || 0; } catch { return false; }
  if (Date.now() - last < 60000) return false;
  try { sessionStorage.setItem(KEY, String(Date.now())); } catch { return false; }
  window.location.reload();
  return true;
}

/** Como React.lazy, pero si el archivo no está reintenta y, si la página quedó vieja, la recarga sola. */
export const lazyPage = (load) => lazy(() => load().catch(() => new Promise((r) => setTimeout(r, 800)).then(load)).catch((e) => {
  if (isChunkError(e) && reloadOnce()) return new Promise(() => {});
  throw e;
}));
