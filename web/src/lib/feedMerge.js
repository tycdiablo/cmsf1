/** Junta lo que llega de la transmisión (por consulta o por WebSocket) sin repetir ni perder nada. Sin dependencias. */
export function mergeFeed(st, data) {
  for (const r of data.laps ?? []) {
    st.laps.set(`${r.lap}:${r.driver_id}`, r); if (r.lap > st.maxLap) st.maxLap = r.lap;
    if (r.lap > (st.lastLap.get(r.driver_id) ?? 0)) st.lastLap.set(r.driver_id, r.lap);
    if (r.status === 'dnf' || r.status === 'fin') st.out.add(r.driver_id);
  }
  const from = st.seq;
  for (const e of data.events ?? []) if (e.seq > from) { st.events.push(e); st.seq = Math.max(st.seq, e.seq); }
  for (const w of data.weather ?? []) st.weather.set(w.lap, w);
}

/**
 * Mensaje del motor: 'ok' si no faltó nada, 'gap' si faltó algo (hay que preguntar), 'skip' si es viejo. Cada mensaje repite las vueltas
 * y eventos de los últimos ~30 s (`from`): el que estuvo cortado menos que eso se pone al día solo, sin tocar la base.
 */
export function takePush(st, m) {
  if (st.h != null && m.h <= st.h) return 'skip';
  const next = st.loaded && st.h != null && (m.prev === st.h || (m.from != null && m.from <= st.h));
  st.h = m.h;
  if (!next) return 'gap';
  if (m.laps?.length || m.events?.length || m.weather?.length) { mergeFeed(st, m); return 'ok'; }
  return 'same';
}
