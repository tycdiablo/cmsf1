import {renderTeamLogoHtml, subscribeHudLogos} from './f1TeamLogos';
import {hudAudio, type HudSoundHooks} from './hudAudio';
import {
  formatBattleGapNumeric,
  resolveBattleGapState,
  type BattleGapInput,
  type BattleGapTrend,
  type NormalizedBattleGapState,
} from './battleGapMath';

/**
 * Pure Data-Driven Official F1 TV Bottom-Center Pursuer / Battle Gap HUD.
 *
 * Recreates the iconic head-to-head pursuit bar:
 * `[ 1 | MAX VERSTAPPEN (RED BULL RACING) | +0.428s CURRENT GAP | LANDO NORRIS (MCLAREN) | 2 ]`
 *
 * Live gap trend coloring:
 * - Pursuer cutting time (`trend: 'closing'` or decreasing `gapSec`) -> **GREEN (`#00e639`)**
 * - Pursuer losing time (`trend: 'widening'` or increasing `gapSec`) -> **YELLOW (`#facc15`)**
 *
 * ZERO dependencies on Three.js, XR Blocks, or game physics.
 * Smoothly interpolates live gap ticks at 60 FPS and exposes `soundHooks` (`start`, `end`).
 */
export class F1BattleGapHud {
  private readonly root: HTMLDivElement;
  private readonly barEl: HTMLDivElement;

  private readonly defPosEl: HTMLDivElement;
  private readonly defFirstEl: HTMLDivElement;
  private readonly defLastEl: HTMLDivElement;
  private readonly defTeamNameEl: HTMLSpanElement;
  private readonly defTeamLogoEl: HTMLSpanElement;

  private readonly gapValWrapEl: HTMLDivElement;
  private readonly gapNumEl: HTMLSpanElement;
  private readonly gapCaptionEl: HTMLDivElement;

  private readonly chalFirstEl: HTMLDivElement;
  private readonly chalLastEl: HTMLDivElement;
  private readonly chalTeamNameEl: HTMLSpanElement;
  private readonly chalTeamLogoEl: HTMLSpanElement;
  private readonly chalPosEl: HTMLDivElement;

  private visible = false;
  private lastInput: BattleGapInput | null = null;
  private lastState: NormalizedBattleGapState | null = null;
  private displayedGapSec: number | null = null;
  private prevRawGapSec: number | null = null;
  private smoothedDeltaPerSec = 0;
  private lastPairKey = '';
  private lastDefTeamId = '';
  private lastChalTeamId = '';
  private lastTrend: BattleGapTrend | null = null;
  private soundHooks: HudSoundHooks;
  private readonly unsubscribeLogos: () => void;

