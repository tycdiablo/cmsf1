import {
  F1_TEAMS,
  getCheckeredFlagSvg,
  getFastestLapIconSvg,
  renderBrandHeaderLogoHtml,
  renderTeamLogoHtml,
  subscribeHudLogos,
} from './f1TeamLogos';
import {hudAudio, type HudSoundHooks} from './hudAudio';
import {
  cycleRaceDisplayColumn,
  formatSectorCardTimer,
  normalizeLeaderboardInput,
  TYRE_COLORS,
  type DriverSectorTimingInput,
  type LeaderboardColumnMode,
  type LeaderboardInput,
  type NormalizedLeaderboardRow,
  type NormalizedLeaderboardState,
  type SectorColor,
} from './leaderboardMath';

const ROW_HEIGHT_PX = 21;
const ELIM_BAR_HEIGHT_PX = 20;

interface RowDomRefs {
  el: HTMLDivElement;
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
  lastTeamId: string;
  lastStatusKey: string;
}

export interface F1LeaderboardHudOptions {
  /** Called when the user clicks the LAP / column header during a race (cycles Interval -> Leader -> Tyre Age). */
  onCycleDisplayColumn?: (nextColumn: LeaderboardColumnMode) => void;
  /** Optional audio hook slots (`start` on show, `end` on hide, `alert` on fastest lap flash). */
  soundHooks?: HudSoundHooks;
}

/**
 * Pure Data-Driven Official F1 TV Broadcast Timing Tower + Bottom-Left Driver Sector Card.
 *
 * - NEVER simulates positions or invents lap times internally.
 * - Callers supply live `LeaderboardInput` via `setData(input)`.
 * - Clicking `LAP X / Y` ONLY cycles the race data column (`Interval` / `Leader` /
 *   `TYRE AGE (LAPS)`) — it NEVER switches Race into Q1.
 * - Supports runtime brand & team logo overrides via `setCustomHudLogos()`.
 * - Exposes configurable `soundHooks` (`start`, `end`, `alert`).
 */
export class F1LeaderboardHud {
  private readonly root: HTMLDivElement;
  private readonly towerEl: HTMLDivElement;
  private readonly brandEl: HTMLDivElement;
  private readonly sessionBtn: HTMLButtonElement;
  private readonly subHeaderEl: HTMLDivElement;
  private readonly rowsWrapEl: HTMLDivElement;
  private readonly elimBarEl: HTMLDivElement;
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
  private lastSectorTeamId = '';
  private soundHooks: HudSoundHooks;
  private readonly onCycleDisplayColumn?: (next: LeaderboardColumnMode) => void;
  private readonly unsubscribeLogos: () => void;

