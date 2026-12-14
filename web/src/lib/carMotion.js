// Movimiento de los autos en el mapa 3D, sin dependencias (se prueba con Node).
//
// Los datos de la transmisión llegan a saltos (5 por segundo, con correcciones cuando el motor manda un dato nuevo).
// Acá se convierten en un movimiento continuo:
//  1. follow(): avance en "vueltas de tiempo" con un control de velocidad suave (nunca para atrás, nunca salta salvo
//     que el error sea enorme, p. ej. al entrar a la transmisión o al salir de boxes).
//  2. La pista (eje + trazada) se interpola con splines (Catmull-Rom): sin quiebres entre puntos.
//  3. traffic(): carriles para pasar y el que queda atrapado detrás de otro frena de a poco (sin teletransportes).
//  4. El rumbo sale de la tangente del recorrido real (eje + desplazamiento lateral), no de la diferencia entre cuadros.

const wrap = (d, L) => ((((d + L / 2) % L) + L) % L) - L / 2;

/** Seguidor del avance de un auto. target: vueltas (con decimales) que dice el dato; now en ms. */
export function makeFollower() {
  return { s: null, v: 0, rate: 0, tgt: null, tAt: 0, hist: [] };
}

/**
 * Un paso del seguidor. Devuelve el avance suavizado (vueltas).
 *  · Con los datos de los últimos ~3 s se ajusta una recta (mínimos cuadrados): da la velocidad media y dónde
 *    "debería" estar el auto ahora, sin saltar cada vez que llega un dato con un poco de ruido.
 *  · El auto avanza a esa velocidad y corrige el error de a poco (filtro suave, con inercia): un error de 10 m se
 *    corrige sin que se note; uno de más de 1/4 de vuelta (dato nuevo después de boxes, recarga) salta directo.
 */
export function follow(f, target, now, dt, lapMs) {
  const nominal = lapMs > 0 ? 1000 / lapMs : 0.011;
  if (f.s == null || !Number.isFinite(f.s)) { f.s = target; f.tgt = target; f.tAt = now; f.rate = nominal; f.v = nominal; f.hist = [[now, target]]; return f.s; }
  if (target !== f.tgt) {
    // Un salto grande del dato (boxes, corrección fuerte, recarga) invalida la historia
    if (Math.abs(target - f.tgt) > 0.05) f.hist = [];
    f.hist.push([now, target]);
    while (f.hist.length > 3 && now - f.hist[0][0] > 3000) f.hist.shift();
    f.tgt = target; f.tAt = now;
  }
  // Recta por los datos: velocidad (rate) y posición esperada ahora
  let want = f.tgt + f.rate * Math.min(1.5, (now - f.tAt) / 1000);
  if (f.hist.length >= 3) {
    let st = 0, sp = 0; for (const [t, p] of f.hist) { st += t; sp += p; }
    const n = f.hist.length, tm = st / n, pm = sp / n;
    let num = 0, den = 0; for (const [t, p] of f.hist) { num += (t - tm) * (p - pm); den += (t - tm) ** 2; }
    if (den > 0) {
      const r = (num / den) * 1000;
      if (Number.isFinite(r)) f.rate += (Math.max(0, Math.min(nominal * 2.5, r)) - f.rate) * Math.min(1, dt * 3);
      want = pm + f.rate * Math.min((now - tm) / 1000, (now - f.tAt) / 1000 + 1.5);
    }
  }
  const err = want - f.s;
  if (Math.abs(err) > 0.25) { f.s = want; f.v = f.rate; return f.s; }
  // Velocidad buscada: la estimada más una corrección proporcional al error (nunca negativa ni más del doble)
  const vCmd = Math.max(0, Math.min(Math.max(f.rate * 2, nominal * 0.2), f.rate + err * 0.7));
  // Inercia: la velocidad "de tiempo" cambia suave (las frenadas y aceleraciones reales las agrega después la física
  // de la pista, al pasar de tiempo a distancia)
  const aMax = nominal * 0.8 * dt;
  f.v += Math.max(-aMax, Math.min(aMax, (vCmd - f.v) * Math.min(1, dt * 2.5)));
  f.s += Math.max(0, f.v) * dt;
  return f.s;
}

/** Pista para interpolar: arrays planos x, y, z (eje), off (trazada), hw (medio ancho). Cerrada, puntos equidistantes. */
export function makeTrack(x, y, z, off, hw, Lm) {
  return { x, y, z, off, hw, N: x.length, Lm };
}

