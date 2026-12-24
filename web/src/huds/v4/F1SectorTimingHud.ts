import {
  F1_TEAMS,
  renderTeamLogoHtml,
  subscribeHudLogos,
} from '../f1TeamLogos';
import {hudAudio, type HudSoundHooks} from '../hudAudio';
import {attachHudOwnershipPixels} from './hudOwnership';
import {
  formatF1LapTime,
  formatSectorCardTimer,
  formatSectorDelta,
  isQualifyingSession,
  resolveSectorDeltaColor,
  TYRE_COLORS,
  type DriverSectorTimingInput,
  type LeaderboardSessionType,
  type SectorColor,
} from './leaderboardMath';

interface SectorCardDomRefs {
  cardEl: HTMLDivElement;
  posEl: HTMLSpanElement;
  logoEl: HTMLSpanElement;
  nameEl: HTMLSpanElement;
  tyreEl: HTMLSpanElement;
  dividerEl: HTMLDivElement;
  timerEl: HTMLDivElement;
  benchWrapEl: HTMLDivElement;
  benchTimeEl: HTMLDivElement;
  benchDriverEl: HTMLSpanElement | HTMLDivElement;
  segEls: Array<{seg: HTMLDivElement; label: HTMLSpanElement; fill: HTMLDivElement}>;
  lastTeamId: string;
}

export interface F1SectorTimingHudOptions {
  /** Initial session type (sectors only show in Qualifying: `'q1' | 'q2' | 'q3'`). Defaults to `'q1'` if standalone, or pass `'race'` and update via `setSessionType()`. */
  sessionType?: LeaderboardSessionType;
  /** Optional audio hook slots (`start` on show, `end` on hide). */
  soundHooks?: HudSoundHooks;
}

/**
 * Pure Data-Driven Official F1 TV Bottom-Left Multi-Driver Sector Timing HUD.
 * Automatically visible ONLY during Qualifying sessions (`q1 | q2 | q3`).
 * Displays white running lap timer inside active sectors and colored split deltas
 * (`purple` / `green` / `yellow`) immediately on sector completion.
 */
export class F1SectorTimingHud {
  private readonly root: HTMLDivElement;
  private readonly cardPool: SectorCardDomRefs[] = [];
  private visible = false;
  private sessionType: LeaderboardSessionType;
  private latestTimings: DriverSectorTimingInput[] = [];
  private soundHooks: HudSoundHooks;
  private readonly unsubscribeLogos: () => void;
  private readonly cleanupOwnership: () => void;

  constructor(options?: F1SectorTimingHudOptions) {
    this.soundHooks = {...(options?.soundHooks ?? {})};
    this.sessionType = options?.sessionType ?? 'q1';

    this.root = document.createElement('div');
    this.root.className = 'f1v4 f1-sector-tray hidden';
    this.root.setAttribute('data-testid', 'f1-sector-tray');
    this.cleanupOwnership = attachHudOwnershipPixels(this.root, 'sector-timing-hud');

    this.unsubscribeLogos = subscribeHudLogos(() => {
      for (const refs of this.cardPool) {
        refs.lastTeamId = '';
      }
      this.renderCards(this.latestTimings);
    });
  }

  getElement(): HTMLDivElement {
    return this.root;
  }

  isVisible(): boolean {
    return this.visible && isQualifyingSession(this.sessionType) && this.latestTimings.length > 0;
  }

  getSessionType(): LeaderboardSessionType {
    return this.sessionType;
  }

  setSoundHooks(hooks: HudSoundHooks): void {
    this.soundHooks = {...this.soundHooks, ...hooks};
  }

  getSoundHooks(): Readonly<HudSoundHooks> {
    return {...this.soundHooks};
  }

  setSessionType(sessionType: LeaderboardSessionType): void {
    if (this.sessionType === sessionType) return;
    const wasShowing = this.isVisible();
    this.sessionType = sessionType;
    this.syncVisibilityDom(wasShowing);
  }

  setVisible(visible: boolean): void {
    const wasShowing = this.isVisible();
    this.visible = visible;
    this.syncVisibilityDom(wasShowing);
  }