  constructor(options?: F1LeaderboardHudOptions) {
    this.soundHooks = {...(options?.soundHooks ?? {})};
    this.onCycleDisplayColumn = options?.onCycleDisplayColumn;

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
    this.sessionBtn.title = 'Alternar vista de columna (Interval / Leader / Tyre Age)';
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

    this.subHeaderEl = document.createElement('div');
    this.subHeaderEl.className = 'f1-lb-col-subheader hidden';

    headerEl.append(this.brandEl, this.sessionBtn, this.subHeaderEl);

    this.rowsWrapEl = document.createElement('div');
    this.rowsWrapEl.className = 'f1-lb-rows';

    this.elimBarEl = document.createElement('div');
    this.elimBarEl.className = 'f1-lb-elim-bar hidden';
    this.elimBarEl.textContent = 'ZONA DE ELIMINACIÓN';
    this.rowsWrapEl.appendChild(this.elimBarEl);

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
      for (const refs of this.rowDomMap.values()) {
        refs.lastTeamId = '';
      }
      if (this.lastInput) {
        this.renderState(normalizeLeaderboardInput(this.lastInput), true);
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
    const state = normalizeLeaderboardInput(input);
    this.renderState(state, instant);
    return state;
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

  private renderState(state: NormalizedLeaderboardState, instant: boolean): void {
    const sessionChanged =
      this.lastState !== null && this.lastState.sessionType !== state.sessionType;
    this.lastState = state;

    const headerKey = `${state.isRaceSession}|${state.headerPrimary}|${state.headerLapBold}|${state.headerLapSuffix}`;
    if (headerKey !== this.lastHeaderKey) {
      this.lastHeaderKey = headerKey;
      this.brandEl.innerHTML = state.isRaceSession
        ? renderBrandHeaderLogoHtml(96, 24, 'race')
        : renderBrandHeaderLogoHtml(134, 40, 'lockup');
      if (state.isRaceSession) {
        this.sessionBtn.innerHTML = `<span class="f1-lb-lap-prefix">${state.headerPrimary}</span> <strong class="f1-lb-lap-num">${state.headerLapBold}</strong> <span class="f1-lb-lap-total">${state.headerLapSuffix}</span>`;
        this.sessionBtn.classList.remove('is-quali');
      } else {
        this.sessionBtn.innerHTML = `<span class="f1-lb-quali-tag">${state.headerPrimary}</span> <strong class="f1-lb-quali-clock">${state.headerLapBold}</strong>`;
        this.sessionBtn.classList.add('is-quali');
      }
    }

    if (state.columnSubHeader) {
      this.subHeaderEl.textContent = state.columnSubHeader;
      this.subHeaderEl.classList.remove('hidden');
    } else {
      this.subHeaderEl.classList.add('hidden');
    }

    if (instant || sessionChanged) {
      this.rowsWrapEl.classList.add('no-anim');
    }

    const activeCodes = new Set<string>();
    const cutoff =
      !state.isRaceSession && state.eliminationCutoff !== null ? state.eliminationCutoff : null;
    const hasElimBar = cutoff !== null && state.rows.length > cutoff;
    const totalHeight =
      state.rows.length * ROW_HEIGHT_PX + (hasElimBar ? ELIM_BAR_HEIGHT_PX : 0);
    this.rowsWrapEl.style.height = `${totalHeight}px`;

    if (hasElimBar && cutoff !== null) {
      this.elimBarEl.classList.remove('hidden');
      this.elimBarEl.style.transform = `translate3d(0, ${cutoff * ROW_HEIGHT_PX}px, 0)`;
    } else {
      this.elimBarEl.classList.add('hidden');
    }

    for (let i = 0; i < state.rows.length; i++) {
      const row = state.rows[i];
      activeCodes.add(row.code);
      let refs = this.rowDomMap.get(row.code);
      if (!refs) {
        refs = this.createRowDom(row.code);
        this.rowDomMap.set(row.code, refs);
        this.rowsWrapEl.appendChild(refs.el);
      }

      const yOffset =
        i * ROW_HEIGHT_PX + (hasElimBar && cutoff !== null && i >= cutoff ? ELIM_BAR_HEIGHT_PX : 0);
      refs.el.style.transform = `translate3d(0, ${yOffset}px, 0)`;
      this.updateRowDom(refs, row, cutoff, state.displayColumn === 'tyre_age');
    }

    for (const [code, refs] of this.rowDomMap.entries()) {
      if (!activeCodes.has(code)) {
        refs.el.remove();
        this.rowDomMap.delete(code);
      }
    }

    if (instant || sessionChanged) {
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

  private createRowDom(code: string): RowDomRefs {
    const el = document.createElement('div');
    el.className = 'f1-lb-row';
    el.dataset.driver = code;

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

    el.append(posWrapEl, logoEl, codeEl, valEl, tyreEl, statusEl, flashEl);

    return {
      el,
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
      lastTeamId: '',
      lastStatusKey: '',
    };
  }

  private updateRowDom(
    refs: RowDomRefs,
    row: NormalizedLeaderboardRow,
    cutoff: number | null,
    isTyreAge: boolean,
  ): void {
    refs.posNumEl.textContent = String(row.position);
    refs.posWrapEl.classList.toggle('is-p1', row.position === 1);
    refs.posWrapEl.classList.toggle('is-elim', cutoff !== null && row.position > cutoff);
    refs.arrowUpEl.classList.toggle('active', row.positionDelta > 0);
    refs.arrowDownEl.classList.toggle('active', row.positionDelta < 0);

    refs.el.classList.toggle('is-player', row.isPlayer);
    refs.el.classList.toggle('is-retired', row.retired);
    refs.el.classList.toggle('is-fl-flash', row.isFastestLapFlash);
    refs.el.style.setProperty('--row-team-color', row.teamColor);

    if (refs.lastTeamId !== row.teamId) {
      refs.logoEl.innerHTML = renderTeamLogoHtml(row.teamId, 16);
      refs.lastTeamId = row.teamId;
    }

    refs.codeEl.textContent = row.label;
    refs.valEl.textContent = row.valueText;
    refs.valEl.classList.toggle('is-header-val', row.valueText === 'Interval' || row.valueText === 'Leader');
    refs.valEl.classList.toggle('is-tyre-age', isTyreAge && !row.retired);

    if (row.showTyre) {
      refs.tyreEl.textContent = row.tyre;
      refs.tyreEl.style.color = TYRE_COLORS[row.tyre] ?? '#f8fafc';
    } else {
      refs.tyreEl.textContent = '';
    }

    const statusKey =
      row.hasFastestLap || row.isFastestLapFlash
        ? 'fl'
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
    this.unsubscribeLogos();
    this.root.remove();
  }
}