  constructor(options?: {soundHooks?: HudSoundHooks}) {
    this.soundHooks = {...(options?.soundHooks ?? {})};

    this.root = document.createElement('div');
    this.root.className = 'f1-battle-root hidden';
    this.root.setAttribute('data-testid', 'f1-battle-gap-hud');

    this.barEl = document.createElement('div');
    this.barEl.className = 'f1-battle-bar';

    // Left defending car position box
    this.defPosEl = document.createElement('div');
    this.defPosEl.className = 'f1-battle-pos f1-battle-pos-left';

    // Left defending driver stack
    const defBlock = document.createElement('div');
    defBlock.className = 'f1-battle-driver f1-battle-driver-left';

    this.defFirstEl = document.createElement('div');
    this.defFirstEl.className = 'f1-battle-first';

    this.defLastEl = document.createElement('div');
    this.defLastEl.className = 'f1-battle-last';

    const defTeamRow = document.createElement('div');
    defTeamRow.className = 'f1-battle-team-row';
    this.defTeamNameEl = document.createElement('span');
    this.defTeamNameEl.className = 'f1-battle-team-name';
    this.defTeamLogoEl = document.createElement('span');
    this.defTeamLogoEl.className = 'f1-battle-team-logo';
    defTeamRow.append(this.defTeamNameEl, this.defTeamLogoEl);

    defBlock.append(this.defFirstEl, this.defLastEl, defTeamRow);

    // Center live gap readout
    const centerBlock = document.createElement('div');
    centerBlock.className = 'f1-battle-center';

    this.gapValWrapEl = document.createElement('div');
    this.gapValWrapEl.className = 'f1-battle-gap-val trend-steady';
    this.gapNumEl = document.createElement('span');
    this.gapNumEl.className = 'f1-battle-gap-num';
    const gapUnitEl = document.createElement('span');
    gapUnitEl.className = 'f1-battle-gap-unit';
    gapUnitEl.textContent = 'S';
    this.gapValWrapEl.append(this.gapNumEl, gapUnitEl);

    this.gapCaptionEl = document.createElement('div');
    this.gapCaptionEl.className = 'f1-battle-gap-caption';
    this.gapCaptionEl.textContent = 'DIFERENCIA';

    centerBlock.append(this.gapValWrapEl, this.gapCaptionEl);

    // Right pursuing driver stack (mirrored right-aligned)
    const chalBlock = document.createElement('div');
    chalBlock.className = 'f1-battle-driver f1-battle-driver-right';

    this.chalFirstEl = document.createElement('div');
    this.chalFirstEl.className = 'f1-battle-first';

    this.chalLastEl = document.createElement('div');
    this.chalLastEl.className = 'f1-battle-last';

    const chalTeamRow = document.createElement('div');
    chalTeamRow.className = 'f1-battle-team-row right';
    this.chalTeamLogoEl = document.createElement('span');
    this.chalTeamLogoEl.className = 'f1-battle-team-logo';
    this.chalTeamNameEl = document.createElement('span');
    this.chalTeamNameEl.className = 'f1-battle-team-name';
    chalTeamRow.append(this.chalTeamLogoEl, this.chalTeamNameEl);

    chalBlock.append(this.chalFirstEl, this.chalLastEl, chalTeamRow);

    // Right pursuing car position box
    this.chalPosEl = document.createElement('div');
    this.chalPosEl.className = 'f1-battle-pos f1-battle-pos-right';

    this.barEl.append(
      this.defPosEl,
      defBlock,
      centerBlock,
      chalBlock,
      this.chalPosEl,
    );
    this.root.appendChild(this.barEl);

    this.unsubscribeLogos = subscribeHudLogos(() => {
      this.lastDefTeamId = '';
      this.lastChalTeamId = '';
      if (this.lastInput) {
        this.setData(this.lastInput, 0.016, true);
      }
    });
  }

  getElement(): HTMLDivElement {
    return this.root;
  }

  isVisible(): boolean {
    return this.visible;
  }

  getLastState(): NormalizedBattleGapState | null {
    return this.lastState;
  }

  getTrend(): BattleGapTrend {
    return this.lastState?.trend ?? 'steady';
  }

  setSoundHooks(hooks: HudSoundHooks): void {
    this.soundHooks = {...this.soundHooks, ...hooks};
  }

  getSoundHooks(): Readonly<HudSoundHooks> {
    return {...this.soundHooks};
  }

  replayEntrance(): void {
    if (!this.visible) return;
    this.root.classList.remove('is-open');
    void this.root.offsetWidth;
    this.root.classList.add('is-open');
  }

  setVisible(visible: boolean, silent = false): void {
    const changed = this.visible !== visible;
    this.visible = visible;
    if (visible) {
      this.root.classList.remove('hidden');
      if (changed) {
        this.root.classList.remove('is-open');
        void this.root.offsetWidth;
        this.root.classList.add('is-open');
        if (!silent) {
          hudAudio.playSlot(this.soundHooks.start, 'battle_open');
        }
      }
    } else {
      this.root.classList.remove('is-open');
      this.root.classList.add('hidden');
      if (changed && !silent && this.soundHooks.end !== undefined) {
        hudAudio.playSlot(this.soundHooks.end);
      }
    }
  }

