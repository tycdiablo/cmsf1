import {
  F1_TEAMS,
  getCheckeredFlagSvg,
  getCrossedFlagsSvg,
  getFastestLapIconSvg,
  getWarningExclamationSvg,
  renderBrandHeaderLogoHtml,
  renderFiaLogoHtml,
  renderTeamLogoHtml,
  subscribeHudLogos,
  escapeAttr,
} from './f1TeamLogos';
import {hudAudio, type HudSoundHooks} from './hudAudio';
import {
  cycleRaceDisplayColumn,
  formatSectorCardTimer,
  normalizeLeaderboardInput,
  TYRE_COLORS,
  type DriverSectorTimingInput,
  type LeaderboardBattleInput,
  type LeaderboardColumnMode,
  type LeaderboardInput,
  type LeaderboardMiniCameraInput,
  type LeaderboardTrackFlagInput,
  type NormalizedLeaderboardRow,
  type NormalizedLeaderboardState,
  type NormalizedLeaderboardTrackFlag,
  type SectorColor,
} from './leaderboardMath';

const ROW_HEIGHT_PX = 21;
const ROW_MINISECTOR_EXTRA_PX = 4;
const BATTLE_HEADER_HEIGHT_PX = 20;
const BATTLE_ROW_HEIGHT_PX = 23;
const BATTLE_GAP_BAR_HEIGHT_PX = 28;
const MINICAM_HEADER_HEIGHT_PX = 24;
const MINICAM_VIEWPORT_HEIGHT_PX = 138;
const MINICAM_TOTAL_HEIGHT_PX = MINICAM_HEADER_HEIGHT_PX + MINICAM_VIEWPORT_HEIGHT_PX;
const ELIM_BAR_HEIGHT_PX = 20;

interface RowDomRefs {
  el: HTMLDivElement;
  mainLineEl: HTMLDivElement;
  posWrapEl: HTMLSpanElement;
  posNumEl: HTMLSpanElement;
  arrowUpEl: HTMLSpanElement;
  arrowDownEl: HTMLSpanElement;
  logoEl: HTMLSpanElement;
  codeEl: HTMLSpanElement;
  valEl: HTMLSpanElement;
  tyreEl: HTMLSpanElement;
  statusEl: HTMLSpanElement;
  flashEl: HTMLDivElement;
  miniSectorsEl: HTMLDivElement;
  miniSectorSegs: [HTMLSpanElement, HTMLSpanElement, HTMLSpanElement];
  battleGapEl: HTMLDivElement;
  lastTeamId: string;
  lastStatusKey: string;
}

export interface F1LeaderboardHudOptions {
  /** Called when the user clicks the LAP / column header during a race (cycles Interval -> Leader -> Tyre Age -> Gained/Lost). */
  onCycleDisplayColumn?: (nextColumn: LeaderboardColumnMode) => void;
  /** Called when the user clicks a driver row or closes the embedded mini-camera (optional). */
  onSelectMiniCameraDriver?: (driverCode: string | null) => void;
  /** Called when the user clicks the embedded Track Flag banner (e.g. to cycle Yellow Flag Sector 1/2/3). */
  onTrackFlagClick?: () => void;
  /** Optional audio hook slots (`start` on show, `end` on hide, `alert` on fastest lap / flag). */
  soundHooks?: HudSoundHooks;
}

/**
 * Pure Data-Driven Official F1 TV Broadcast Timing Tower + Bottom-Left Driver Sector Card.
 *
 * Features:
 * - NEVER simulates positions or invents lap times internally — callers push `LeaderboardInput`.
 * - Clicking `LAP X / Y` ONLY cycles the race data column (`Interval` / `Leader` / `TYRE AGE` / `GAINED / LOST`).
 * - Official embedded Track Status Flag banners (`YELLOW FLAG / SECTOR 1-3`, `FIA SAFETY CAR`,
 *   `VIRTUAL SAFETY CAR`, `SAFETY CAR ENDING`, `RED FLAG / SESSION STOPPED`, `GREEN FLAG / TRACK CLEAR`)
 *   with matching tower border glow.
 * - Simultaneous Dual-Battle support: expanded `"BATTLE FOR 1ST"` (Driver A vs B) at the top
 *   AND an embedded Picture-in-Picture Mini-Camera on Driver C further down watching C vs D!
 * - Optional per-row Qualifying/FP 3-sector colored underline bars (`miniSectors`).
 * - Supports yellow/red `!` FIA investigation/penalty badges on the right edge of rows.
 * - Supports runtime brand, FIA & team logo overrides via `setCustomHudLogos()`.
 */
export class F1LeaderboardHud {
  private readonly root: HTMLDivElement;
  private readonly towerEl: HTMLDivElement;
  private readonly brandEl: HTMLDivElement;
  private readonly sessionBtn: HTMLButtonElement;
  private readonly trackFlagEl: HTMLDivElement;
  private readonly subHeaderEl: HTMLDivElement;
  private readonly rowsWrapEl: HTMLDivElement;
  private readonly elimBarEl: HTMLDivElement;
  private readonly battleHeaderEl: HTMLDivElement;
  private readonly miniCamWrapEl: HTMLDivElement;
  private readonly miniCamViewportEl: HTMLDivElement;
  private readonly miniCamTagEl: HTMLSpanElement;
  private readonly miniCamCloseBtn: HTMLButtonElement;
  private readonly rowDomMap = new Map<string, RowDomRefs>();