  setSectorTiming(
    timing: DriverSectorTimingInput | DriverSectorTimingInput[] | null,
    sessionType?: LeaderboardSessionType,
  ): void {
    if (sessionType !== undefined) {
      this.sessionType = sessionType;
    }
    if (!timing) {
      this.setSectorTimings([]);
    } else if (Array.isArray(timing)) {
      this.setSectorTimings(timing);
    } else {
      this.setSectorTimings([timing]);
    }
  }

  setSectorTimings(
    timings: DriverSectorTimingInput[] | null,
    sessionType?: LeaderboardSessionType,
  ): void {
    const wasShowing = this.isVisible();
    if (sessionType !== undefined) {
      this.sessionType = sessionType;
    }
    this.latestTimings = timings ? timings.slice(0, 4) : [];
    this.renderCards(this.latestTimings);
    this.syncVisibilityDom(wasShowing);
  }

  setData(
    timings: DriverSectorTimingInput | DriverSectorTimingInput[] | null,
    sessionType?: LeaderboardSessionType,
  ): void {
    this.setSectorTiming(timings, sessionType);
  }

  private syncVisibilityDom(wasShowing: boolean): void {
    const shouldShow =
      this.visible && isQualifyingSession(this.sessionType) && this.latestTimings.length > 0;
    this.root.classList.toggle('hidden', !shouldShow);
    if (wasShowing !== shouldShow) {
      if (shouldShow && this.soundHooks.start !== undefined) {
        hudAudio.playSlot(this.soundHooks.start);
      } else if (!shouldShow && this.soundHooks.end !== undefined) {
        hudAudio.playSlot(this.soundHooks.end);
      }
    }
  }

  private createSectorCardDom(index: number): SectorCardDomRefs {
    const cardEl = document.createElement('div');
    cardEl.className = 'f1-sector-card';
    cardEl.setAttribute('data-testid', index === 0 ? 'f1-sector-card' : `f1-sector-card-${index}`);

    const topRow = document.createElement('div');
    topRow.className = 'f1-sector-top';

    const posEl = document.createElement('span');
    posEl.className = 'f1-sector-pos';
    posEl.textContent = '1';

    const logoEl = document.createElement('span');
    logoEl.className = 'f1-sector-logo';

    const nameEl = document.createElement('span');
    nameEl.className = 'f1-sector-name';

    const tyreEl = document.createElement('span');
    tyreEl.className = 'f1-sector-tyre';

    topRow.append(posEl, logoEl, nameEl, tyreEl);

    const dividerEl = document.createElement('div');
    dividerEl.className = 'f1-sector-divider';

    const splitRow = document.createElement('div');
    splitRow.className = 'f1-sector-split-row';

    const timerEl = document.createElement('div');
    timerEl.className = 'f1-sector-timer';
    timerEl.textContent = '0.0';

    const benchWrapEl = document.createElement('div');
    benchWrapEl.className = 'f1-sector-bench hidden';

    const benchTimeEl = document.createElement('div');
    benchTimeEl.className = 'f1-sector-bench-time';

    const benchDriverEl = document.createElement('div');
    benchDriverEl.className = 'f1-sector-bench-driver';

    benchWrapEl.append(benchTimeEl, benchDriverEl);
    splitRow.append(timerEl, benchWrapEl);

    const barsRow = document.createElement('div');
    barsRow.className = 'f1-sector-bars';
    const segEls: Array<{seg: HTMLDivElement; label: HTMLSpanElement; fill: HTMLDivElement}> = [];

    (['S1', 'S2', 'S3'] as const).forEach((lbl) => {
      const seg = document.createElement('div');
      seg.className = 'f1-sector-seg color-none';
      const label = document.createElement('span');
      label.className = 'f1-sector-seg-label';
      label.textContent = lbl;
      const trackEl = document.createElement('div');
      trackEl.className = 'f1-sector-seg-track';
      const fill = document.createElement('div');
      fill.className = 'f1-sector-seg-fill';
      trackEl.appendChild(fill);
      seg.append(label, trackEl);
      barsRow.appendChild(seg);
      segEls.push({seg, label, fill});
    });

    cardEl.append(topRow, dividerEl, splitRow, barsRow);
    return {
      cardEl,
      posEl,
      logoEl,
      nameEl,
      tyreEl,
      dividerEl,
      timerEl,
      benchWrapEl,
      benchTimeEl,
      benchDriverEl,
      segEls,
      lastTeamId: '',
    };
  }

