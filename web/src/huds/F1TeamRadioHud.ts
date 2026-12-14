import {renderTeamLogoHtml, subscribeHudLogos} from './f1TeamLogos';
import {hudAudio, type HudSoundHooks} from './hudAudio';
import {
  RADIO_WAVEFORM_BARS,
  resolveTeamRadioState,
  type TeamRadioInput,
  type TeamRadioState,
} from './teamRadioMath';

/**
 * Authentic F1 TV Broadcast Team Radio HUD.
 *
 * Pure data-driven receiver: callers supply a `TeamRadioInput` via `showTransmission()`
 * and tick `update(dt)` each frame to animate the voice waveform equalizer and duration.
 *
 * Audio slots:
 * - `soundHooks.start`: plays on `showTransmission()` (defaults to authentic Web Audio F1 radio chirp).
 * - `soundHooks.end`: plays when transmission finishes or is hidden (defaults to F1 radio closing click).
 */
export class F1TeamRadioHud {
  private readonly root: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly driverNameEl: HTMLDivElement;
  private readonly labelEl: HTMLDivElement;
  private readonly numberEl: HTMLDivElement;
  private readonly logoEl: HTMLDivElement;
  private readonly waveformEl: HTMLDivElement;
  private readonly barEls: HTMLSpanElement[] = [];
  private readonly dividerEl: HTMLDivElement;
  private readonly transcriptEl: HTMLDivElement;

  private activeInput: TeamRadioInput | null = null;
  private elapsedSec = 0;
  private visible = false;
  private lastState: TeamRadioState | null = null;
  private soundHooks: HudSoundHooks;
  private readonly unsubscribeLogos: () => void;

  constructor(options?: {soundHooks?: HudSoundHooks}) {
    this.soundHooks = {...(options?.soundHooks ?? {})};

    this.root = document.createElement('div');
    this.root.className = 'f1-radio-hud hidden';
    this.root.setAttribute('data-testid', 'f1-team-radio-hud');

    this.card = document.createElement('div');
    this.card.className = 'f1-radio-card';

    const headerTop = document.createElement('div');
    headerTop.className = 'f1-radio-header-top';

    this.driverNameEl = document.createElement('div');
    this.driverNameEl.className = 'f1-radio-driver';
    this.driverNameEl.textContent = '';

    this.labelEl = document.createElement('div');
    this.labelEl.className = 'f1-radio-label';
    this.labelEl.textContent = 'RADIO';

    headerTop.append(this.driverNameEl, this.labelEl);

    const waveRow = document.createElement('div');
    waveRow.className = 'f1-radio-wave-row';

    this.numberEl = document.createElement('div');
    this.numberEl.className = 'f1-radio-number';
    this.numberEl.textContent = '';

    this.waveformEl = document.createElement('div');
    this.waveformEl.className = 'f1-radio-waveform';
    for (let i = 0; i < RADIO_WAVEFORM_BARS; i++) {
      const bar = document.createElement('span');
      bar.className = 'f1-radio-bar';
      this.waveformEl.appendChild(bar);
      this.barEls.push(bar);
    }

    this.logoEl = document.createElement('div');
    this.logoEl.className = 'f1-radio-logo';
    this.logoEl.innerHTML = renderTeamLogoHtml('liga', 22);

    waveRow.append(this.numberEl, this.waveformEl, this.logoEl);

    this.dividerEl = document.createElement('div');
    this.dividerEl.className = 'f1-radio-divider';

    this.transcriptEl = document.createElement('div');
    this.transcriptEl.className = 'f1-radio-transcript';

    this.card.append(headerTop, waveRow, this.dividerEl, this.transcriptEl);
    this.root.appendChild(this.card);

    this.unsubscribeLogos = subscribeHudLogos(() => {
      if (this.lastState) {
        this.logoEl.innerHTML = renderTeamLogoHtml(this.lastState.teamId, 22);
      }
    });
  }

  getElement(): HTMLDivElement {
    return this.root;
  }

  isActive(): boolean {
    return this.visible && this.activeInput !== null;
  }

  getLastState(): TeamRadioState | null {
    return this.lastState;
  }

  setSoundHooks(hooks: HudSoundHooks): void {
    this.soundHooks = {...this.soundHooks, ...hooks};
  }

  getSoundHooks(): Readonly<HudSoundHooks> {
    return {...this.soundHooks};
  }

  showTransmission(input: TeamRadioInput): void {
    this.activeInput = input;
    this.elapsedSec = 0;
    this.visible = true;

    const state = resolveTeamRadioState(input, 0);
    this.lastState = state;
    this.applyStaticContent(state);
    this.applyWaveform(state);

    this.root.classList.remove('hidden');
    this.root.classList.remove('is-open');
    void this.root.offsetWidth;
    this.root.classList.add('is-open');

    hudAudio.playSlot(this.soundHooks.start, 'radio_start');
  }

  hide(silent = false): void {
    const wasActive = this.visible && this.activeInput !== null;
    this.activeInput = null;
    this.visible = false;
    this.root.classList.remove('is-open');
    this.root.classList.add('hidden');
    if (wasActive && !silent) {
      hudAudio.playSlot(this.soundHooks.end, 'radio_end');
    }
  }

  update(dt: number, audioLevelOverride?: number): void {
    if (!this.activeInput || !this.visible) return;
    const safeDt = Math.min(Math.max(Number.isFinite(dt) ? dt : 0.016, 0.001), 0.1);
    this.elapsedSec += safeDt;

    const inputWithLevel =
      audioLevelOverride !== undefined
        ? {...this.activeInput, audioLevel: audioLevelOverride}
        : this.activeInput;

    const state = resolveTeamRadioState(inputWithLevel, this.elapsedSec);
    this.lastState = state;

    if (!state.active) {
      this.hide(false);
      return;
    }

    this.applyWaveform(state);
  }

  private applyStaticContent(state: TeamRadioState): void {
    this.card.style.setProperty('--radio-team-color', state.teamColor);
    this.card.style.setProperty('--radio-text-color', state.radioTextColor);

    this.driverNameEl.textContent = state.driverName;
    this.labelEl.textContent = state.label;
    this.numberEl.textContent = state.driverNumber;
    this.logoEl.innerHTML = renderTeamLogoHtml(state.teamId, 22);

    this.transcriptEl.innerHTML = '';
    if (state.lines.length === 0) {
      this.transcriptEl.classList.add('empty');
    } else {
      this.transcriptEl.classList.remove('empty');
      for (const line of state.lines) {
        const p = document.createElement('p');
        p.className = `f1-radio-line speaker-${line.speaker}`;
        p.textContent = line.text;
        this.transcriptEl.appendChild(p);
      }
    }
  }

  private applyWaveform(state: TeamRadioState): void {
    for (let i = 0; i < this.barEls.length; i++) {
      const h = state.bars[i] ?? 0.08;
      this.barEls[i].style.transform = `scaleY(${h.toFixed(3)})`;
    }
  }

  dispose(): void {
    this.unsubscribeLogos();
    this.root.remove();
  }
}