  // Bottom-left Driver Sector Timing Card
  private readonly sectorCardEl: HTMLDivElement;
  private readonly sectorPosEl: HTMLSpanElement;
  private readonly sectorLogoEl: HTMLSpanElement;
  private readonly sectorNameEl: HTMLSpanElement;
  private readonly sectorTyreEl: HTMLSpanElement;
  private readonly sectorDividerEl: HTMLDivElement;
  private readonly sectorTimerEl: HTMLDivElement;
  private readonly sectorSegEls: Array<{seg: HTMLDivElement; fill: HTMLDivElement}> = [];

  private visible = false;
  private lastInput: LeaderboardInput | null = null;
  private lastState: NormalizedLeaderboardState | null = null;
  private lastFlashCode: string | null = null;
  private lastHeaderKey = '';
  private lastTrackFlagKey = '';
  private lastSectorTeamId = '';
  private trackFlagOverride: LeaderboardTrackFlagInput | null | undefined = undefined;
  private battleOverride: LeaderboardBattleInput | null | undefined = undefined;
  private miniCamOverride: LeaderboardMiniCameraInput | null | undefined = undefined;
  private activeMiniCamMediaKey = '';
  private mountedMediaEl: HTMLElement | null = null;
  private soundHooks: HudSoundHooks;
  private readonly onCycleDisplayColumn?: (next: LeaderboardColumnMode) => void;
  private readonly onSelectMiniCameraDriver?: (driverCode: string | null) => void;
  private readonly onTrackFlagClick?: () => void;
  private readonly unsubscribeLogos: () => void;

