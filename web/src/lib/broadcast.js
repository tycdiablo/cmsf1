/**
 * Atraso de la transmisión. El motor en vivo guarda el estado cada 3 s y cada auto se dibuja con ese estado, así que la
 * página tiene que ir un poco atrás para no quedarse sin datos. Antes eran 13 s fijos; ahora son 7 s si la base responde
 * bien y se estira sola (hasta 15 s) si los datos llegan tarde: el reloj va más lento un rato en vez de congelarse y
 * saltar. Cuando se normaliza vuelve de a poco. Sin dependencias (se prueba con node).
 */
export const DELAY_BASE = 7000, DELAY_MAX = 15000, TICK_MS = 3000;
const MARGIN = 700; // colchón entre lo más viejo que puede ser un dato y lo que se muestra

export function createBroadcast() {
  const s = { delay: DELAY_BASE, h: null, needs: [], last: null, muteUntil: 0, lag: 1100, miss: 0 }; // lag: cuánto después de `h` queda guardado (se aprende solo)
  return {
    get delay() { return s.delay; },
    get horizon() { return s.h; },
    reset() { s.delay = DELAY_BASE; s.h = null; s.needs = []; s.last = null; s.muteUntil = 0; s.lag = 1100; s.miss = 0; },
    /** Al volver a mirar la pestaña: lo que no se pidió mientras estaba tapada no es culpa de la base. */
    mute(simNow) { s.muteUntil = simNow + 5000; s.needs = []; },
    /** Llegó un estado calculado hasta `h` (ms de sesión); `simNow` = ms desde la largada según el servidor. Devuelve si es nuevo. */
    data(h, simNow) {
      if (s.h != null && h <= s.h) { s.lag = Math.min(2600, s.lag + 200); s.miss += 1; return false; }
      if (!s.miss) s.lag = Math.max(900, s.lag - 15);
      s.miss = 0;
      if (s.h != null && simNow > s.muteUntil) { s.needs.push(simNow - s.h + MARGIN); if (s.needs.length > 12) s.needs.shift(); }
      s.h = h;
      return true;
    },
    /** Mueve el atraso hacia lo que hace falta: sube hasta 0,35 s por segundo, baja 0,1 (el reloj nunca va para atrás). */
    step(simNow) {
      const dt = s.last == null ? 0 : Math.max(0, Math.min(1000, simNow - s.last)); s.last = simNow;
      if (s.h == null || simNow <= DELAY_BASE + 3000) return s.delay; // durante el semáforo no se toca
      const stale = simNow > s.muteUntil ? simNow - s.h + MARGIN : 0;
      const target = Math.min(DELAY_MAX, Math.max(DELAY_BASE, stale, ...s.needs));
      s.delay = target > s.delay ? Math.min(target, s.delay + dt * 0.35) : Math.max(target, s.delay - dt * 0.1);
      return s.delay;
    },
    /** Para lo que acompaña a las posiciones (vueltas y eventos): una sola vez por guardado del motor. */
    waitFeed(simNow, fallback, rnd = Math.random()) {
      if (s.h == null || simNow - s.h > 9000) return fallback;
      let t = s.h + s.lag + 200 + rnd * 400;
      while (t < simNow + 1800) t += TICK_MS;
      return t - simNow;
    },
    /** Cuánto esperar para pedir justo después del próximo guardado del motor (sin que todos pidan en el mismo instante). */
    wait(simNow, fallback, rnd = Math.random()) {
      if (s.h == null || simNow - s.h > 9000) return fallback;
      if (s.miss) return s.miss > 2 ? fallback : 800; // llegó antes que el motor: vuelve enseguida, sin insistir
      return Math.max(700, Math.min(TICK_MS + 500, s.h + TICK_MS + s.lag + rnd * 400 - simNow));
    },
  };
}