  private renderCards(timings: DriverSectorTimingInput[]): void {
    const clean = timings.slice(0, 4);
    if (clean.length === 0) {
      for (const refs of this.cardPool) {
        refs.cardEl.classList.add('hidden');
      }
      return;
    }

    while (this.cardPool.length < clean.length) {
      const cardRefs = this.createSectorCardDom(this.cardPool.length);
      this.cardPool.push(cardRefs);
      this.root.appendChild(cardRefs.cardEl);
    }

    for (let c = 0; c < this.cardPool.length; c++) {
      const refs = this.cardPool[c];
      if (c >= clean.length) {
        refs.cardEl.classList.add('hidden');
        continue;
      }
      refs.cardEl.classList.remove('hidden');
      const timing = clean[c];
      const team = F1_TEAMS[timing.teamId] ?? F1_TEAMS.redbull;

      refs.posEl.textContent = String(Math.max(1, Math.round(timing.position)));
      if (refs.lastTeamId !== team.id) {
        refs.logoEl.innerHTML = renderTeamLogoHtml(team.id, 15);
        refs.lastTeamId = team.id;
      }
      refs.nameEl.textContent = timing.driverName.trim().toUpperCase().slice(0, 14);
      refs.tyreEl.textContent = timing.tyre;
      refs.tyreEl.style.color = TYRE_COLORS[timing.tyre] ?? '#f8fafc';
      refs.dividerEl.style.backgroundColor = team.color;

      const deltaColor = resolveSectorDeltaColor(timing);
      const showDelta =
        timing.deltaSec !== undefined &&
        timing.deltaSec !== null &&
        Number.isFinite(timing.deltaSec) &&
        deltaColor !== 'none';

      if (showDelta && timing.deltaSec !== undefined && timing.deltaSec !== null) {
        refs.timerEl.textContent = formatSectorDelta(timing.deltaSec);
        refs.timerEl.className = `f1-sector-timer is-delta delta-${deltaColor}`;
      } else {
        refs.timerEl.textContent = formatSectorCardTimer(timing.currentLapTimeSec);
        refs.timerEl.className = 'f1-sector-timer';
      }

      if (
        timing.benchmarkTimeSec !== undefined &&
        timing.benchmarkTimeSec !== null &&
        Number.isFinite(timing.benchmarkTimeSec) &&
        timing.benchmarkTimeSec > 0
      ) {
        refs.benchWrapEl.classList.remove('hidden');
        refs.benchTimeEl.textContent = formatF1LapTime(timing.benchmarkTimeSec);
        refs.benchDriverEl.textContent = (timing.benchmarkDriverName || '')
          .trim()
          .toUpperCase()
          .slice(0, 14);
      } else {
        refs.benchWrapEl.classList.add('hidden');
      }

      const activeIdx = Math.max(0, Math.min(2, timing.activeSector - 1));
      const activeProg = Math.max(0.05, Math.min(1, timing.sectorProgress01 ?? 0.5));

      for (let i = 0; i < 3; i++) {
        const color: SectorColor = timing.sectors[i] ?? 'none';
        const {seg, label, fill} = refs.segEls[i];
        const isCurrent = i === activeIdx && color === 'none';
        seg.className = `f1-sector-seg color-${color}${isCurrent ? ' is-active' : ''}`;
        label.textContent = showDelta && i === activeIdx ? `SECTOR ${i + 1}` : `S${i + 1}`;
        if (color !== 'none') {
          fill.style.width = '100%';
        } else if (isCurrent) {
          fill.style.width = `${Math.round(activeProg * 100)}%`;
        } else {
          fill.style.width = '0%';
        }
      }
    }
  }

  dispose(): void {
    this.soundHooks = {};
    this.unsubscribeLogos();
    this.cleanupOwnership();
    this.root.remove();
  }
}
