// Procesador de audio (AudioWorklet) del motor V6 turbo híbrido. Se carga como texto (Blob) desde engineSound.js.
// Por cada explosión (3 por vuelta del cigüeñal) genera un pulso de escape; los pulsos pasan por las resonancias del
// caño de escape y una saturación suave. Encima: silbido del turbo, zumbido del MGU-K y petardeo al levantar.
// Parámetros (a-rate no hace falta: se suavizan acá adentro): rpm, thr (0..1), cut (corte de encendido al cambiar).
export const ENGINE_WORKLET = `
class Biquad {
  constructor() { this.b0 = 1; this.b1 = 0; this.b2 = 0; this.a1 = 0; this.a2 = 0; this.x1 = 0; this.x2 = 0; this.y1 = 0; this.y2 = 0; }
  bp(f, q, sr) { const w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, a = Math.sin(w) / (2 * q), c = Math.cos(w), n = 1 + a;
    this.b0 = a / n; this.b1 = 0; this.b2 = -a / n; this.a1 = -2 * c / n; this.a2 = (1 - a) / n; }
  lp(f, q, sr) { const w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, a = Math.sin(w) / (2 * q), c = Math.cos(w), n = 1 + a;
    this.b0 = (1 - c) / 2 / n; this.b1 = (1 - c) / n; this.b2 = (1 - c) / 2 / n; this.a1 = -2 * c / n; this.a2 = (1 - a) / n; }
  hp(f, q, sr) { const w = 2 * Math.PI * Math.min(f, sr * 0.45) / sr, a = Math.sin(w) / (2 * q), c = Math.cos(w), n = 1 + a;
    this.b0 = (1 + c) / 2 / n; this.b1 = -(1 + c) / n; this.b2 = (1 + c) / 2 / n; this.a1 = -2 * c / n; this.a2 = (1 - a) / n; }
  run(x) { const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y; return y; }
}
class EngineProc extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 9000, minValue: 2000, maxValue: 16000 },
      { name: 'thr', defaultValue: 0.5, minValue: 0, maxValue: 1 },
      { name: 'cut', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'inside', defaultValue: 0, minValue: 0, maxValue: 1 },
      { name: 'seed', defaultValue: 1, minValue: 0, maxValue: 1000 },
    ];
  }
  constructor() {
    super();
    this.ph = 0; this.rpm = 9000; this.thr = 0.5; this.env = 0; this.cyl = 0;
    this.s = 12345; this.pop = 0; this.turboPh = 0; this.whinePh = 0; this.turbo = 0;
    // Resonancias del escape (formantes) y filtros de salida
    this.f1 = new Biquad(); this.f2 = new Biquad(); this.f3 = new Biquad(); this.lpOut = new Biquad(); this.hpOut = new Biquad();
    this.popLp = new Biquad(); this.popLp.lp(900, 0.7, sampleRate);
    this.hpOut.hp(45, 0.7, sampleRate);
    this.cylGain = [1, 0.93, 1.05, 0.97, 1.02, 0.9];
    this.k = 0;
  }
  rnd() { this.s = (this.s * 16807) % 2147483647; return this.s / 2147483647; }
  process(inputs, outputs, params) {
    const out = outputs[0][0]; if (!out) return true;
    const sr = sampleRate, n = out.length;
    const rpmT = params.rpm[0], thrT = params.thr[0], cut = params.cut[0], inside = params.inside[0];
    if (this.k === 0) { this.s = 1 + Math.floor(params.seed[0] * 977); }
    // Filtros que dependen del acelerador: con el pie abajo el escape es más brillante
    if (this.k++ % 8 === 0) {
      this.f1.bp(180 + this.rpm * 0.012, 1.4, sr);
      this.f2.bp(900 + this.thr * 500, 2.2, sr);
      this.f3.bp(2400 + this.thr * 900, 3.0, sr);
      this.lpOut.lp(inside > 0.5 ? 3200 + this.thr * 2600 : 6500 + this.thr * 5000, 0.7, sr);
    }
    for (let i = 0; i < n; i++) {
      // Suavizado de las RPM y del acelerador (como la inercia del motor)
      this.rpm += (rpmT - this.rpm) * 0.0009;
      this.thr += (thrT - this.thr) * 0.0006;
      const fire = (this.rpm / 60) * 3; // explosiones por segundo (V6: 3 por vuelta)
      this.ph += fire / sr;
      if (this.ph >= 1) {
        this.ph -= 1; this.cyl = (this.cyl + 1) % 6;
        // Explosión: fuerza según acelerador, un poco distinta en cada cilindro y con algo de azar
        const on = cut > 0.5 ? 0.12 : 1;
        this.env = (0.25 + 0.75 * this.thr) * on * this.cylGain[this.cyl] * (0.92 + 0.16 * this.rnd());
        // Levantando a muchas vueltas: petardeo de vez en cuando
        if (this.thr < 0.15 && this.rpm > 8500 && this.rnd() < 0.035) this.pop = 0.9 + this.rnd() * 0.6;
      }
      // Pulso de escape: ataque instantáneo y caída rápida (relativa al tiempo entre explosiones)
      const tau = 0.28 / fire;
      this.env *= Math.exp(-1 / (tau * sr));
      const exc = this.env * (0.6 + 0.4 * (this.rnd() * 2 - 1)) + this.env * 0.8;
      let y = this.f1.run(exc) * 1.6 + this.f2.run(exc) * 1.1 + this.f3.run(exc) * 0.55 + exc * 0.25;
      // Saturación suave (el "grito")
      y = Math.tanh(y * (1.6 + this.thr * 1.4)) * 0.8;
      // Turbo: silbido que sube con las vueltas y el acelerador
      this.turbo += ((this.thr * this.rpm / 12000) - this.turbo) * 0.00015;
      this.turboPh += (2600 + this.turbo * 4200) / sr; if (this.turboPh > 1) this.turboPh -= 1;
      y += Math.sin(2 * Math.PI * this.turboPh) * 0.018 * this.turbo;
      // MGU-K / caja: zumbido eléctrico agudo proporcional a las vueltas
      this.whinePh += (this.rpm / 60) * 1.9 / sr; if (this.whinePh > 1) this.whinePh -= 1;
      y += Math.sin(2 * Math.PI * this.whinePh) * 0.012 * (0.4 + this.thr);
      // Petardeo
      if (this.pop > 0.001) { y += this.popLp.run((this.rnd() * 2 - 1) * this.pop) * 1.8; this.pop *= 0.9965; }
      out[i] = this.hpOut.run(this.lpOut.run(y));
    }
    return true;
  }
}
registerProcessor('cmsf1-engine', EngineProc);
`;
