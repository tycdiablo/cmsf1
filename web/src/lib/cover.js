// La previa tapa toda la pantalla: mientras está abierta, la página de atrás no se pinta y su reloj va a 2 por segundo.
export const cover = { on: false };
export function setCover(on) { cover.on = on; document.body.classList.toggle('previa-on', on); }