// Catmull-Rom uniforme de un array cerrado en la posición fraccionaria u (0..N)
function cr(arr, N, u) {
  const i = Math.floor(u), t = u - i;
  const p0 = arr[(i - 1 + N) % N], p1 = arr[((i % N) + N) % N], p2 = arr[(i + 1) % N], p3 = arr[(i + 2) % N];
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/** Punto del eje en la distancia s (m): posición, tangente unitaria (tx, tz), normal (nx, nz) y datos de la trazada. */
export function trackAt(tr, s) {
  const u = ((((s / tr.Lm) % 1) + 1) % 1) * tr.N;
  const x = cr(tr.x, tr.N, u), z = cr(tr.z, tr.N, u), y = cr(tr.y, tr.N, u);
  const e = 0.25; // derivada numérica sobre ±1/4 de punto
  let tx = cr(tr.x, tr.N, u + e) - cr(tr.x, tr.N, u - e), tz = cr(tr.z, tr.N, u + e) - cr(tr.z, tr.N, u - e);
  const n = Math.hypot(tx, tz) || 1; tx /= n; tz /= n;
  return { x, y, z, tx, tz, nx: -tz, nz: tx, off: cr(tr.off, tr.N, u), hw: cr(tr.hw, tr.N, u), i: Math.floor(u) % tr.N };
}

/** Posición en el mundo para (s, lateral) y rumbo (yaw, como Three.js: atan2(dx, dz)) siguiendo el recorrido real. */
export function placeOn(tr, s, lat, latNext = lat, ds = 2) {
  const a = trackAt(tr, s), b = trackAt(tr, s + ds);
  const x = a.x + a.nx * lat, z = a.z + a.nz * lat;
  const x2 = b.x + b.nx * latNext, z2 = b.z + b.nz * latNext;
  return { x, y: a.y, z, yaw: Math.atan2(x2 - x, z2 - z), a };
}

const CAR_LEN = 5.6, CAR_W = 2.0;

/**
 * Tráfico: cada auto tiene un carril (desplazamiento respecto de la trazada) que cambia con aceleración limitada, y un
 * "retraso" (m) que crece si queda atrapado detrás de otro en el mismo carril y se devuelve de a poco cuando puede.
 * cars: [{ id, s (m, distancia ya sobre la pista), lim (medio ancho útil) }]. Devuelve Map id → { s, lane }.
 */
export function traffic(state, cars, L, dt) {
  const list = cars.map((c) => {
    let st = state.get(c.id);
    if (!st) { st = { lane: 0, laneV: 0, want: 0, hold: 0, since: 0 }; state.set(c.id, st); }
    return { ...c, st, sEff: c.s - st.hold };
  });
  list.sort((a, b) => b.sEff - a.sEff);
  for (const a of list) {
    const st = a.st;
    // Autos adelante y cerca (hasta 40 m)
    let blocker = null, bestDs = Infinity, near = false;
    for (const b of list) {
      if (b === a) continue;
      const ds = wrap(b.sEff - a.sEff, L);
      if (ds <= 0 || ds > 40) continue;
      near = true;
      if (Math.abs(b.st.lane - st.want) < CAR_W * 1.2 && ds < bestDs) { bestDs = ds; blocker = b; }
    }
    // Elegir carril: si el de adelante ocupa el mío, voy al costado con más lugar (con histéresis: no cambio cada cuadro)
    st.since += dt;
    if (blocker && st.since > 0.8) {
      const opts = [blocker.st.lane - CAR_W * 1.35, blocker.st.lane + CAR_W * 1.35].filter((x) => Math.abs(x) <= a.lim);
      if (opts.length) { st.want = opts.sort((x, y) => Math.abs(x - st.lane) - Math.abs(y - st.lane))[0]; st.since = 0; }
    } else if (!near && st.since > 1.5) st.want *= Math.max(0, 1 - dt * 0.6); // sin nadie cerca, vuelve a la trazada
    st.want = Math.max(-a.lim, Math.min(a.lim, st.want));
    // Carril con aceleración limitada (masa-resorte amortiguado): cambia de lado como un auto, no de golpe
    const k = 6, c = 2 * Math.sqrt(k);
    st.laneV += (k * (st.want - st.lane) - c * st.laneV) * dt;
    st.laneV = Math.max(-4, Math.min(4, st.laneV));
    st.lane += st.laneV * dt;
    // Si quedó pegado detrás de otro en el mismo carril: se retrasa lo justo (de a poco); si no, recupera
    let need = 0;
    for (const b of list) {
      if (b === a) continue;
      const ds = wrap(b.sEff - a.sEff, L);
      if (ds > 0 && ds < CAR_LEN * 1.15 && Math.abs(b.st.lane - st.lane) < CAR_W * 1.05) need = Math.max(need, CAR_LEN * 1.15 - ds);
    }
    if (need > 0) st.hold += Math.min(need, 25 * dt);
    else st.hold = Math.max(0, st.hold - 8 * dt);
    st.hold = Math.min(st.hold, 60);
    a.sEff = a.s - st.hold;
  }
  return new Map(list.map((a) => [a.id, { s: a.sEff, lane: a.st.lane }]));
}
