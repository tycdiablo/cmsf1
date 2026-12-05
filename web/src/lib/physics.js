// Colisión entre autos para la cámara delantera: dos autos no ocupan el mismo lugar.
// Cada auto tiene su posición a lo largo de la pista (s, en metros) y lateral (lat, en metros; + es la derecha).
// Se esquivan de costado y, si no hay lugar, el de atrás no puede pasar al de adelante.

export const CAR_LEN = 5.6;
export const CAR_W = 2.0;
export const HALF_ROAD = 6.5;
const DODGE_RANGE = CAR_LEN * 4;
const LAT_SPEED = 5; // m/s de movimiento lateral

const wrap = (d, L) => ((d % L) + L) % L;

/**
 * state: Map(id → { s, lat, tLat }) que persiste entre cuadros.
 * wanted: [{ id, s }] posiciones a lo largo de la pista según la carrera.
 * Devuelve la lista [{ id, s, lat }] ya sin superposiciones.
 */
export function resolveCars(state, wanted, L, dt) {
  const cars = wanted.map((w) => {
    let st = state.get(w.id);
    if (!st) { st = { s: w.s, lat: 0, tLat: 0 }; state.set(w.id, st); }
    st.s = w.s;
    return { id: w.id, st };
  });
  // Los de adelante primero (el orden se calcula respecto de cada par, así que no importa el cruce de meta)
  cars.sort((a, b) => b.st.s - a.st.s);
  for (let pass = 0; pass < 2; pass++) {
    for (const a of cars) {
      // ¿Quiénes van adelante y cerca?
      const ahead = cars.filter((b) => b !== a).map((b) => ({ b, ds: wrap(b.st.s - a.st.s, L) })).filter((x) => x.ds > 0 && x.ds < DODGE_RANGE);
      // Esquivar: si el que va adelante ocupa mi carril, busco otro
      let want = a.st.tLat;
      for (const { b } of ahead) {
        if (Math.abs(b.st.lat - want) < CAR_W * 1.15) {
          const left = b.st.lat - CAR_W * 1.3, right = b.st.lat + CAR_W * 1.3;
          const opts = [left, right].filter((x) => Math.abs(x) <= HALF_ROAD - CAR_W / 2);
          if (opts.length) want = opts.sort((x, y) => Math.abs(x - a.st.lat) - Math.abs(y - a.st.lat))[0];
        }
      }
      a.st.tLat = want;
      const step = LAT_SPEED * dt;
      a.st.lat += Math.max(-step, Math.min(step, want - a.st.lat));
      // Volver al centro de a poco si no hay nadie cerca
      if (!ahead.length) a.st.tLat *= 0.97;
      // Si sigue pegado al de adelante y no se puede pasar, queda detrás
      for (const { b, ds } of ahead) {
        if (ds < CAR_LEN * 1.1 && Math.abs(b.st.lat - a.st.lat) < CAR_W * 1.05) {
          a.st.s = wrap(b.st.s - CAR_LEN * 1.1, L);
        }
      }
    }
  }
  return cars.map((c) => ({ id: c.id, s: c.st.s, lat: c.st.lat }));
}
