/**
 * CM'S F1: control de estabilidad para las ayudas al máximo (preset "assisted"). NO es parte de LibreCorsa.
 *
 * El LC26 trompeaba al frenar a fondo y girar aunque el ABS y el TC estuvieran al máximo: el ABS mira cada rueda por su
 * lado y no lo que gira el auto. Esto actúa sólo sobre el freno de cada rueda y el acelerador del jugador; la física del auto es
 * la misma y la DIRECCIÓN NO SE TOCA (la primera versión la aflojaba en curvas normales y el volante iba y venía). No lo
 * usan ni la IA ni los otros niveles de ayuda.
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

  /** Corrige `m` y lo devuelve */
  aplicar<T extends EstabilidadMandos>(m: T, a: EstabilidadAuto, h: number): T {
    if (a.vxMs < V_MIN) {
      this.reset();
      return m;
    }
    const usoDel = Math.max(Math.abs(a.deriva[0]) / a.pico[0], Math.abs(a.deriva[1]) / a.pico[1]);
    const usoTra = Math.max(Math.abs(a.deriva[2]) / a.pico[2], Math.abs(a.deriva[3]) / a.pico[3]);
    // Cuánto se está yendo la cola: la goma de atrás pasada de su mejor agarre y más que la de adelante. En una curva
    // normal, aun al límite, da 0
    const crece = Math.max(0, (usoTra - this.antes) / h);
    this.antes = usoTra;
    const usoFuturo = usoTra + Math.min(0.25, crece * 0.04);
    const quiere = Math.min(c01((usoFuturo - 0.8) / 0.35), c01((usoFuturo - usoDel + 0.05) / 0.25));
    this.nivel += (quiere - this.nivel) * Math.min(1, (quiere > this.nivel ? 45 : 5) * h);
    const n = this.nivel;

    // Lo que la goma gasta doblando no lo tiene para frenar (círculo de adherencia): se aplica sólo a las traseras. Las de
    // adelante siguen frenando (las cuida el ABS); aflojarlas les da más giro y hace trompear
    const libre = (uso: number, piso: number) => Math.max(piso, Math.sqrt(Math.max(0, 1 - Math.min(1, uso) ** 2)));
    const frenoTra = m.brake * libre(usoTra * 1.25, 0.05) * (1 - n);
    const [i0, i1, i2, i3] = m.brakeWheelScale;
    let di = m.brake * i0;
    let dd = m.brake * i1;
    // Con la cola yéndose, frena la rueda delantera de afuera y suelta la de adentro: endereza el auto
    const izquierdaAfuera = a.yawRad > 0;
    const ayuda = n * c01((a.vxMs - V_MIN) / 10);
    if (izquierdaAfuera) {
      di = Math.max(di, ayuda * i0);
      dd *= 1 - n;
    } else {
      dd = Math.max(dd, ayuda * i1);
      di *= 1 - n;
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
    return m;
  }
}