  /**
   * Feeds a live defender-vs-challenger battle snapshot into the HUD.
   * Automatically tracks gap delta when `trend` & `gapDeltaSec` are not supplied explicitly:
   * shrinking gap -> green (`trend-closing`), growing gap -> yellow (`trend-widening`).
   */
  setData(
    input: BattleGapInput,
    dt = 0.016,
    instant = false,
  ): NormalizedBattleGapState {
    const pairKey = `${input.defender.lastName}|${input.challenger.lastName}`;
    const safeGap = Math.max(0, Number.isFinite(input.gapSec) ? input.gapSec : 0);
    const safeDt = Math.max(0.008, Math.min(0.25, dt || 0.016));

    if (pairKey !== this.lastPairKey || instant) {
      this.lastPairKey = pairKey;
      this.prevRawGapSec = safeGap;
      this.smoothedDeltaPerSec =
        input.gapDeltaSec !== undefined && input.gapDeltaSec !== null && Number.isFinite(input.gapDeltaSec)
          ? input.gapDeltaSec
          : 0;
    } else if (this.prevRawGapSec !== null) {
      const instRate = (safeGap - this.prevRawGapSec) / safeDt;
      this.smoothedDeltaPerSec = this.smoothedDeltaPerSec * 0.82 + instRate * 0.18;
      this.prevRawGapSec = safeGap;
    }

    const state = resolveBattleGapState(input, this.smoothedDeltaPerSec);
    this.lastInput = input;
    this.lastState = state;

    if (instant || this.displayedGapSec === null) {
      this.displayedGapSec = state.gapSec;
    } else {
      const alpha = Math.min(1, Math.max(0.05, safeDt * 10));
      this.displayedGapSec += (state.gapSec - this.displayedGapSec) * alpha;
    }

    this.defPosEl.textContent = String(state.defender.position);
    this.defFirstEl.textContent = state.defender.firstName;
    this.defLastEl.textContent = state.defender.lastName;
    this.defLastEl.style.color = state.defender.teamColor;
    this.defTeamNameEl.textContent = state.defender.teamName;
    if (this.lastDefTeamId !== state.defender.teamId) {
      this.defTeamLogoEl.innerHTML = renderTeamLogoHtml(state.defender.teamId, 13);
      this.lastDefTeamId = state.defender.teamId;
    }

    this.chalPosEl.textContent = String(state.challenger.position);
    this.chalFirstEl.textContent = state.challenger.firstName;
    this.chalLastEl.textContent = state.challenger.lastName;
    this.chalLastEl.style.color = state.challenger.teamColor;
    this.chalTeamNameEl.textContent = state.challenger.teamName;
    if (this.lastChalTeamId !== state.challenger.teamId) {
      this.chalTeamLogoEl.innerHTML = renderTeamLogoHtml(state.challenger.teamId, 13);
      this.lastChalTeamId = state.challenger.teamId;
    }

    this.barEl.style.setProperty('--battle-def-color', state.defender.teamColor);
    this.barEl.style.setProperty('--battle-chal-color', state.challenger.teamColor);
    this.barEl.classList.toggle('is-drs-range', state.drsRange);
    this.barEl.setAttribute('data-trend', state.trend);

    this.gapValWrapEl.classList.toggle('trend-closing', state.trend === 'closing');
    this.gapValWrapEl.classList.toggle('trend-widening', state.trend === 'widening');
    this.gapValWrapEl.classList.toggle('trend-steady', state.trend === 'steady');

    if (this.lastTrend !== null && this.lastTrend !== state.trend) {
      this.gapValWrapEl.classList.remove('is-trend-shift');
      void this.gapValWrapEl.offsetWidth;
      this.gapValWrapEl.classList.add('is-trend-shift');
    }
    this.lastTrend = state.trend;

    this.gapNumEl.textContent = formatBattleGapNumeric(this.displayedGapSec);
    this.gapCaptionEl.textContent = state.caption;

    return state;
  }

  dispose(): void {
    this.unsubscribeLogos();
    this.root.remove();
  }
}
