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
  if (Math.abs(err) > 0.12) { f.s = want; f.v = f.rate; return f.s; }
  // Velocidad buscada: la estimada más una corrección proporcional al error (nunca negativa ni más del doble)
  // La corrección es suave y acotada (±20 % de la velocidad): un error grande se recupera en varios segundos en vez de
  // "pasar a tres autos de golpe"
  const corr = Math.max(-0.2 * f.rate, Math.min(0.2 * f.rate, err * 0.3));
  const vCmd = Math.max(0, f.rate + corr);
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
 * Tráfico, con el lugar lateral ABSOLUTO de cada auto en la pista (trazada + carril, siempre dentro del asfalto).
 *  · El que viene más rápido y llega a menos de ~35 m del de adelante se abre hacia el lado con lugar (como para
 *    tirarle el auto en la frenada), con histéresis para no zigzaguear.
 *  · El de adelante, si lo están por pasar, tapa un poco ese lado (defensa).
 *  · Si igual quedan pegados en el mismo lugar, el de atrás se retrasa de a poco (nunca se atraviesan ni saltan).
 * cars: [{ id, s (m), off (trazada, m), lim (medio ancho útil), rate (vueltas/s del seguidor) }]. Devuelve Map id → { s, lane }.
 */
export function traffic(state, cars, L, dt) {
  const list = cars.map((c) => {
    let st = state.get(c.id);
    if (!st) { st = { lane: 0, laneV: 0, want: 0, hold: 0, since: 9, side: 0 }; state.set(c.id, st); }
    return { ...c, st, sEff: c.s - st.hold };
  });
  const absOf = (c, lane = c.st.lane) => Math.max(-c.lim, Math.min(c.lim, (c.off ?? 0) + lane));
  // Dónde está dibujado de verdad (el costado sigue al carril con un resorte): para no atravesarse se mira esto
  const absNow = (c) => (Number.isFinite(c.latNow) ? c.latNow : absOf(c));
  list.sort((a, b) => b.sEff - a.sEff);
  for (const a of list) {
    const st = a.st;
    st.since += dt;
    // El de adelante más cercano (hasta 40 m) y si estoy por atacarlo
    let ahead = null, dsA = Infinity, behind = null, dsB = Infinity;
    for (const b of list) {
      if (b === a) continue;
      const ds = wrap(b.sEff - a.sEff, L);
      if (ds > 0 && ds < 40 && ds < dsA) { dsA = ds; ahead = b; }
      if (ds < 0 && -ds < 20 && -ds < dsB) { dsB = -ds; behind = b; }
    }
    const myAbs = absOf(a, st.want);
    if (ahead) {
      const theirAbs = absOf(ahead);
      const closing = (a.rate ?? 0) > (ahead.rate ?? 0) * 1.0015;
      const sameLine = Math.abs(theirAbs - myAbs) < CAR_W * 1.3;
      if (sameLine && (dsA < 12 || (closing && dsA < 30)) && (st.since > 2.2 || st.hold > 1.5)) { // decide y se queda; si está trabado, sale ya
        // Lado con más lugar respecto del de adelante
        const opts = [theirAbs - CAR_W * 1.45, theirAbs + CAR_W * 1.45].filter((x) => Math.abs(x) <= a.lim + 1e-6);
        if (opts.length) {
          const pick = opts.length === 1 ? opts[0] : (st.side ? opts.find((x) => Math.sign(x - theirAbs) === st.side) ?? opts[0] : opts.sort((x, y) => Math.abs(x - (a.off ?? 0)) - Math.abs(y - (a.off ?? 0)))[0]);
          st.side = Math.sign(pick - theirAbs) || 1;
          st.want = pick - (a.off ?? 0); st.since = 0;
        }
      }
    } else if (st.since > 1.6) {
      st.want *= Math.max(0, 1 - dt * 0.7); st.side = 0; // sin nadie adelante, vuelve a la trazada
    }
    // Defensa: si el de atrás se me tira por un lado, tapo un poco ese lado
    // (si el de atrás ya me pasó en la carrera —está adelante en la posición real— no le cierro la puerta: lo dejo ir)
    if (behind && behind.st.side && dsB < 12 && st.since > 1.2 && wrap(behind.s - a.s, L) < 0) {
      const cover = absOf(behind, behind.st.want);
      const toward = Math.max(-1.2, Math.min(1.2, (cover - absOf(a)) * 0.35));
      st.want = Math.max(-a.lim - (a.off ?? 0), Math.min(a.lim - (a.off ?? 0), st.want + toward * dt * 2));
    }
    // Carril con aceleración limitada (masa-resorte amortiguado): cambia de lado como un auto, no de golpe
    const k = st.hold > 1 ? 7 : 3, c = 2 * Math.sqrt(k);
    st.laneV += (k * (st.want - st.lane) - c * st.laneV) * dt;
    const lvMax = st.hold > 1 ? 4 : 2.2; // trabado detrás de otro: se abre rápido para pasar
    st.laneV = Math.max(-lvMax, Math.min(lvMax, st.laneV));
    st.lane += st.laneV * dt;
    // No atravesarse: si quedo pegado al de adelante en el mismo lugar, me retraso de a poco; si no, recupero
    let need = 0, room = Infinity;
    const meAbs = absOf(a), meNow = absNow(a), gap = CAR_LEN * 1.15;
    for (const b of list) {
      if (b === a) continue;
      const ds = wrap(b.sEff - a.sEff, L);
      if (ds <= 0 || ds > gap + 30) continue;
      // Pegado atrás en el mismo lugar (por el carril que quiere o por donde está dibujado ahora): me retraso
      const sideBy = Math.min(Math.abs(absOf(b) - meAbs), Math.abs(absNow(b) - meNow));
      if (sideBy < CAR_W * 1.2) { if (ds < gap) need = Math.max(need, gap - ds); else room = Math.min(room, ds - gap); }
    }
    // El retraso va con velocidad y aceleración suaves, y al soltarlo no pasa del lugar libre. Antes alternaba "me retraso"
    // y "recupero" cuadro por medio: el auto de atrás temblaba.
    const vWant = need > 0 ? Math.min(22, need * 10) : -Math.min(6, Math.min(st.hold, room) * 2);
    st.holdV = (st.holdV ?? 0) + Math.max(-90 * dt, Math.min(90 * dt, vWant - (st.holdV ?? 0)));
    st.hold += st.holdV * dt;
    if (st.hold <= 0) { st.hold = 0; st.holdV = Math.max(0, st.holdV); }
    if (st.hold > 45) { st.hold = 45; st.holdV = 0; } // tope de retraso detrás de otro
    a.sEff = a.s - st.hold;
  }
  return new Map(list.map((a) => [a.id, { s: a.sEff, lane: a.st.lane }]));
}
