import {renderTeamLogoHtml, subscribeHudLogos, type F1TeamId} from './f1TeamLogos';
import {hudAudio, type HudSoundHooks} from './hudAudio';
import {
  RADIO_WAVEFORM_BARS,
  appendTeamRadioMessage,
  resolveTeamRadioState,
  type TeamRadioAppendInput,
  type TeamRadioInput,
  type TeamRadioMessageLine,
  type TeamRadioState,
} from './teamRadioMath';

/**
 * Authentic F1 TV Broadcast Team Radio HUD (2025/2026 Typography & Two-Way Driver/Engineer).
 *
 * Pure data-driven receiver:
 * - Call `showTransmission(input)` to display a transmission (supports single lines or timed
 *   driver <-> engineer turns via `delaySec`).
 * - Call `sendEngineerReply(text, options)` or `appendMessage(reply)` at any time to push a
 *   live incoming Race Engineer (or Driver) message into the open radio card (or open it fresh).
 * - Tick `update(dt)` each frame to animate the stepped voice equalizer, timed turns, and duration.
 *
 * Audio slots:
 * - `soundHooks.start`: plays on `showTransmission()` (defaults to F1 radio opening chirp).
 * - `soundHooks.alert`: plays when a live or delayed engineer reply arrives (defaults to `radio_reply` pip).
 * - `soundHooks.end`: plays when transmission finishes or is hidden (defaults to F1 radio closing squelch).
 */
export class F1TeamRadioHud {
  private readonly root: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly headerZoneEl: HTMLDivElement;
  private readonly driverNameEl: HTMLDivElement;
  private readonly labelEl: HTMLDivElement;
  private readonly numberEl: HTMLDivElement;
  private readonly logoEl: HTMLDivElement;
  private readonly waveformEl: HTMLDivElement;
  private readonly barEls: HTMLSpanElement[] = [];
  private readonly dividerEl: HTMLDivElement;
  private readonly reflectEl: HTMLDivElement;
  private readonly transcriptEl: HTMLDivElement;

  private activeInput: TeamRadioInput | null = null;
  private lastDriverContext: {
    driverName: string;
    driverNumber: number | string;
    teamId: F1TeamId;
    teamColor?: string;
  } = {
    driverName: 'VERSTAPPEN',
    driverNumber: 1,
    teamId: 'redbull',
  };
  private elapsedSec = 0;
  private visible = false;
  private lastState: TeamRadioState | null = null;
  private renderedLineKeys: string[] = [];
  private soundHooks: HudSoundHooks;
  private readonly unsubscribeLogos: () => void;

