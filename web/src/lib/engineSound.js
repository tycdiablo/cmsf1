import { ENGINE_WORKLET } from './engineWorklet';

/**
 * Sonido de motor para el mapa 3D (Web Audio).
 *  · Principal: motor V6 turbo híbrido sintetizado explosión por explosión en un AudioWorklet (engineWorklet.js):
 *    pulsos de escape por cilindro, resonancias del caño, turbo, MGU-K, cortes al cambiar y petardeo. Con Doppler y
 *    filtro por distancia para los autos que pasan.
 *  · Por defecto, un V6 turbo sintetizado: frecuencia de encendido (3 explosiones por vuelta del cigüeñal), armónicos,
 *    distorsión suave, silbido del turbo con el acelerador y "petardeo" al levantar.
 *  · Si existe /sounds/engine/engine.json con grabaciones en loop ({ "samples": [{ "rpm": 6000, "file": "on_6000.ogg" }, …] }),
 *    usa esas grabaciones (cruzando las dos más cercanas a las RPM del momento).
 * Hay hasta 4 voces: el auto seguido (más fuerte, adentro en onboard) y los más cercanos a la cámara.
 */
const MAX_VOICES = 4;

export class EngineAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.voices = [];
    this.samples = null;
    this.volume = 0.6;
  }

  async start() {
    if (this.ctx) { await this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('Tu navegador no tiene sonido para la web (Web Audio).');
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = this.ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(this.ctx.destination);
    // Motor sintetizado en un hilo de audio aparte (no traba la imagen); si el navegador no puede, el sintetizador simple
    let worklet = false;
    try {
      if (this.ctx.audioWorklet) {
        // Archivo del propio sitio (no blob:), para que funcione aunque se aplique la política de seguridad (CSP)
        try { await this.ctx.audioWorklet.addModule('/audio/engine-worklet.js'); } catch {
          const url = URL.createObjectURL(new Blob([ENGINE_WORKLET], { type: 'application/javascript' }));
          await this.ctx.audioWorklet.addModule(url);
          URL.revokeObjectURL(url);
        }
        worklet = true;
      }
    } catch { worklet = false; }
    this.samples = worklet ? null : await this.loadSamples().catch(() => null);
    for (let i = 0; i < MAX_VOICES; i++) this.voices.push(worklet ? this.workletVoice(i) : this.samples ? this.sampleVoice() : this.synthVoice());
  }

  async loadSamples() {
    const r = await fetch('/sounds/engine/engine.json');
    if (!r.ok) return null;
    const m = await r.json();
    if (!Array.isArray(m?.samples) || !m.samples.length) return null;
    const list = (await Promise.all(m.samples.map(async (s) => {
      const rpm = Number(s.rpm);
      if (!Number.isFinite(rpm) || rpm <= 0 || !s.file) return null;
      try {
        const res = await fetch(`/sounds/engine/${s.file}`);
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        return { rpm, buffer: await this.ctx.decodeAudioData(buf) };
      } catch {
        // Si falta o no se puede decodificar un loop, se sigue con los que sí están.
        return null;
      }
    }))).filter(Boolean);
    return list.length ? list.sort((a, b) => a.rpm - b.rpm) : null;
  }

  // ── Voz del AudioWorklet (la principal)
  workletVoice(i) {
    const c = this.ctx;
    const node = new AudioWorkletNode(c, 'cmsf1-engine', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
    node.parameters.get('seed').value = 1 + i * 37;
    const air = c.createBiquadFilter(); air.type = 'lowpass'; air.frequency.value = 16000; air.Q.value = 0.5; // aire: de lejos se pierden los agudos
    const out = c.createGain(); out.gain.value = 0;
    const pan = c.createStereoPanner ? c.createStereoPanner() : null;
    node.connect(air).connect(out);
    if (pan) out.connect(pan).connect(this.master); else out.connect(this.master);
    const P = (k) => node.parameters.get(k);
    return {
      kind: 'worklet', out, pan,
      set: (rpm, thr, gain, inside, t, x = {}) => {
        const now = c.currentTime;
        P('rpm').setTargetAtTime(Math.max(2500, Math.min(15500, rpm * (x.dop ?? 1))), now, 0.015);
        P('thr').setTargetAtTime(thr, now, 0.03);
        P('cut').setValueAtTime(x.cut ? 1 : 0, now);
        P('inside').setValueAtTime(inside ? 1 : 0, now);
        air.frequency.setTargetAtTime(inside ? 16000 : Math.max(1800, 16000 - (x.dist ?? 0) * 40), now, 0.05);
        out.gain.setTargetAtTime(gain * 0.9, now, 0.04);
      },
    };
  }

  // ── Voz sintetizada (navegadores sin AudioWorklet)
  synthVoice() {
    const c = this.ctx;
    const out = c.createGain(); out.gain.value = 0;
    const pan = c.createStereoPanner ? c.createStereoPanner() : null;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3000; lp.Q.value = 0.8;
    const shaper = c.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) { const x = (i / 512) - 1; curve[i] = Math.tanh(2.4 * x); }
    shaper.curve = curve;
    const mix = c.createGain(); mix.gain.value = 0.5;
    const mk = (type, gain) => { const o = c.createOscillator(); o.type = type; const g = c.createGain(); g.gain.value = gain; o.connect(g).connect(mix); o.start(); return o; };
    const fire = mk('sawtooth', 0.55);     // frecuencia de encendido
    const half = mk('square', 0.22);       // media orden (cigüeñal)
    const dbl = mk('sawtooth', 0.18);      // armónico alto (el "grito")
    const sub = mk('triangle', 0.25);
    // Turbo: ruido filtrado agudo
    const noiseBuf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const noise = c.createBufferSource(); noise.buffer = noiseBuf; noise.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 5000; bp.Q.value = 9;
    const turbo = c.createGain(); turbo.gain.value = 0;
    noise.connect(bp).connect(turbo); noise.start();
    // Petardeo al levantar: ruido grave con pulsos
    const popF = c.createBiquadFilter(); popF.type = 'lowpass'; popF.frequency.value = 700;
    const pop = c.createGain(); pop.gain.value = 0;
    noise.connect(popF).connect(pop);
    mix.connect(shaper).connect(lp);
    lp.connect(out); turbo.connect(out); pop.connect(out);
    if (pan) out.connect(pan).connect(this.master); else out.connect(this.master);
    return {
      kind: 'synth', out, pan, lp, turbo, pop,
      set: (rpm, thr, gain, inside, t) => {
        const f = (rpm / 60) * 3; // V6 4 tiempos: 3 explosiones por vuelta
        const jitter = 1 + Math.sin(t * 37) * 0.004;
        fire.frequency.setTargetAtTime(f * jitter, c.currentTime, 0.02);
        half.frequency.setTargetAtTime(f / 2, c.currentTime, 0.02);
        dbl.frequency.setTargetAtTime(f * 2, c.currentTime, 0.02);
        sub.frequency.setTargetAtTime(f / 3, c.currentTime, 0.02);
        lp.frequency.setTargetAtTime((inside ? 1800 : 2600) + thr * (inside ? 3200 : 5000), c.currentTime, 0.05);
        turbo.gain.setTargetAtTime(thr * (rpm / 12500) * 0.05 * gain, c.currentTime, 0.08);
        pop.gain.setTargetAtTime(thr < 0.15 && rpm > 9000 && Math.random() < 0.25 ? 0.35 * gain : 0, c.currentTime, 0.01);
        out.gain.setTargetAtTime(gain * (0.35 + 0.65 * Math.max(0.15, thr)), c.currentTime, 0.05);
      },
    };
  }

  // ── Voz con grabaciones (si las hay)
  sampleVoice() {
    const c = this.ctx;
    const out = c.createGain(); out.gain.value = 0;
    const pan = c.createStereoPanner ? c.createStereoPanner() : null;
    // La grabación es de campo: el onboard suena más cerrado y menos ultrasónico.
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 12000; lp.Q.value = 0.7;
    const srcs = this.samples.map((s) => {
      const src = c.createBufferSource(); src.buffer = s.buffer; src.loop = true;
      const g = c.createGain(); g.gain.value = 0;
      src.connect(g).connect(lp); src.start(0, Math.random() * s.buffer.duration);
      return { rpm: s.rpm, src, g };
    });
    lp.connect(out);
    if (pan) out.connect(pan).connect(this.master); else out.connect(this.master);
    return {
      kind: 'sample', out, pan,
      set: (rpm, thr, gain, inside) => {
        let i = srcs.findIndex((s) => s.rpm >= rpm);
        if (i < 0) i = srcs.length - 1;
        const a = srcs[Math.max(0, i - 1)], b = srcs[i];
        const f = b.rpm === a.rpm ? 1 : Math.max(0, Math.min(1, (rpm - a.rpm) / (b.rpm - a.rpm)));
        for (const s of srcs) {
          const w = s === b ? f : s === a ? 1 - f : 0;
          s.g.gain.setTargetAtTime(w, c.currentTime, 0.04);
          s.src.playbackRate.setTargetAtTime(Math.max(0.55, Math.min(1.9, rpm / s.rpm)), c.currentTime, 0.03);
        }
        lp.frequency.setTargetAtTime((inside ? 8500 : 13000) + thr * (inside ? 2500 : 3000), c.currentTime, 0.06);
        out.gain.setTargetAtTime(gain * (0.4 + 0.6 * Math.max(0.15, thr)), c.currentTime, 0.05);
      },
    };
  }

  /** list: [{ rpm, thr (0–1), gain (0–1), pan (−1…1), inside, cut, dop (Doppler), dist (m) }] — hasta 4 autos. */
  update(list, t) {
    if (!this.ctx || this.ctx.state !== 'running') return;
    this.voices.forEach((v, i) => {
      const x = list[i];
      if (!x) { v.out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1); return; }
      v.set(x.rpm, x.thr, x.gain, x.inside, t, x);
      if (v.pan) v.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, x.pan ?? 0)), this.ctx.currentTime, 0.05);
    });
  }

  setVolume(x) {
    this.volume = x;
    if (this.master) this.master.gain.setTargetAtTime(x, this.ctx.currentTime, 0.05);
  }

  async stop() { if (this.ctx) await this.ctx.suspend(); }

  close() { this.ctx?.close(); this.ctx = null; this.voices = []; }
}
