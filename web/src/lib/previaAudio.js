// Audio de la previa con Web Audio: en celulares (sobre todo iPhone) el volumen de <audio> no se puede cambiar y la
// música tapaba al relator. Con un AudioContext cada sonido pasa por su propio control de volumen.
let ctx = null;

export function previaCtx() {
  if (!ctx) {
    const C = window.AudioContext || window.webkitAudioContext;
    if (C) ctx = new C();
  }
  return ctx;
}

/** Llamar dentro de un toque o clic: los navegadores sólo dejan arrancar el audio así. */
export function unlockPreviaAudio() {
  const c = previaCtx();
  if (!c) return;
  if (c.state !== 'running') c.resume().catch(() => {});
  try { // iPhone: un sonido mudo en el mismo toque deja el audio habilitado
    const s = c.createBufferSource();
    s.buffer = c.createBuffer(1, 1, 22050);
    s.connect(c.destination);
    s.start(0);
  } catch { /* nada */ }
}
