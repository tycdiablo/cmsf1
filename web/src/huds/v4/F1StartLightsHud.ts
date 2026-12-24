import {hudAudio, type HudSoundHooks} from '../hudAudio';
import {attachHudOwnershipPixels} from './hudOwnership';

export interface StartLightsState {
  /** Number of illuminated red light pods (0..5) */
  litCount: number;
  /** True right after lights snap off ("LIGHTS OUT!") */
  lightsOut: boolean;
  /** True while the gantry sequence is running */
  running: boolean;
  /** Random or explicit reaction hold delay between light 5 and lights out (seconds, max 3.0s) */
  holdDelaySec: number;
}

export interface StartLightsSequenceOptions {
  /**
   * Optional hold time in seconds after the 5th red light turns on before Lights Out.
   * When omitted, an FIA-style RNG hold between 0.35s and 3.00s is generated automatically.
   */
  holdAfterFiveSec?: number;
  /** How long the gantry stays visible after Lights Out before auto-hiding (default 1.45s) */
  fadeOutDelaySec?: number;
  /** Optional callback invoked at the exact instant of Lights Out */
  onLightsOut?: () => void;
}

/**
 * Pure Data-Driven Official F1 5-Red-Lights Start Gantry HUD.
 *
 * - Renders ONLY the pure carbon 5-pod gantry (no text status banners below it).
 * - Uses randomized FIA hold timing (0.35s .. max 3.00s) after Light 5 turns on.
 * - Plays the official 5-chime start sequence audio (`f1_start_lights.ogg` / `.mp3`).
 */
export class F1StartLightsHud {
  private readonly root: HTMLDivElement;
  private readonly gantryEl: HTMLDivElement;
  private readonly podEls: HTMLDivElement[] = [];

  private visible = false;
  private running = false;
  private elapsedSec = 0;
  private holdAfterFiveSec = 1.2;
  private fadeOutDelaySec = 1.45;
  private litCount = 0;
  private lightsOut = false;
  private firedLightsOutCallback = false;
  private onLightsOutCb: (() => void) | undefined;
  private soundHooks: HudSoundHooks;
  private readonly cleanupOwnership: () => void;

  constructor(options?: {soundHooks?: HudSoundHooks}) {
    this.soundHooks = {...(options?.soundHooks ?? {})};

    this.root = document.createElement('div');
    this.root.className = 'f1-lights-root hidden';
    this.root.setAttribute('data-testid', 'f1-start-lights-hud');

    const rail = document.createElement('div');
    rail.className = 'f1-lights-rail';

    this.gantryEl = document.createElement('div');
    this.gantryEl.className = 'f1-lights-gantry';

    for (let i = 0; i < 5; i++) {
      const pod = document.createElement('div');
      pod.className = 'f1-lights-pod';
      pod.dataset.podIndex = String(i + 1);
      pod.innerHTML =
        `<span class="f1-lights-lamp lamp-top"></span>` +
        `<span class="f1-lights-lamp lamp-main"></span>`;
      this.podEls.push(pod);
      this.gantryEl.appendChild(pod);
    }

    this.gantryEl.append(rail);
    this.root.append(this.gantryEl);
    this.cleanupOwnership = attachHudOwnershipPixels(this.gantryEl, 'start-lights-hud');
  }

  getElement(): HTMLDivElement {
    return this.root;
  }

  isVisible(): boolean {
    return this.visible;
  }

  isRunning(): boolean {
    return this.running;
  }

  getState(): StartLightsState {
    return {
      litCount: this.litCount,
      lightsOut: this.lightsOut,
      running: this.running,
      holdDelaySec: this.holdAfterFiveSec,
    };
  }

  setSoundHooks(hooks: HudSoundHooks): void {
    this.soundHooks = {...this.soundHooks, ...hooks};
  }

  getSoundHooks(): Readonly<HudSoundHooks> {
    return {...this.soundHooks};
  }

  setVisible(visible: boolean, silent = false): void {
    const changed = this.visible !== visible;
    this.visible = visible;
    this.root.classList.toggle('hidden', !visible);
    if (visible && changed) {
      this.root.classList.remove('is-open');
      void this.root.offsetWidth;
      this.root.classList.add('is-open');
    } else if (!visible) {
      this.running = false;
      this.root.classList.remove('is-open');
      if (changed && !silent && this.soundHooks.end !== undefined) {
        hudAudio.playSlot(this.soundHooks.end);
      }
    }
  }

  /**
   * Pure data setter for external telemetry streams pushing exact red pod count (0..5).
   */
  setLights(litCount: number, lightsOut = false): StartLightsState {
    const safeCount = Math.max(0, Math.min(5, Math.round(litCount)));
    this.litCount = lightsOut ? 0 : safeCount;
    this.lightsOut = Boolean(lightsOut);

    for (let i = 0; i < this.podEls.length; i++) {
      const lit = !this.lightsOut && i < this.litCount;
      this.podEls[i].classList.toggle('is-lit', lit);
    }
    this.gantryEl.classList.toggle('is-lights-out', this.lightsOut);
    return this.getState();
  }

  /**
   * Starts the official 5-light countdown with RNG hold after Light 5 (0.35s .. max 3.00s).
   */
  startSequence(options?: StartLightsSequenceOptions): void {
    this.elapsedSec = 0;
    this.running = true;
    this.firedLightsOutCallback = false;
    const rngHold = 0.35 + Math.random() * 2.65;
    this.holdAfterFiveSec = Math.max(
      0.35,
      Math.min(3.0, options?.holdAfterFiveSec ?? rngHold),
    );
    this.fadeOutDelaySec = Math.max(0.6, options?.fadeOutDelaySec ?? 1.45);
    this.onLightsOutCb = options?.onLightsOut;

    this.setVisible(true, true);
    this.setLights(1, false);
    hudAudio.playSlot(this.soundHooks.start, 'start_lights');
  }

  /**
   * Advances the 5-lights sequence cleanly each frame (`dt` in seconds).
   */
  update(dt: number): StartLightsState {
    if (!this.visible || !this.running) return this.getState();
    const safeDt = Math.max(0.001, Math.min(0.15, Number.isFinite(dt) ? dt : 0.016));
    this.elapsedSec += safeDt;

    const lightsOutAt = 4.0 + this.holdAfterFiveSec;
    if (this.elapsedSec < lightsOutAt) {
      const lit = Math.min(5, 1 + Math.floor(this.elapsedSec + 0.04));
      if (lit !== this.litCount || this.lightsOut) {
        this.setLights(lit, false);
      }
    } else {
      if (!this.lightsOut) {
        this.setLights(0, true);
        if (this.soundHooks.alert !== undefined) {
          hudAudio.playSlot(this.soundHooks.alert);
        }
        if (!this.firedLightsOutCallback) {
          this.firedLightsOutCallback = true;
          this.onLightsOutCb?.();
        }
      }
      if (this.elapsedSec >= lightsOutAt + this.fadeOutDelaySec) {
        this.running = false;
        this.setVisible(false);
      }
    }

    return this.getState();
  }

  hide(): void {
    this.running = false;
    this.setVisible(false);
  }

  dispose(): void {
    this.soundHooks = {};
    this.running = false;
    this.onLightsOutCb = undefined;
    this.cleanupOwnership();
    this.root.remove();
  }
}
