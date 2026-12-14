import {
  renderFiaLogoHtml,
  renderTeamLogoHtml,
  subscribeHudLogos,
} from './f1TeamLogos';
import {hudAudio, type HudSoundHooks} from './hudAudio';
import {
  resolveRaceControlState,
  type NormalizedRaceControlState,
  type RaceControlInput,
} from './raceControlMath';

/**
 * Pure Data-Driven Official FIA Race Control & Stewards Broadcast Banner HUD.
 *
 * Recreates the exact F1 TV top-center sanction & incident banners:
 * 1. `noted`               -> FIA navy bar: "RACE CONTROL: ... INCIDENT / TURN X - ... - NOTED"
 * 2. `under_investigation` -> FIA navy bar: "FIA STEWARDS: ... / ... - UNDER INVESTIGATION"
 * 3. `no_further_action`   -> FIA navy bar: "FIA STEWARDS: NO FURTHER ACTION / ..."
 * 4. `time_penalty` / `drive_through` / `stop_and_go`:
 *    - 4-block official red verdict bar (`FIA | RED PENALTY | First LAST + Logo | !`), OR
 *    - FIA Stewards navy bar with red `!` box (`FIA | FIA STEWARDS: ... | !`).
 *
 * ZERO dependencies on Three.js, XR Blocks, or game physics.
 * Exposes configurable `soundHooks` (`start`, `end`, `alert`) and respects `setCustomHudLogos({ fiaLogo, teamLogos })`.
 */
export class F1RaceControlHud {
  private readonly root: HTMLDivElement;
  private readonly barEl: HTMLDivElement;
  private readonly fiaBoxEl: HTMLDivElement;

  // Notice / Stewards bar body
  private readonly noticeBodyEl: HTMLDivElement;
  private readonly headerLineEl: HTMLDivElement;
  private readonly detailLineEl: HTMLDivElement;

  // 4-block Red Penalty Verdict Card body
  private readonly penaltyVerdictEl: HTMLDivElement;
  private readonly penaltyTopEl: HTMLDivElement;
  private readonly penaltyBottomEl: HTMLDivElement;
  private readonly penaltyDriverEl: HTMLDivElement;
  private readonly driverFirstEl: HTMLSpanElement;
  private readonly driverLastEl: HTMLSpanElement;
  private readonly driverTeamLogoEl: HTMLSpanElement;

  // Right-hand vivid red `!` exclamation block
  private readonly alertBoxEl: HTMLDivElement;

  private active = false;
  private elapsedSec = 0;
  private durationSec = 8.5;
  private lastInput: RaceControlInput | null = null;
  private lastState: NormalizedRaceControlState | null = null;
  private soundHooks: HudSoundHooks;
  private readonly unsubscribeLogos: () => void;

  constructor(options?: {soundHooks?: HudSoundHooks}) {
    this.soundHooks = {...(options?.soundHooks ?? {})};

    this.root = document.createElement('div');
    this.root.className = 'f1-rc-root hidden';
    this.root.setAttribute('data-testid', 'f1-race-control-hud');
    this.root.setAttribute('role', 'status');
    this.root.setAttribute('aria-live', 'polite');

    this.barEl = document.createElement('div');
    this.barEl.className = 'f1-rc-bar layout-notice_bar';

    // 1. FIA Logo block (left)
    this.fiaBoxEl = document.createElement('div');
    this.fiaBoxEl.className = 'f1-rc-fia';
    this.fiaBoxEl.innerHTML = renderFiaLogoHtml(46, 32);

    // 2A. Notice / Stewards text stack
    this.noticeBodyEl = document.createElement('div');
    this.noticeBodyEl.className = 'f1-rc-notice-body';

    this.headerLineEl = document.createElement('div');
    this.headerLineEl.className = 'f1-rc-header-line';

    this.detailLineEl = document.createElement('div');
    this.detailLineEl.className = 'f1-rc-detail-line';

    this.noticeBodyEl.append(this.headerLineEl, this.detailLineEl);

    // 2B. Red Penalty Verdict block + Driver Name/Logo block
    this.penaltyVerdictEl = document.createElement('div');
    this.penaltyVerdictEl.className = 'f1-rc-verdict-box hidden';

    this.penaltyTopEl = document.createElement('div');
    this.penaltyTopEl.className = 'f1-rc-verdict-top';

    this.penaltyBottomEl = document.createElement('div');
    this.penaltyBottomEl.className = 'f1-rc-verdict-bottom';

    this.penaltyVerdictEl.append(this.penaltyTopEl, this.penaltyBottomEl);

    this.penaltyDriverEl = document.createElement('div');
    this.penaltyDriverEl.className = 'f1-rc-driver-box hidden';

    this.driverFirstEl = document.createElement('span');
    this.driverFirstEl.className = 'f1-rc-driver-first';

    this.driverLastEl = document.createElement('span');
    this.driverLastEl.className = 'f1-rc-driver-last';

    this.driverTeamLogoEl = document.createElement('span');
    this.driverTeamLogoEl.className = 'f1-rc-driver-logo';

    this.penaltyDriverEl.append(
      this.driverFirstEl,
      this.driverLastEl,
      this.driverTeamLogoEl,
    );

    // 3. Right-hand Red Exclamation Alert block (`!`)
    this.alertBoxEl = document.createElement('div');
    this.alertBoxEl.className = 'f1-rc-alert-box hidden';
    this.alertBoxEl.setAttribute('aria-hidden', 'true');
    this.alertBoxEl.innerHTML = `<span class="f1-rc-alert-bang">!</span>`;

    this.barEl.append(
      this.fiaBoxEl,
      this.noticeBodyEl,
      this.penaltyVerdictEl,
      this.penaltyDriverEl,
      this.alertBoxEl,
    );
    this.root.appendChild(this.barEl);

    this.unsubscribeLogos = subscribeHudLogos(() => {
      this.fiaBoxEl.innerHTML = renderFiaLogoHtml(46, 32);
      if (this.lastInput && this.active) {
        this.applyState(resolveRaceControlState(this.lastInput));
      }
    });
  }

