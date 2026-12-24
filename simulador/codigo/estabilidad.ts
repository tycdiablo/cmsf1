/**
 * CM'S F1: control de estabilidad para las ayudas al máximo (preset "assisted"). NO es parte de LibreCorsa.
 *
 * El LC26 trompeaba al frenar a fondo y girar aunque el ABS y el TC estuvieran al máximo: el ABS mira cada rueda por su
 * lado y no lo que gira el auto. Esto actúa sólo sobre los mandos del jugador (freno por rueda, acelerador y, sin
 * volante, la dirección); la física del auto es la misma. No lo usan ni la IA ni los otros niveles de ayuda.
 */
export interface EstabilidadAuto {
  vxMs: number;
  vyMs: number;
  /** + = gira a la derecha */
  yawRad: number;
  /** Ángulo de deriva de cada rueda (rad) y el de máximo agarre: DI, DD, TI, TD */
  deriva: readonly [number, number, number, number];
  pico: readonly [number, number, number, number];
}

export interface EstabilidadMandos {
  steer: number;
  ignitionCut: number;
  brake: number;
  brakeWheelScale: readonly [number, number, number, number];
}

const c01 = (v: number) => Math.max(0, Math.min(1, v));
/** Debajo de esto (m/s) no actúa: maniobras y salida de boxes */
const V_MIN = 6;

export class ControlEstabilidad {
  private nivel = 0;
  private antes = 0;
  private readonly escala: [number, number, number, number] = [1, 1, 1, 1];

  reset(): void {
    this.nivel = 0;
    this.antes = 0;
  }

  /** Corrige `m` y lo devuelve. `volante`: el aro va directo a la cremallera, así que la dirección no se toca */
  aplicar<T extends EstabilidadMandos>(m: T, a: EstabilidadAuto, volante: boolean, h: number): T {
    if (a.vxMs < V_MIN) {
      this.reset();
      return m;
    }
    const usoDel = Math.max(Math.abs(a.deriva[0]) / a.pico[0], Math.abs(a.deriva[1]) / a.pico[1]);
    const usoTra = Math.max(Math.abs(a.deriva[2]) / a.pico[2], Math.abs(a.deriva[3]) / a.pico[3]);
    // Cuánto se está yendo la cola: la deriva trasera y lo rápido que crece
    const crece = Math.max(0, (usoTra - this.antes) / h);
    this.antes = usoTra;
    const quiere = c01((usoTra + Math.min(0.35, crece * 0.06) - 0.55) / 0.5);
    this.nivel += (quiere - this.nivel) * Math.min(1, (quiere > this.nivel ? 45 : 5) * h);
    const n = this.nivel;

    // Lo que la goma gasta doblando no lo tiene para frenar (círculo de adherencia), con las traseras más protegidas
    const libre = (uso: number, piso: number) => Math.max(piso, Math.sqrt(Math.max(0, 1 - Math.min(1, uso) ** 2)));
    const frenoDel = m.brake * libre(usoDel * 0.8, 0.45);
    const frenoTra = m.brake * libre(usoTra * 1.1, 0.1) * (1 - n);
    const [i0, i1, i2, i3] = m.brakeWheelScale;
    let di = frenoDel * i0;
    let dd = frenoDel * i1;
    // Con la cola yéndose, frena la rueda delantera de afuera y suelta la de adentro: endereza el auto
    const izquierdaAfuera = a.yawRad > 0;
    const ayuda = 0.35 * n * c01((a.vxMs - V_MIN) / 10);
    if (izquierdaAfuera) {
      di = Math.max(di, ayuda * i0);
      dd *= 1 - 0.8 * n;
    } else {
      dd = Math.max(dd, ayuda * i1);
      di *= 1 - 0.8 * n;
    }
    const ti = frenoTra * i2;
    const td = frenoTra * i3;
    const tope = Math.max(di, dd, ti, td);
    const e = this.escala;
    if (tope > 1e-4) {
      e[0] = di / tope;
      e[1] = dd / tope;
      e[2] = ti / tope;
      e[3] = td / tope;
    } else e.fill(1);
    m.brake = tope;
    m.brakeWheelScale = e;
    m.ignitionCut *= 1 - 0.85 * n;
    // Afloja el giro hacia adentro; el contravolante del jugador queda entero
    if (!volante && m.steer * a.yawRad > 0) m.steer *= 1 - 0.7 * n;
    return m;
  }
}