  constructor(options?: F1LeaderboardHudOptions) {
    this.soundHooks = {...(options?.soundHooks ?? {})};
    this.onCycleDisplayColumn = options?.onCycleDisplayColumn;
    this.onSelectMiniCameraDriver = options?.onSelectMiniCameraDriver;
    this.onTrackFlagClick = options?.onTrackFlagClick;

    this.root = document.createElement('div');
    this.root.className = 'f1-lb-root hidden';
    this.root.setAttribute('data-testid', 'f1-leaderboard-hud');

    // =========================================================================
    // 1. TOP-LEFT OFFICIAL F1 TV TIMING TOWER
    // =========================================================================
    this.towerEl = document.createElement('div');
    this.towerEl.className = 'f1-lb-tower';

    const headerEl = document.createElement('div');
    headerEl.className = 'f1-lb-header';

    this.brandEl = document.createElement('div');
    this.brandEl.className = 'f1-lb-brand';
    this.brandEl.innerHTML = renderBrandHeaderLogoHtml(96, 24, 'race');

    this.sessionBtn = document.createElement('button');
    this.sessionBtn.type = 'button';
    this.sessionBtn.className = 'f1-lb-session-btn';
    this.sessionBtn.title = 'Alternar columna (Interval / Leader / Tyre Age / Gained-Lost)';
    this.sessionBtn.innerHTML = `<span class="f1-lb-lap-prefix">VUELTA</span> <strong class="f1-lb-lap-num">1</strong> <span class="f1-lb-lap-total">/ 58</span>`;
    this.sessionBtn.addEventListener('click', () => {
      if (!this.lastState) return;
      if (!this.lastState.isRaceSession) return;
      const nextCol = cycleRaceDisplayColumn(this.lastState.displayColumn);
      if (this.onCycleDisplayColumn) {
        this.onCycleDisplayColumn(nextCol);
      } else if (this.lastInput) {
        this.setData({...this.lastInput, displayColumn: nextCol});
      }
    });

    // Embedded Official Track Flag Banner (Yellow Flag / FIA Safety Car / Red Flag / Green Flag)
    this.trackFlagEl = document.createElement('div');
    this.trackFlagEl.className = 'f1-lb-flag-banner hidden';
    this.trackFlagEl.setAttribute('data-testid', 'f1-lb-flag-banner');
    if (this.onTrackFlagClick) {
      this.trackFlagEl.addEventListener('click', () => {
        this.onTrackFlagClick?.();
      });
    }

    this.subHeaderEl = document.createElement('div');
    this.subHeaderEl.className = 'f1-lb-col-subheader hidden';

    headerEl.append(this.brandEl, this.sessionBtn, this.trackFlagEl, this.subHeaderEl);

    this.rowsWrapEl = document.createElement('div');
    this.rowsWrapEl.className = 'f1-lb-rows';

    this.elimBarEl = document.createElement('div');
    this.elimBarEl.className = 'f1-lb-elim-bar hidden';
    this.elimBarEl.textContent = 'ZONA DE ELIMINACIÓN';

    this.battleHeaderEl = document.createElement('div');
    this.battleHeaderEl.className = 'f1-lb-battle-header hidden';
    this.battleHeaderEl.setAttribute('data-testid', 'f1-lb-battle-header');

    // Shared PiP Mini-Camera viewport panel (positioned dynamically directly under the active driver header)
    this.miniCamWrapEl = document.createElement('div');
    this.miniCamWrapEl.className = 'f1-lb-minicam-box hidden';
    this.miniCamWrapEl.setAttribute('data-testid', 'f1-lb-minicam-box');

    this.miniCamViewportEl = document.createElement('div');
    this.miniCamViewportEl.className = 'f1-lb-minicam-viewport';

    this.miniCamTagEl = document.createElement('span');
    this.miniCamTagEl.className = 'f1-lb-minicam-tag hidden';

    this.miniCamCloseBtn = document.createElement('button');
    this.miniCamCloseBtn.type = 'button';
    this.miniCamCloseBtn.className = 'f1-lb-minicam-close';
    this.miniCamCloseBtn.title = 'Cerrar mini cámara';
    this.miniCamCloseBtn.setAttribute('aria-label', 'Cerrar mini cámara');
    this.miniCamCloseBtn.textContent = '×';
    this.miniCamCloseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.onSelectMiniCameraDriver) {
        this.onSelectMiniCameraDriver(null);
      } else {
        this.setMiniCamera(null);
      }
    });

    this.miniCamWrapEl.append(
      this.miniCamViewportEl,
      this.miniCamTagEl,
      this.miniCamCloseBtn,
    );

    this.rowsWrapEl.append(this.elimBarEl, this.battleHeaderEl, this.miniCamWrapEl);
    this.towerEl.append(headerEl, this.rowsWrapEl);

    // =========================================================================
    // 2. BOTTOM-LEFT DRIVER SECTOR TIMING CARD
    // =========================================================================
    this.sectorCardEl = document.createElement('div');
    this.sectorCardEl.className = 'f1-sector-card';
    this.sectorCardEl.setAttribute('data-testid', 'f1-sector-card');

    const topRow = document.createElement('div');
    topRow.className = 'f1-sector-top';

    this.sectorPosEl = document.createElement('span');
    this.sectorPosEl.className = 'f1-sector-pos';
    this.sectorPosEl.textContent = '1';

    this.sectorLogoEl = document.createElement('span');
    this.sectorLogoEl.className = 'f1-sector-logo';
    this.sectorLogoEl.innerHTML = renderTeamLogoHtml('liga', 17);

    this.sectorNameEl = document.createElement('span');
    this.sectorNameEl.className = 'f1-sector-name';
    this.sectorNameEl.textContent = '';

    this.sectorTyreEl = document.createElement('span');
    this.sectorTyreEl.className = 'f1-sector-tyre';
    this.sectorTyreEl.textContent = 'S';
    this.sectorTyreEl.style.color = TYRE_COLORS.S;

    topRow.append(this.sectorPosEl, this.sectorLogoEl, this.sectorNameEl, this.sectorTyreEl);

    this.sectorDividerEl = document.createElement('div');
    this.sectorDividerEl.className = 'f1-sector-divider';
    this.sectorDividerEl.style.backgroundColor = F1_TEAMS.redbull.color;

    this.sectorTimerEl = document.createElement('div');
    this.sectorTimerEl.className = 'f1-sector-timer';
    this.sectorTimerEl.textContent = '0.0';

    const barsRow = document.createElement('div');
    barsRow.className = 'f1-sector-bars';
    (['S1', 'S2', 'S3'] as const).forEach((lbl) => {
      const seg = document.createElement('div');
      seg.className = 'f1-sector-seg color-none';
      const labelEl = document.createElement('span');
      labelEl.className = 'f1-sector-seg-label';
      labelEl.textContent = lbl;
      const trackEl = document.createElement('div');
      trackEl.className = 'f1-sector-seg-track';
      const fillEl = document.createElement('div');
      fillEl.className = 'f1-sector-seg-fill';
      trackEl.appendChild(fillEl);
      seg.append(labelEl, trackEl);
      barsRow.appendChild(seg);
      this.sectorSegEls.push({seg, fill: fillEl});
    });

    this.sectorCardEl.append(topRow, this.sectorDividerEl, this.sectorTimerEl, barsRow);
    this.root.append(this.towerEl, this.sectorCardEl);

    this.unsubscribeLogos = subscribeHudLogos(() => {
      const isRace = this.lastState ? this.lastState.isRaceSession : true;
      this.brandEl.innerHTML = isRace
        ? renderBrandHeaderLogoHtml(96, 24, 'race')
        : renderBrandHeaderLogoHtml(134, 40, 'lockup');
      this.lastSectorTeamId = '';
      this.lastTrackFlagKey = '';
      for (const refs of this.rowDomMap.values()) {
        refs.lastTeamId = '';
      }
      if (this.lastInput) {
        this.renderEffectiveInput(true);
      }
    });
  }

  getElement(): HTMLDivElement {
    return this.root;
  }

  isVisible(): boolean {
    return this.visible;
  }

  getLastState(): NormalizedLeaderboardState | null {
    return this.lastState;
  }

  setSoundHooks(hooks: HudSoundHooks): void {
    this.soundHooks = {...this.soundHooks, ...hooks};
  }

  getSoundHooks(): Readonly<HudSoundHooks> {
    return {...this.soundHooks};
  }

  setVisible(visible: boolean): void {
    const changed = this.visible !== visible;
    this.visible = visible;
    this.root.classList.toggle('hidden', !visible);
    if (changed) {
      if (visible && this.soundHooks.start !== undefined) {
        hudAudio.playSlot(this.soundHooks.start);
      } else if (!visible && this.soundHooks.end !== undefined) {
        hudAudio.playSlot(this.soundHooks.end);
      }
    }
  }

  /**
   * Pure data-driven render entry point: feeds an entire race/session snapshot
   * into the Leaderboard tower and bottom-left Sector Card.
   */
  setData(input: LeaderboardInput, instant = false): NormalizedLeaderboardState {
    this.lastInput = input;
    return this.renderEffectiveInput(instant);
  }

  /**
   * Sets or clears the official embedded Track Flag banner (`yellow_flag`, `safety_car`,
   * `vsc`, `safety_car_ending`, `red_flag`, `green_flag`, or `null` / `{type: 'none'}`).
   */
  setTrackFlag(flag: LeaderboardTrackFlagInput | null): NormalizedLeaderboardState | null {
    this.trackFlagOverride = flag;
    if (!this.lastInput) return null;
    return this.renderEffectiveInput(false);
  }

  /**
   * Sets or clears the active "BATTLE FOR XTH" expanded section without needing to resend the whole grid.
   */
  setBattle(battle: LeaderboardBattleInput | null): NormalizedLeaderboardState | null {
    this.battleOverride = battle;
    if (!this.lastInput) return null;
    return this.renderEffectiveInput(false);
  }

  /**
   * Opens, updates, or closes the embedded Picture-in-Picture mini camera on any driver row.
   */
  setMiniCamera(miniCamera: LeaderboardMiniCameraInput | null): NormalizedLeaderboardState | null {
    this.miniCamOverride = miniCamera;
    if (!this.lastInput) {
      this.syncMiniCameraMedia(miniCamera);
      return null;
    }
    return this.renderEffectiveInput(false);
  }

  getMiniCameraDriverCode(): string | null {
    return this.lastState?.miniCameraDriverCode ?? null;
  }

  /**
   * Convenience helper to update only the bottom-left Sector Card at 60 FPS.
   */
  /** Tarjeta de sectores sola (para ponerla en su propio lugar de la pantalla, aparte de la torre). */
  getSectorElement(): HTMLDivElement {
    return this.sectorCardEl;
  }

  setSectorTiming(timing: DriverSectorTimingInput | null): void {
    this.renderSectorCard(timing);
  }

  private renderEffectiveInput(instant: boolean): NormalizedLeaderboardState {
    const base = this.lastInput!;
    const effectiveFlag =
      this.trackFlagOverride !== undefined ? this.trackFlagOverride : base.trackFlag ?? null;
    const effectiveBattle =
      this.battleOverride !== undefined ? this.battleOverride : base.battle ?? null;
    const effectiveMiniCam =
      this.miniCamOverride !== undefined ? this.miniCamOverride : base.miniCamera ?? null;
    const merged: LeaderboardInput = {
      ...base,
      trackFlag: effectiveFlag,
      battle: effectiveBattle,
      miniCamera: effectiveMiniCam,
    };
    const state = normalizeLeaderboardInput(merged);
    this.renderState(state, effectiveMiniCam, instant);
    return state;
  }

  /**
   * Re-triggers the broadcast entrance animation on the active Track Flag banner.
   */
  replayFlagAnimation(): void {
    if (this.trackFlagEl.classList.contains('hidden')) return;
    this.trackFlagEl.classList.remove('is-flag-enter', 'is-sector-flip');
    void this.trackFlagEl.offsetWidth;
    this.trackFlagEl.classList.add('is-flag-enter');
  }

  private renderTrackFlagBanner(flag: NormalizedLeaderboardTrackFlag): void {
    const key = `${flag.type}|${flag.primaryText}|${flag.secondaryText}|${flag.endingBanner}`;
    if (key === this.lastTrackFlagKey) return;
    const prevType = this.lastTrackFlagKey.split('|')[0] || 'none';
    const wasActive = this.lastTrackFlagKey !== '' && !this.lastTrackFlagKey.startsWith('none|');
    const isSameYellowSectorSwap = prevType === 'yellow_flag' && flag.type === 'yellow_flag';
    this.lastTrackFlagKey = key;

    this.towerEl.classList.remove('flag-yellow', 'flag-red', 'flag-green');

    if (!flag.active) {
      this.trackFlagEl.className = 'f1-lb-flag-banner hidden';
      this.trackFlagEl.innerHTML = '';
      return;
    }

    if (flag.borderTone !== 'none') {
      this.towerEl.classList.add(`flag-${flag.borderTone}`);
    }

    const clickableCls = this.onTrackFlagClick && flag.type === 'yellow_flag' ? ' is-clickable' : '';

    if (flag.type === 'yellow_flag') {
      this.trackFlagEl.className = `f1-lb-flag-banner is-yellow-flag${clickableCls}`;
      this.trackFlagEl.title = this.onTrackFlagClick
        ? 'Clic para cambiar sector de Yellow Flag (S1 / S2 / S3 / Hazard)'
        : '';
      this.trackFlagEl.innerHTML = `
        <div class="f1-lb-flag-yf-top">${escapeAttr(flag.primaryText)}</div>
        <div class="f1-lb-flag-yf-bot">
          <span class="f1-lb-flag-yf-icon">${getCrossedFlagsSvg(20, 12, '#0a0d12')}</span>
          <span class="f1-lb-flag-yf-sub">${escapeAttr(flag.secondaryText)}</span>
        </div>`;
    } else if (
      flag.type === 'safety_car' ||
      flag.type === 'vsc' ||
      flag.type === 'safety_car_ending'
    ) {
      this.trackFlagEl.title = '';
      this.trackFlagEl.className = `f1-lb-flag-banner is-safety-car${flag.type === 'vsc' ? ' is-vsc' : ''}`;
      this.trackFlagEl.innerHTML = `
        <div class="f1-lb-flag-sc-main">
          <span class="f1-lb-flag-sc-fia">${renderFiaLogoHtml(42, 29, 'dark')}</span>
          <div class="f1-lb-flag-sc-text">
            <span class="f1-lb-flag-sc-l1">${escapeAttr(flag.primaryText)}</span>
            <span class="f1-lb-flag-sc-l2">${escapeAttr(flag.secondaryText)}</span>
          </div>
        </div>
        ${flag.endingBanner ? `<div class="f1-lb-flag-sc-ending">TERMINA</div>` : ''}`;
    } else if (flag.type === 'red_flag') {
      this.trackFlagEl.title = '';
      this.trackFlagEl.className = 'f1-lb-flag-banner is-red-flag';
      const parts = flag.secondaryText.split(/\s+/);
      const l1 = parts.length > 1 ? parts[0] : '';
      const l2 = parts.length > 1 ? parts.slice(1).join(' ') : flag.secondaryText;
      this.trackFlagEl.innerHTML = `
        <div class="f1-lb-flag-rf-top">${escapeAttr(flag.primaryText)}</div>
        <div class="f1-lb-flag-rf-bot">
          ${l1 ? `<span class="f1-lb-flag-rf-sub1">${escapeAttr(l1)}</span>` : ''}
          <span class="f1-lb-flag-rf-sub2">${escapeAttr(l2)}</span>
        </div>`;
    } else if (flag.type === 'green_flag') {
      this.trackFlagEl.title = '';
      this.trackFlagEl.className = 'f1-lb-flag-banner is-green-flag';
      this.trackFlagEl.innerHTML = `
        <div class="f1-lb-flag-gf-top">${escapeAttr(flag.primaryText)}</div>
        <div class="f1-lb-flag-gf-bot">${escapeAttr(flag.secondaryText)}</div>`;
    }

    // Trigger crisp broadcast kinetic reveal or sector-flip pulse
    void this.trackFlagEl.offsetWidth;
    this.trackFlagEl.classList.add(isSameYellowSectorSwap ? 'is-sector-flip' : 'is-flag-enter');

    if (!wasActive && this.visible && this.soundHooks.alert !== undefined) {
      hudAudio.playSlot(this.soundHooks.alert, 'flag_alert');
    }
  }

  private renderState(
    state: NormalizedLeaderboardState,
    miniCamera: LeaderboardMiniCameraInput | null,
    instant: boolean,
  ): void {
    const sessionChanged =
      this.lastState !== null && this.lastState.sessionType !== state.sessionType;
    const prevBattleKey = this.lastState?.battle
      ? `${this.lastState.battle.startIndex}:${this.lastState.battle.driverCodes.join(',')}`
      : '';
    const nextBattleKey = state.battle
      ? `${state.battle.startIndex}:${state.battle.driverCodes.join(',')}`
      : '';
    const prevMiniCamCode = this.lastState?.miniCameraDriverCode ?? '';
    const nextMiniCamCode = state.miniCameraDriverCode ?? '';
    const prevHasSectors = this.lastState?.rows.some((r) => Boolean(r.miniSectors)) ?? false;
    const nextHasSectors = state.rows.some((r) => Boolean(r.miniSectors));
    const structuralChanged =
      this.lastState !== null &&
      (sessionChanged ||
        prevBattleKey !== nextBattleKey ||
        prevMiniCamCode !== nextMiniCamCode ||
        prevHasSectors !== nextHasSectors);
    this.lastState = state;

    const headerKey = `${state.isRaceSession}|${state.headerPrimary}|${state.headerLapBold}|${state.headerLapSuffix}`;
    if (headerKey !== this.lastHeaderKey) {
      this.lastHeaderKey = headerKey;
      this.brandEl.innerHTML = state.isRaceSession
        ? renderBrandHeaderLogoHtml(96, 24, 'race')
        : renderBrandHeaderLogoHtml(134, 40, 'lockup');
      if (state.isRaceSession) {
        this.sessionBtn.innerHTML = `<span class="f1-lb-lap-prefix">${escapeAttr(state.headerPrimary)}</span> <strong class="f1-lb-lap-num">${escapeAttr(state.headerLapBold)}</strong> <span class="f1-lb-lap-total">${escapeAttr(state.headerLapSuffix)}</span>`;
        this.sessionBtn.classList.remove('is-quali');
      } else {
        this.sessionBtn.innerHTML = `<span class="f1-lb-quali-tag">${escapeAttr(state.headerPrimary)}</span> <strong class="f1-lb-quali-clock">${escapeAttr(state.headerLapBold)}</strong>`;
        this.sessionBtn.classList.add('is-quali');
      }
    }

    this.renderTrackFlagBanner(state.trackFlag);

    if (state.columnSubHeader) {
      this.subHeaderEl.textContent = state.columnSubHeader;
      this.subHeaderEl.classList.remove('hidden');
    } else {
      this.subHeaderEl.classList.add('hidden');
    }

    if (instant || structuralChanged) {
      this.rowsWrapEl.classList.add('no-anim');
    }

    const activeCodes = new Set<string>();
    const cutoff =
      !state.isRaceSession && state.eliminationCutoff !== null ? state.eliminationCutoff : null;
    const hasElimBar = cutoff !== null && state.rows.length > cutoff;
    const battle = state.battle;

    // Hide battle header by default; placed dynamically at the exact cumulative Y above `battle.startIndex`
    if (battle) {
      this.battleHeaderEl.classList.remove('hidden');
      this.battleHeaderEl.innerHTML = `${escapeAttr(battle.headerOrdinalPrefix)}<sup class="f1-lb-battle-ord">${escapeAttr(battle.headerOrdinalSuffix)}</sup>`;
    } else {
      this.battleHeaderEl.classList.add('hidden');
    }

    let cursorY = 0;
    let miniCamViewportY: number | null = null;

    for (let i = 0; i < state.rows.length; i++) {
      if (hasElimBar && cutoff !== null && i === cutoff) {
        this.elimBarEl.classList.remove('hidden');
        this.elimBarEl.style.transform = `translate3d(0, ${cursorY}px, 0)`;
        cursorY += ELIM_BAR_HEIGHT_PX;
      }

      if (battle && i === battle.startIndex) {
        this.battleHeaderEl.style.transform = `translate3d(0, ${cursorY}px, 0)`;
        cursorY += BATTLE_HEADER_HEIGHT_PX;
      }

      const row = state.rows[i];
      activeCodes.add(row.code);
      let refs = this.rowDomMap.get(row.code);
      if (!refs) {
        refs = this.createRowDom(row.code);
        this.rowDomMap.set(row.code, refs);
        this.rowsWrapEl.appendChild(refs.el);
      }

      const showMiniSectors =
        Boolean(row.miniSectors) && !row.inBattle && !row.hasMiniCamera && !row.retired;

      refs.el.style.transform = `translate3d(0, ${cursorY}px, 0)`;
      this.updateRowDom(
        refs,
        row,
        cutoff,
        state.displayColumn === 'tyre_age',
        state.displayColumn === 'gained_lost',
        showMiniSectors,
      );

      if (row.hasMiniCamera) {
        miniCamViewportY = cursorY + MINICAM_HEADER_HEIGHT_PX;
        cursorY += MINICAM_TOTAL_HEIGHT_PX;
      } else if (row.inBattle) {
        cursorY += BATTLE_ROW_HEIGHT_PX;
        if (row.battleGapAfterText) {
          cursorY += BATTLE_GAP_BAR_HEIGHT_PX;
        }
      } else {
        cursorY += ROW_HEIGHT_PX + (showMiniSectors ? ROW_MINISECTOR_EXTRA_PX : 0);
      }
    }

    if (!hasElimBar) {
      this.elimBarEl.classList.add('hidden');
    }

    this.rowsWrapEl.style.height = `${cursorY}px`;

    // Position & mount embedded Picture-in-Picture Mini-Camera
    if (miniCamViewportY !== null && miniCamera) {
      this.miniCamWrapEl.classList.remove('hidden');
      this.miniCamWrapEl.style.transform = `translate3d(0, ${miniCamViewportY}px, 0)`;
      this.syncMiniCameraMedia(miniCamera);
    } else {
      this.miniCamWrapEl.classList.add('hidden');
      this.syncMiniCameraMedia(null);
    }

    for (const [code, refs] of this.rowDomMap.entries()) {
      if (!activeCodes.has(code)) {
        refs.el.remove();
        this.rowDomMap.delete(code);
      }
    }

    if (instant || structuralChanged) {
      void this.rowsWrapEl.offsetHeight;
      this.rowsWrapEl.classList.remove('no-anim');
    }

    if (
      state.fastestLapFlashCode &&
      state.fastestLapFlashCode !== this.lastFlashCode &&
      this.visible &&
      this.soundHooks.alert !== undefined
    ) {
      hudAudio.playSlot(this.soundHooks.alert);
    }
    this.lastFlashCode = state.fastestLapFlashCode;

    this.renderSectorCard(state.sectorTiming);
  }

  private syncMiniCameraMedia(miniCamera: LeaderboardMiniCameraInput | null): void {
    if (!miniCamera) {
      if (this.mountedMediaEl) {
        if (this.mountedMediaEl.tagName === 'VIDEO') {
          const vid = this.mountedMediaEl as HTMLVideoElement;
          vid.pause();
          vid.srcObject = null;
        }
        this.mountedMediaEl.remove();
        this.mountedMediaEl = null;
      }
      this.activeMiniCamMediaKey = '';
      this.miniCamTagEl.classList.add('hidden');
      return;
    }

    let label = (miniCamera.label ?? '').trim().toUpperCase();
    if (!label && miniCamera.opponentCode) {
      const opp = miniCamera.opponentCode.trim().toUpperCase().slice(0, 3);
      const gapPart =
        miniCamera.gapSec !== undefined &&
        miniCamera.gapSec !== null &&
        Number.isFinite(miniCamera.gapSec)
          ? ` +${Math.max(0, miniCamera.gapSec).toFixed(2)}S`
          : '';
      label = `VS ${opp}${gapPart}`;
    }

    if (label) {
      this.miniCamTagEl.textContent = label;
      this.miniCamTagEl.classList.remove('hidden');
    } else {
      this.miniCamTagEl.classList.add('hidden');
    }

    // Build deterministic key so live <canvas> or active <video> isn't torn down every frame
    let nextKey = 'empty';
    if (miniCamera.canvas) {
      nextKey = 'canvas';
    } else if (miniCamera.stream) {
      nextKey = `stream:${miniCamera.stream.id}`;
    } else if (miniCamera.videoUrl) {
      nextKey = `video:${miniCamera.videoUrl}`;
    } else if (miniCamera.imageUrl) {
      nextKey = `img:${miniCamera.imageUrl}`;
    }

    if (nextKey === this.activeMiniCamMediaKey) {
      if (miniCamera.canvas && this.mountedMediaEl !== miniCamera.canvas) {
        // Different canvas instance passed -> swap cleanly
      } else {
        return;
      }
    }

    // Tear down prior media element cleanly
    if (this.mountedMediaEl) {
      if (this.mountedMediaEl.tagName === 'VIDEO') {
        const vid = this.mountedMediaEl as HTMLVideoElement;
        vid.pause();
        vid.srcObject = null;
      }
      this.mountedMediaEl.remove();
      this.mountedMediaEl = null;
    }
    this.activeMiniCamMediaKey = nextKey;

    if (miniCamera.canvas) {
      miniCamera.canvas.classList.add('f1-lb-minicam-media');
      this.miniCamViewportEl.appendChild(miniCamera.canvas);
      this.mountedMediaEl = miniCamera.canvas;
    } else if (miniCamera.stream) {
      const vid = document.createElement('video');
      vid.className = 'f1-lb-minicam-media';
      vid.muted = true;
      vid.autoplay = true;
      vid.playsInline = true;
      vid.srcObject = miniCamera.stream;
      void vid.play().catch(() => {});
      this.miniCamViewportEl.appendChild(vid);
      this.mountedMediaEl = vid;
    } else if (miniCamera.videoUrl) {
      const vid = document.createElement('video');
      vid.className = 'f1-lb-minicam-media';
      vid.muted = true;
      vid.loop = true;
      vid.autoplay = true;
      vid.playsInline = true;
      vid.src = miniCamera.videoUrl;
      void vid.play().catch(() => {});
      this.miniCamViewportEl.appendChild(vid);
      this.mountedMediaEl = vid;
    } else if (miniCamera.imageUrl) {
      const img = document.createElement('img');
      img.className = 'f1-lb-minicam-media';
      img.src = miniCamera.imageUrl;
      img.alt = `${miniCamera.driverCode} Mini Camera`;
      img.setAttribute('referrerpolicy', 'no-referrer');
      this.miniCamViewportEl.appendChild(img);
      this.mountedMediaEl = img;
    } else {
      const placeholder = document.createElement('div');
      placeholder.className = 'f1-lb-minicam-placeholder';
      placeholder.textContent = 'EN VIVO';
      this.miniCamViewportEl.appendChild(placeholder);
      this.mountedMediaEl = placeholder;
    }
  }

  private createRowDom(code: string): RowDomRefs {
    const el = document.createElement('div');
    el.className = 'f1-lb-row';
    el.dataset.driver = code;

    const mainLineEl = document.createElement('div');
    mainLineEl.className = 'f1-lb-row-line';

    const posWrapEl = document.createElement('span');
    posWrapEl.className = 'f1-lb-pos';

    const arrowUpEl = document.createElement('span');
    arrowUpEl.className = 'f1-lb-arrow up';
    arrowUpEl.innerHTML = `<svg viewBox="0 0 8 5" width="7" height="4" fill="none"><path d="M4 0L8 5H0L4 0Z" fill="#22c55e"/></svg>`;

    const posNumEl = document.createElement('span');
    posNumEl.className = 'f1-lb-pos-num';

    const arrowDownEl = document.createElement('span');
    arrowDownEl.className = 'f1-lb-arrow down';
    arrowDownEl.innerHTML = `<svg viewBox="0 0 8 5" width="7" height="4" fill="none"><path d="M4 5L0 0H8L4 5Z" fill="#ef4444"/></svg>`;

    posWrapEl.append(arrowUpEl, posNumEl, arrowDownEl);

    const logoEl = document.createElement('span');
    logoEl.className = 'f1-lb-logo';

    const codeEl = document.createElement('span');
    codeEl.className = 'f1-lb-code';
    codeEl.textContent = code;

    const valEl = document.createElement('span');
    valEl.className = 'f1-lb-val';

    const tyreEl = document.createElement('span');
    tyreEl.className = 'f1-lb-tyre';

    const statusEl = document.createElement('span');
    statusEl.className = 'f1-lb-status';

    const flashEl = document.createElement('div');
    flashEl.className = 'f1-lb-fl-flash hidden';
    flashEl.innerHTML = `<span class="f1-lb-fl-flash-text">VUELTA RÁPIDA</span>`;

    mainLineEl.append(posWrapEl, logoEl, codeEl, valEl, tyreEl, statusEl, flashEl);

    const miniSectorsEl = document.createElement('div');
    miniSectorsEl.className = 'f1-lb-minisectors hidden';
    const ms1 = document.createElement('span');
    const ms2 = document.createElement('span');
    const ms3 = document.createElement('span');
    ms1.className = 'f1-lb-ms seg-none';
    ms2.className = 'f1-lb-ms seg-none';
    ms3.className = 'f1-lb-ms seg-none';
    miniSectorsEl.append(ms1, ms2, ms3);

    const battleGapEl = document.createElement('div');
    battleGapEl.className = 'f1-lb-battle-gap hidden';

    el.append(mainLineEl, miniSectorsEl, battleGapEl);

    // Optional row click allows toggling mini-camera directly from the tower when wired
    el.addEventListener('click', () => {
      if (!this.onSelectMiniCameraDriver) return;
      const current = this.lastState?.miniCameraDriverCode;
      this.onSelectMiniCameraDriver(current === code ? null : code);
    });

    return {
      el,
      mainLineEl,
      posWrapEl,
      posNumEl,
      arrowUpEl,
      arrowDownEl,
      logoEl,
      codeEl,
      valEl,
      tyreEl,
      statusEl,
      flashEl,
      miniSectorsEl,
      miniSectorSegs: [ms1, ms2, ms3],
      battleGapEl,
      lastTeamId: '',
      lastStatusKey: '',
    };
  }

  private updateRowDom(
    refs: RowDomRefs,
    row: NormalizedLeaderboardRow,
    cutoff: number | null,
    isTyreAge: boolean,
    isGainedLost: boolean,
    showMiniSectors: boolean,
  ): void {
    refs.posNumEl.textContent = String(row.position);
    refs.posWrapEl.classList.toggle('is-p1', row.position === 1 && !row.inBattle && !row.hasMiniCamera);
    refs.posWrapEl.classList.toggle('is-elim', cutoff !== null && row.position > cutoff);
    refs.arrowUpEl.classList.toggle('active', row.positionDelta > 0 && !isGainedLost);
    refs.arrowDownEl.classList.toggle('active', row.positionDelta < 0 && !isGainedLost);

    refs.el.classList.toggle('is-player', row.isPlayer);
    refs.el.classList.toggle('is-retired', row.retired);
    refs.el.classList.toggle('is-fl-flash', row.isFastestLapFlash);
    refs.el.classList.toggle('is-battle', row.inBattle && !row.hasMiniCamera);
    refs.el.classList.toggle('is-minicam', row.hasMiniCamera);
    refs.el.classList.toggle('has-minisectors', showMiniSectors);
    refs.el.classList.toggle('is-clickable', Boolean(this.onSelectMiniCameraDriver));
    refs.el.style.setProperty('--row-team-color', row.teamColor);

    if (refs.lastTeamId !== row.teamId) {
      refs.logoEl.innerHTML = renderTeamLogoHtml(row.teamId, 16);
      refs.lastTeamId = row.teamId;
    }

    // Expanded Battle & Mini-Camera rows show FULL uppercase SURNAME (e.g. VERSTAPPEN, COLAPINTO)
    if (row.hasMiniCamera || row.inBattle) {
      refs.codeEl.textContent = row.fullName;
    } else {
      refs.codeEl.textContent = row.label;
    }

    if (row.inBattle && !row.hasMiniCamera) {
      refs.valEl.textContent = '';
    } else {
      refs.valEl.textContent = row.valueText;
    }
    refs.valEl.classList.toggle('is-header-val', row.valueText === 'Interval' || row.valueText === 'Leader');
    refs.valEl.classList.toggle('is-tyre-age', isTyreAge && !row.retired);
    refs.valEl.classList.toggle('is-gain-up', isGainedLost && row.gainedLostDirection === 'up');
    refs.valEl.classList.toggle('is-gain-down', isGainedLost && row.gainedLostDirection === 'down');

    if (row.showTyre && (!row.inBattle || row.hasMiniCamera)) {
      refs.tyreEl.textContent = row.tyre;
      refs.tyreEl.style.color = TYRE_COLORS[row.tyre] ?? '#f8fafc';
    } else {
      refs.tyreEl.textContent = '';
    }

    // Qualifying/FP 3-sector mini-bar underline (S1 / S2 / S3)
    if (showMiniSectors && row.miniSectors) {
      refs.miniSectorsEl.classList.remove('hidden');
      for (let s = 0; s < 3; s++) {
        refs.miniSectorSegs[s].className = `f1-lb-ms seg-${row.miniSectors[s] ?? 'none'}`;
      }
    } else {
      refs.miniSectorsEl.classList.add('hidden');
    }

    // Expanded dark gap divider strip below a battling car (e.g. '+0.373', '+0.148')
    if (row.inBattle && !row.hasMiniCamera && row.battleGapAfterText) {
      refs.battleGapEl.textContent = row.battleGapAfterText;
      refs.battleGapEl.classList.remove('hidden');
    } else {
      refs.battleGapEl.classList.add('hidden');
    }

    const statusKey =
      row.hasMiniCamera || row.inBattle
        ? 'none'
        : row.hasFastestLap || row.isFastestLapFlash
          ? 'fl'
          : row.warningBadge === 'penalty'
            ? 'warn_pen'
            : row.warningBadge === 'investigation'
              ? 'warn_inv'
              : row.inPit
                ? 'pit'
                : row.finished
                  ? 'fin'
                  : 'none';
    if (refs.lastStatusKey !== statusKey) {
      refs.lastStatusKey = statusKey;
      if (statusKey === 'fl') {
        refs.statusEl.className = 'f1-lb-status badge-fl';
        refs.statusEl.innerHTML = getFastestLapIconSvg(19);
      } else if (statusKey === 'warn_pen') {
        refs.statusEl.className = 'f1-lb-status badge-warn';
        refs.statusEl.innerHTML = getWarningExclamationSvg('penalty', 18);
      } else if (statusKey === 'warn_inv') {
        refs.statusEl.className = 'f1-lb-status badge-warn';
        refs.statusEl.innerHTML = getWarningExclamationSvg('investigation', 18);
      } else if (statusKey === 'pit') {
        refs.statusEl.className = 'f1-lb-status badge-pit';
        refs.statusEl.textContent = 'B';
      } else if (statusKey === 'fin') {
        refs.statusEl.className = 'f1-lb-status badge-fin';
        refs.statusEl.innerHTML = getCheckeredFlagSvg(18);
      } else {
        refs.statusEl.className = 'f1-lb-status';
        refs.statusEl.textContent = '';
      }
    }

    refs.flashEl.classList.toggle('hidden', !row.isFastestLapFlash);
  }

  private renderSectorCard(timing: DriverSectorTimingInput | null): void {
    if (!timing) {
      this.sectorCardEl.classList.add('hidden');
      return;
    }
    this.sectorCardEl.classList.remove('hidden');

    const team = F1_TEAMS[timing.teamId] ?? F1_TEAMS.redbull;
    this.sectorPosEl.textContent = String(Math.max(1, Math.round(timing.position)));
    if (this.lastSectorTeamId !== team.id) {
      this.sectorLogoEl.innerHTML = renderTeamLogoHtml(team.id, 15);
      this.lastSectorTeamId = team.id;
    }
    this.sectorNameEl.textContent = timing.driverName.trim().toUpperCase().slice(0, 14);
    this.sectorTyreEl.textContent = timing.tyre;
    this.sectorTyreEl.style.color = TYRE_COLORS[timing.tyre] ?? '#f8fafc';
    this.sectorDividerEl.style.backgroundColor = team.color;
    this.sectorTimerEl.textContent = formatSectorCardTimer(timing.currentLapTimeSec);

    const activeIdx = Math.max(0, Math.min(2, timing.activeSector - 1));
    const activeProg = Math.max(0.05, Math.min(1, timing.sectorProgress01 ?? 0.5));

    for (let i = 0; i < 3; i++) {
      const color: SectorColor = timing.sectors[i] ?? 'none';
      const {seg, fill} = this.sectorSegEls[i];
      const isCurrent = i === activeIdx && color === 'none';
      seg.className = `f1-sector-seg color-${color}${isCurrent ? ' is-active' : ''}`;
      if (color !== 'none') {
        fill.style.width = '100%';
      } else if (isCurrent) {
        fill.style.width = `${Math.round(activeProg * 100)}%`;
      } else {
        fill.style.width = '0%';
      }
    }
  }

  dispose(): void {
    this.syncMiniCameraMedia(null);
    this.unsubscribeLogos();
    this.root.remove();
  }
}
