/**
 * Consulta repetida que no ahoga a la base: espera la respuesta antes de volver a pedir (nunca se encima), se frena sola
 * si la base está lenta (espera al menos el doble de lo que tardó, hasta 30 s) y con la pestaña tapada pide 5 veces menos.
 * Devuelve la función para frenarla; `stop.now()` pide ya mismo (si no hay una consulta en curso).
 */
export function poll(fn, everyMs) {
  let alive = true, timer = null, busy = false, again = false;
  const run = async () => {
    if (!alive) return;
    if (busy) { again = true; return; }
    clearTimeout(timer); busy = true; again = false;
    const t0 = Date.now();
    try { await fn(); } catch { /* sigue en la próxima */ }
    busy = false;
    if (!alive) return;
    timer = setTimeout(run, again ? 300 : pollWait(everyMs, Date.now() - t0));
  };
  const onShow = () => { if (!document.hidden) run(); };
  document.addEventListener('visibilitychange', onShow);
  run();
  const stop = () => { alive = false; clearTimeout(timer); document.removeEventListener('visibilitychange', onShow); };
  stop.now = run;
  return stop;
}
/** Espera hasta la próxima consulta según lo que tardó la última y si la pestaña está a la vista. */
export function pollWait(everyMs, tookMs) {
  const hidden = typeof document !== 'undefined' && document.hidden;
  return Math.max(hidden ? everyMs * 5 : everyMs, tookMs > 1000 ? Math.min(30000, tookMs * 2) : 0);
}
