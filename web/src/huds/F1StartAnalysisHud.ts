import {escapeAttr, renderTeamLogoHtml, safeColor, subscribeHudLogos} from './f1TeamLogos';
import {hudAudio, type HudSoundHooks} from './hudAudio';
import {
  resolveStartAnalysisState,
  type NormalizedStartAnalysisState,
  type StartAnalysisInput,
} from './startAnalysisMath';

function createMiniCarNoseSvg(teamColor: string): string {
  return `<svg viewBox="0 0 84 22" width="66" height="17" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <!-- Animated speed chevrons >>>> -->
    <g class="f1-start-chevrons" fill="#f59e0b">
      <path d="M2 11 L7 11 L10.5 15 L7 19 L2 19 L5.5 15 Z" opacity="0.32"/>
      <path d="M9 11 L14 11 L17.5 15 L14 19 L9 19 L12.5 15 Z" opacity="0.48"/>
      <path d="M16 11 L21 11 L24.5 15 L21 19 L16 19 L19.5 15 Z" opacity="0.66"/>
      <path d="M23 11 L28 11 L31.5 15 L28 19 L23 19 L26.5 15 Z" opacity="0.84"/>
      <path d="M30 11 L35 11 L38.5 15 L35 19 L30 19 L33.5 15 Z" opacity="1"/>
    </g>
    <!-- Miniature F1 front chassis & nose silhouette in team livery -->
    <path d="M44 17.5 L50 11.5 L62 8.8 L76 11.5 L82 14.5 L82 17.5 Z" fill="${safeColor(teamColor)}"/>
    <path d="M47 13.5 L63 10.5 L75 13 L75 15.5 L47 15.5 Z" fill="rgba(10,12,18,0.45)"/>
    <!-- Front wing -->
    <path d="M74 16.5 L83.5 16.5 L82 18.8 L73 18.8 Z" fill="#e2e8f0"/>
    <!-- Front tyre -->
    <circle cx="62" cy="15.4" r="5.1" fill="#0f1218" stroke="#cbd5e1" stroke-width="1.35"/>
    <circle cx="62" cy="15.4" r="2.2" fill="#334155"/>
    <!-- Rear edge / sidepod -->
    <rect x="42" y="13.8" width="9" height="4.2" rx="1" fill="${safeColor(teamColor)}"/>
  </svg>`;
}

/**
 * Pure Data-Driven Official F1 TV `START ANALYSIS / REACTION TIME` HUD.
 *
 * Recreates the compact vertical lights-out reaction time comparison card:
 * - Thin F1 red accent top stripe
 * - Dark header (`START` / `ANALYSIS`)
 * - Bright amber subheader (`REACTION TIME`)
 * - Driver rows with uppercase surname + team crest + bold italic yellow reaction time (`0.28s`)
 *   + golden speed chevrons `>>>>>` + miniature F1 car nose silhouette in team livery.
 *
 * ZERO dependencies on Three.js, XR Blocks, or game physics.
 */
export class F1StartAnalysisHud {
  private readonly root: HTMLDivElement;
  private readonly cardEl: HTMLDivElement;
  private readonly titleEl: HTMLDivElement;
  private readonly subtitleEl: HTMLDivElement;
  private readonly listEl: HTMLDivElement;

  private visible = false;
  private lastInput: StartAnalysisInput | null = null;
  private lastState: NormalizedStartAnalysisState | null = null;
  private soundHooks: HudSoundHooks;
  private readonly unsubscribeLogos: () => void;

  constructor(options?: {soundHooks?: HudSoundHooks}) {
    this.soundHooks = {...(options?.soundHooks ?? {})};

    this.root = document.createElement('div');
    this.root.className = 'f1-start-root hidden';
    this.root.setAttribute('data-testid', 'f1-start-analysis-hud');

    this.cardEl = document.createElement('div');
    this.cardEl.className = 'f1-start-card';

    const topAccent = document.createElement('div');
    topAccent.className = 'f1-start-accent';

    this.titleEl = document.createElement('div');
    this.titleEl.className = 'f1-start-header';

    this.subtitleEl = document.createElement('div');
    this.subtitleEl.className = 'f1-start-subheader';
    this.subtitleEl.textContent = 'TIEMPO DE REACCIÓN';

    this.listEl = document.createElement('div');
    this.listEl.className = 'f1-start-list';

    this.cardEl.append(topAccent, this.titleEl, this.subtitleEl, this.listEl);
    this.root.appendChild(this.cardEl);

    this.unsubscribeLogos = subscribeHudLogos(() => {
      if (this.lastInput) {
        this.setData(this.lastInput);
      }
    });
  }

  getElement(): HTMLDivElement {
    return this.root;
  }

  isVisible(): boolean {
    return this.visible;
  }

  getLastState(): NormalizedStartAnalysisState | null {
    return this.lastState;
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
          hudAudio.playSlot(this.soundHooks.start, 'start_analysis');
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
   * Feeds driver start reaction data into the HUD.
   */
  setData(input: StartAnalysisInput): NormalizedStartAnalysisState {
    this.lastInput = input;
    const state = resolveStartAnalysisState(input);
    this.lastState = state;

    this.titleEl.innerHTML = `<span class="f1-start-title-l1">${escapeAttr(state.titleLine1)}</span><span class="f1-start-title-l2">${escapeAttr(state.titleLine2)}</span>`;
    this.subtitleEl.textContent = state.subtitle;

    this.listEl.innerHTML = '';
    for (let idx = 0; idx < state.drivers.length; idx++) {
      const driver = state.drivers[idx];
      const row = document.createElement('div');
      row.className = `f1-start-row${driver.isFastestReaction ? ' is-best' : ''}`;
      row.style.setProperty('--row-idx', String(idx));
      row.style.setProperty('--reaction-delay', `${Math.max(0.08, Math.min(0.65, driver.reactionTimeSec)).toFixed(2)}s`);

      const head = document.createElement('div');
      head.className = 'f1-start-row-head';

      const nameEl = document.createElement('span');
      nameEl.className = 'f1-start-driver-name';
      nameEl.textContent = driver.lastName;

      const logoEl = document.createElement('span');
      logoEl.className = 'f1-start-driver-logo';
      logoEl.innerHTML = renderTeamLogoHtml(driver.teamId, 16);

      head.append(nameEl, logoEl);

      const metricRow = document.createElement('div');
      metricRow.className = 'f1-start-row-metric';

      const valEl = document.createElement('span');
      valEl.className = 'f1-start-time';
      const numPart = driver.reactionTimeText.replace(/s$/i, '');
      valEl.innerHTML = `${escapeAttr(numPart)}<span class="f1-start-time-unit">s</span>`;

      const carEl = document.createElement('span');
      carEl.className = 'f1-start-car-graphic';
      carEl.innerHTML = createMiniCarNoseSvg(driver.teamColor);

      metricRow.append(valEl, carEl);
      row.append(head, metricRow);
      this.listEl.appendChild(row);
    }

    return state;
  }

  dispose(): void {
    this.unsubscribeLogos();
    this.root.remove();
  }
}
