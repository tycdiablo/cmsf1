import { supabase } from './supabase';

/**
 * Transmisión por WebSocket (Supabase Realtime): el motor manda cada guardado una sola vez y llega a todos, en vez de que
 * cada pantalla pregunte cada 3 s. Es un canal privado de sólo lectura: nadie puede mandar mensajes desde la página.
 * Si no conecta o se corta, no pasa nada: quien lo usa sigue preguntando como siempre (ver `fresh`).
 * Mensaje: { h, prev, pos, laps, events, weather, done } — `prev` es el `h` del mensaje anterior: si no coincide, faltó uno.
 */
const open = new Map(); // simId → { ch, subs, last }

export function onLive(simId, fn) {
  let c = open.get(simId);
  if (!c) {
    c = { subs: new Set(), last: 0, ch: null };
    open.set(simId, c);
    try {
      c.ch = supabase.channel(`live:${simId}`, { config: { private: true } })
        .on('broadcast', { event: 'tick' }, ({ payload }) => {
          if (!payload || payload.h == null) return;
          c.last = Date.now();
          for (const f of [...c.subs]) { try { f(payload); } catch { /* que uno falle no corta al resto */ } }
        });
      c.ch.subscribe();
    } catch { c.ch = null; }
  }
  c.subs.add(fn);
  return () => {
    c.subs.delete(fn);
    if (!c.subs.size && open.get(simId) === c) { open.delete(simId); if (c.ch) supabase.removeChannel(c.ch); }
  };
}
/** ¿Está llegando la transmisión por WebSocket? (el motor manda algo cada 3 s) */
export const fresh = (simId, ms = 7500) => Date.now() - (open.get(simId)?.last ?? 0) < ms;
