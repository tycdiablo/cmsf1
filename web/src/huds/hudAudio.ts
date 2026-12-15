/**
 * Shared audio hook system for all standalone F1 Broadcast HUDs.
 *
 * Every HUD (`F1TeamRadioHud`, `F1LeaderboardHud`, `F1FastestLapHud`,
 * `HaloTelemetryHud`, `F1CircularDialHud`) exposes a `soundHooks` slot
 * (`start`, `end`, `alert`) so external apps can easily drop in their own
 * `.mp3` / `.wav` / `.ogg` URLs or custom callback functions — while also
 * shipping crisp built-in Web Audio synthesis for classic F1 Team Radio
 * start/end beeps and Fastest Lap broadcast chimes.
 */

export type HudSoundSlot = string | (() => void) | null | undefined;

export interface HudSoundHooks {
  /** Triggered when the HUD opens / starts (e.g., radio chirp or popup enter). */
  start?: HudSoundSlot;
  /** Triggered when the HUD closes / finishes (e.g., radio static click or popup exit). */
  end?: HudSoundSlot;
  /** Optional secondary cue (e.g., DRS open, >300 km/h, or row flash). */
  alert?: HudSoundSlot;
}

export type BuiltinHudSynthPreset =
  | 'radio_start'
  | 'radio_end'
  | 'fastest_lap'
  | 'drs_open'
  | 'hud_open'
  | 'hud_close'
  | 'start_light';

export class HudAudioController {
  private muted = false;
  private volume = 0.42;
  private ctx: AudioContext | null = null;
  private audioCache = new Map<string, HTMLAudioElement>();

  setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
  }

  isMuted(): boolean {
    return this.muted;
  }

  setVolume(volume: number): void {
    if (!Number.isFinite(volume)) return;
    this.volume = Math.max(0, Math.min(1, volume));
  }

  getVolume(): number {
    return this.volume;
  }

  /**
   * Plays a configured HUD sound slot:
   * - If `slot` is a function, invokes it (unless muted).
   * - If `slot` is a non-empty URL string, plays it via `HTMLAudioElement`.
   * - If `slot` is `null`, explicitly silences this slot (even if a built-in fallback exists).
   * - If `slot` is `undefined`, falls back to `fallbackPreset` when provided.
   */
  playSlot(slot: HudSoundSlot, fallbackPreset?: BuiltinHudSynthPreset): boolean {
    if (this.muted) return false;
    if (slot === null) return false;

    if (typeof slot === 'function') {
      try {
        slot();
        return true;
      } catch {
        return false;
      }
    }

    if (typeof slot === 'string') {
      const trimmed = slot.trim();
      if (!trimmed) return false;
      return this.playUrl(trimmed);
    }

    if (fallbackPreset) {
      return this.playBuiltin(fallbackPreset);
    }
    return false;
  }

  private playUrl(url: string): boolean {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return false;
    try {
      let base = this.audioCache.get(url);
      if (!base) {
        base = new Audio(url);
        base.preload = 'auto';
        this.audioCache.set(url, base);
      }
      const instance = base.cloneNode(true) as HTMLAudioElement;
      instance.volume = this.volume;
      const playPromise = instance.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // Ignore browser autoplay restrictions when user hasn't interacted yet.
        });
      }
      return true;
    } catch {
      return false;
    }
  }

  private getAudioContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playBuiltin(preset: BuiltinHudSynthPreset): boolean {
    if (this.muted) return false;
    const ctx = this.getAudioContext();
    if (!ctx) return false;

    try {
      const now = ctx.currentTime;
      const gainScale = this.volume;

      if (preset === 'radio_start') {
        // Authentic F1 Team Radio double-tone telemetry chirp (two crisp high pips)
        this.scheduleTone(ctx, 1320, 1560, now, 0.055, 0.24 * gainScale, 'triangle');
        this.scheduleTone(ctx, 1760, 1760, now + 0.068, 0.065, 0.22 * gainScale, 'sine');
        this.scheduleNoiseBurst(ctx, now + 0.04, 0.045, 0.06 * gainScale, 2600);
        return true;
      }

      if (preset === 'radio_end') {
        // Classic F1 Radio closing squelch / soft low-click
        this.scheduleTone(ctx, 1080, 680, now, 0.06, 0.2 * gainScale, 'triangle');
        this.scheduleNoiseBurst(ctx, now + 0.02, 0.065, 0.09 * gainScale, 1900);
        return true;
      }

      if (preset === 'fastest_lap') {
        // Broadcast magenta-purple harmonic shimmer chord
        this.scheduleTone(ctx, 784, 784, now, 0.14, 0.16 * gainScale, 'sine');
        this.scheduleTone(ctx, 1174.66, 1174.66, now + 0.06, 0.22, 0.15 * gainScale, 'sine');
        this.scheduleTone(ctx, 1567.98, 1567.98, now + 0.12, 0.28, 0.12 * gainScale, 'triangle');
        return true;
      }

      if (preset === 'drs_open') {
        // Crisp short telemetry ping
        this.scheduleTone(ctx, 1100, 1480, now, 0.05, 0.12 * gainScale, 'sine');
        return true;
      }

      if (preset === 'hud_open') {
        this.scheduleTone(ctx, 640, 880, now, 0.06, 0.09 * gainScale, 'sine');
        return true;
      }

      if (preset === 'start_light') {
        // Pitido corto de cada luz roja del semáforo (sintetizado, sin audios de terceros)
        this.scheduleTone(ctx, 880, 880, now, 0.2, 0.2 * gainScale, 'square');
        return true;
      }

      if (preset === 'hud_close') {
        this.scheduleTone(ctx, 720, 480, now, 0.055, 0.08 * gainScale, 'sine');
        return true;
      }
    } catch {
      return false;
    }
    return false;
  }

  private scheduleTone(
    ctx: AudioContext,
    freqStart: number,
    freqEnd: number,
    startTime: number,
    durationSec: number,
    peakGain: number,
    type: OscillatorType,
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, startTime);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), startTime + durationSec);
    }
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(Math.max(0.0002, peakGain), startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.015);
  }

  private scheduleNoiseBurst(
    ctx: AudioContext,
    startTime: number,
    durationSec: number,
    peakGain: number,
    bandFreq: number,
  ): void {
    const sampleCount = Math.max(128, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(bandFreq, startTime);
    filter.Q.setValueAtTime(1.4, startTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0.0002, peakGain), startTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(startTime);
    src.stop(startTime + durationSec + 0.01);
  }
}

export const hudAudio = new HudAudioController();