  getElement(): HTMLDivElement {
    return this.root;
  }

  isActive(): boolean {
    return this.active;
  }

  getLastState(): NormalizedRaceControlState | null {
    return this.lastState;
  }

  setSoundHooks(hooks: HudSoundHooks): void {
    this.soundHooks = {...this.soundHooks, ...hooks};
  }

  getSoundHooks(): Readonly<HudSoundHooks> {
    return {...this.soundHooks};
  }

  /**
   * Displays an official FIA Race Control or Stewards Penalty banner from pure external data.
   */
  showMessage(input: RaceControlInput): NormalizedRaceControlState {
    const state = resolveRaceControlState(input);
    this.lastInput = input;
    this.lastState = state;
    this.active = true;
    this.elapsedSec = 0;
    this.durationSec = state.durationSec;

    this.applyState(state);

    this.root.classList.remove('hidden', 'is-open');
    void this.root.offsetWidth;
    this.root.classList.add('is-open');

    const fallbackPreset = state.isPenalty ? 'penalty_alert' : 'race_control';
    hudAudio.playSlot(this.soundHooks.start, fallbackPreset);
    return state;
  }

  hide(silent = false): void {
    const wasActive = this.active;
    this.active = false;
    this.root.classList.remove('is-open');
    this.root.classList.add('hidden');
    if (wasActive && !silent && this.soundHooks.end !== undefined) {
      hudAudio.playSlot(this.soundHooks.end);
    }
  }

  /**
   * Advances the banner auto-hide timer (call every frame when active).
   */
  update(dt: number): void {
    if (!this.active) return;
    if (this.durationSec <= 0) return;
    const safeDt = Math.max(0, Math.min(0.25, Number.isFinite(dt) ? dt : 0.016));
    this.elapsedSec += safeDt;
    if (this.elapsedSec >= this.durationSec) {
      this.hide();
    }
  }

  private applyState(state: NormalizedRaceControlState): void {
    this.barEl.className = `f1-rc-bar layout-${state.layout} type-${state.type}`;
    this.barEl.dataset.messageType = state.type;
    this.barEl.dataset.layout = state.layout;

    const isPenaltyCard = state.layout === 'penalty_card';
    this.noticeBodyEl.classList.toggle('hidden', isPenaltyCard);
    this.penaltyVerdictEl.classList.toggle('hidden', !isPenaltyCard);
    this.penaltyDriverEl.classList.toggle('hidden', !isPenaltyCard);
    this.alertBoxEl.classList.toggle('hidden', !state.showAlertBox);

    if (isPenaltyCard) {
      this.penaltyTopEl.textContent = state.penaltyTopLine;
      this.penaltyBottomEl.textContent = state.penaltyBottomLine;
      this.driverFirstEl.textContent = state.driverFirstName;
      this.driverFirstEl.classList.toggle('hidden', !state.driverFirstName);
      this.driverLastEl.textContent = state.driverLastName;
      this.driverLastEl.style.color = state.driverNameColor;
      if (state.teamId) {
        this.driverTeamLogoEl.innerHTML = renderTeamLogoHtml(state.teamId, 24);
        this.driverTeamLogoEl.classList.remove('hidden');
      } else {
        this.driverTeamLogoEl.innerHTML = '';
        this.driverTeamLogoEl.classList.add('hidden');
      }
    } else {
      this.headerLineEl.textContent = state.headerText;
      this.detailLineEl.textContent = state.detailText;
      this.detailLineEl.classList.toggle('hidden', !state.detailText);
    }
  }

  dispose(): void {
    this.unsubscribeLogos();
    this.root.remove();
  }
}