  constructor(options?: {soundHooks?: HudSoundHooks}) {
    this.soundHooks = {...(options?.soundHooks ?? {})};

    this.root = document.createElement('div');
    this.root.className = 'f1-radio-hud hidden';
    this.root.setAttribute('data-testid', 'f1-team-radio-hud');

    this.card = document.createElement('div');
    this.card.className = 'f1-radio-card';

    // Top charcoal zone: Driver name + RADIO (Formula1-Wide) + Number + Stepped Equalizer + Team Logo
    this.headerZoneEl = document.createElement('div');
    this.headerZoneEl.className = 'f1-radio-header-zone';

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
    this.logoEl.innerHTML = renderTeamLogoHtml('ferrari', 24);

    waveRow.append(this.numberEl, this.waveformEl, this.logoEl);
    this.headerZoneEl.append(headerTop, waveRow);

    this.dividerEl = document.createElement('div');
    this.dividerEl.className = 'f1-radio-divider';

    this.reflectEl = document.createElement('div');
    this.reflectEl.className = 'f1-radio-wave-reflect';

    this.transcriptEl = document.createElement('div');
    this.transcriptEl.className = 'f1-radio-transcript';

    this.card.append(this.headerZoneEl, this.dividerEl, this.reflectEl, this.transcriptEl);
    this.root.appendChild(this.card);

    this.unsubscribeLogos = subscribeHudLogos(() => {
      if (this.lastState) {
        this.logoEl.innerHTML = renderTeamLogoHtml(this.lastState.teamId, 24);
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

  /**
   * Starts a brand-new Team Radio transmission (pure data receiver).
   * Supports both immediate lines and timed driver <-> engineer turns via `delaySec`.
   */
  showTransmission(input: TeamRadioInput): void {
    this.activeInput = input;
    this.elapsedSec = 0;
    this.visible = true;
    this.renderedLineKeys = [];

    this.lastDriverContext = {
      driverName: input.driverName,
      driverNumber: input.driverNumber,
      teamId: input.teamId,
      teamColor: input.teamColor,
    };

    const state = resolveTeamRadioState(input, 0);
    this.lastState = state;
    this.applyHeaderAndColors(state);
    this.syncTranscriptLines(state, false);
    this.applyWaveform(state);

    this.root.classList.remove('hidden');
    this.root.classList.remove('is-open');
    void this.root.offsetWidth;
    this.root.classList.add('is-open');

    hudAudio.playSlot(this.soundHooks.start, 'radio_start');
  }

  /**
   * Appends a live incoming message (engineer reply or driver follow-up) directly into
   * the currently active radio card—or opens a fresh card if none is active.
   */
  appendMessage(reply: TeamRadioAppendInput): void {
    const current = this.visible ? this.activeInput : null;
    const {nextInput, nextElapsedSec, appendedLine, openedFresh} = appendTeamRadioMessage(
      current,
      this.elapsedSec,
      reply,
      this.lastDriverContext,
    );
    if (!appendedLine) return;

    this.activeInput = nextInput;
    this.elapsedSec = nextElapsedSec;
    this.visible = true;
    this.lastDriverContext = {
      driverName: nextInput.driverName,
      driverNumber: nextInput.driverNumber,
      teamId: nextInput.teamId,
      teamColor: nextInput.teamColor,
    };

    const state = resolveTeamRadioState(nextInput, this.elapsedSec);
    this.lastState = state;
    this.applyHeaderAndColors(state);

    if (openedFresh) {
      this.renderedLineKeys = [];
      this.syncTranscriptLines(state, false);
      this.applyWaveform(state);
      this.root.classList.remove('hidden');
      this.root.classList.remove('is-open');
      void this.root.offsetWidth;
      this.root.classList.add('is-open');
      if (reply.playBeep !== false) {
        hudAudio.playSlot(this.soundHooks.start, 'radio_start');
      }
      return;
    }

    this.syncTranscriptLines(state, true);
    this.applyWaveform(state);
    if (reply.playBeep !== false) {
      hudAudio.playSlot(this.soundHooks.alert, 'radio_reply');
    }
  }

  /**
   * Convenience helper for external applications to send a live Race Engineer response.
   * Renders in crisp white, left-aligned Formula 1 Regular typography matching official F1 TV broadcasts.
   */
  sendEngineerReply(
    text: string,
    options?: Omit<TeamRadioAppendInput, 'speaker' | 'text'>,
  ): void {
    this.appendMessage({
      ...options,
      speaker: 'engineer',
      text,
    });
  }

  hide(silent = false): void {
    const wasActive = this.visible && this.activeInput !== null;
    this.activeInput = null;
    this.visible = false;
    this.renderedLineKeys = [];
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
    const prevCount = this.renderedLineKeys.length;
    this.lastState = state;

    if (!state.active) {
      this.hide(false);
      return;
    }

    this.card.dataset.activeSpeaker = state.activeSpeaker;
    const addedNew = this.syncTranscriptLines(state, true);
    if (addedNew && state.lines.length > prevCount) {
      hudAudio.playSlot(this.soundHooks.alert, 'radio_reply');
    }
    this.applyWaveform(state);
  }

  private applyHeaderAndColors(state: TeamRadioState): void {
    this.card.style.setProperty('--radio-team-color', state.teamColor);
    this.card.style.setProperty('--radio-text-color', state.radioTextColor);
    this.card.dataset.activeSpeaker = state.activeSpeaker;

    this.driverNameEl.textContent = state.driverName;
    this.labelEl.textContent = state.label;
    this.numberEl.textContent = state.driverNumber;
    this.logoEl.innerHTML = renderTeamLogoHtml(state.teamId, 24);
  }

  private buildLineNode(line: TeamRadioMessageLine, animateLive: boolean): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = `f1-radio-turn speaker-${line.speaker}${animateLive ? ' is-live-reply' : ''}`;

    if (line.speakerLabel) {
      const tag = document.createElement('div');
      tag.className = 'f1-radio-speaker-tag';
      tag.textContent = line.speakerLabel;
      wrap.appendChild(tag);
    }

    const p = document.createElement('p');
    p.className = `f1-radio-line speaker-${line.speaker}`;
    p.textContent = line.text;
    wrap.appendChild(p);
    return wrap;
  }

  private syncTranscriptLines(state: TeamRadioState, animateAdditions: boolean): boolean {
    const nextKeys = state.lines.map(
      (line, idx) => `${idx}|${line.speaker}|${line.speakerLabel ?? ''}|${line.text}`,
    );

    if (state.lines.length === 0) {
      if (this.renderedLineKeys.length > 0 || !this.transcriptEl.classList.contains('empty')) {
        this.transcriptEl.innerHTML = '';
        this.transcriptEl.classList.add('empty');
        this.renderedLineKeys = [];
      }
      return false;
    }

    this.transcriptEl.classList.remove('empty');

    // Fast path: check if nextKeys is a pure prefix extension of renderedLineKeys
    const isAppendOnly =
      this.renderedLineKeys.length > 0 &&
      nextKeys.length >= this.renderedLineKeys.length &&
      this.renderedLineKeys.every((k, i) => nextKeys[i] === k);

    if (isAppendOnly) {
      if (nextKeys.length === this.renderedLineKeys.length) return false;
      for (let i = this.renderedLineKeys.length; i < state.lines.length; i++) {
        this.transcriptEl.appendChild(this.buildLineNode(state.lines[i], animateAdditions));
      }
      this.renderedLineKeys = nextKeys;
      return true;
    }

    // Full rebuild (new transmission or sliding window trim)
    this.transcriptEl.innerHTML = '';
    state.lines.forEach((line, idx) => {
      const isNewestAdded = animateAdditions && idx === state.lines.length - 1;
      this.transcriptEl.appendChild(this.buildLineNode(line, isNewestAdded));
    });
    this.renderedLineKeys = nextKeys;
    return animateAdditions && state.lines.length > 0;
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
