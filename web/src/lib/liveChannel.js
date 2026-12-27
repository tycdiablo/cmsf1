import { supabase } from './supabase';

/**
 * Transmisión por WebSocket (Supabase Realtime): el motor manda cada guardado una sola vez y llega a todos, en vez de que
 * cada pantalla pregunte cada 3 s. Es un canal privado de sólo lectura: nadie puede mandar mensajes desde la página.
 * Si no conecta o se corta, no pasa nada: quien lo usa sigue preguntando como siempre (ver `fresh`).
 * Mensaje: { h, prev, pos, laps, events, weather, done } — `prev` es el `h` del mensaje anterior: si no coincide, faltó uno.
 */
const open = new Map(); // canal → { ch, subs, last }
const sane = (p) => !!p && (p.h != null || p.at != null);

/** Escucha un canal privado. Varios que pidan el mismo comparten la conexión. Devuelve la función para dejar de escuchar. */
const chatSubs = new Set();
/** Avisa cuando hay un mensaje nuevo en el chat de la transmisión (el texto se pide aparte). */
export const onChat = (fn) => { chatSubs.add(fn); return () => chatSubs.delete(fn); };
/** ¿Hay alguna transmisión llegando por WebSocket? */
export const anyFresh = (ms = 9000) => [...open.entries()].some(([t, c]) => t.startsWith('live:') && Date.now() - c.last < ms);

export function onTopic(topic, fn) {
  let c = open.get(topic);
  if (!c) {
    c = { subs: new Set(), last: 0, ch: null };
    open.set(topic, c);
    try {
      c.ch = supabase.channel(topic, { config: { private: true } })
        .on('broadcast', { event: 'tick' }, ({ payload }) => {
          if (!sane(payload)) return;
          c.last = Date.now();
          for (const f of [...c.subs]) { try { f(payload); } catch { /* que uno falle no corta al resto */ } }
        })
        .on('broadcast', { event: 'chat' }, () => { for (const f of [...chatSubs]) f(); });
      c.ch.subscribe();
    } catch { c.ch = null; }
  }
  c.subs.add(fn);
  return () => {
    c.subs.delete(fn);
    if (!c.subs.size && open.get(topic) === c) { open.delete(topic); if (c.ch) supabase.removeChannel(c.ch); }
  };
}
export const onLive = (simId, fn) => onTopic(`live:${simId}`, fn);
/** ¿Está llegando la transmisión por WebSocket? (el motor manda algo cada 3 s) */
export const freshTopic = (topic, ms = 7500) => Date.now() - (open.get(topic)?.last ?? 0) < ms;
export const fresh = (simId, ms) => freshTopic(`live:${simId}`, ms);
