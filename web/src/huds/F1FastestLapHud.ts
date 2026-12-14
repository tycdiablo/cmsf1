import {
  F1_TEAMS,
  renderTeamLogoHtml,
  subscribeHudLogos,
  type F1TeamId,
} from './f1TeamLogos';
import {hudAudio, type HudSoundHooks} from './hudAudio';
import {formatF1LapTime} from './leaderboardMath';

/**
 * Pure external input contract for `F1FastestLapHud`.
 * Modeled directly on the official F1 TV Broadcast glowing magenta speed-slash
 * Fastest Lap lower-third banner (`FASTEST LAP /// Max VERSTAPPEN [logo] 1:21.707`).
 */
export interface FastestLapInput {
  /** Driver first name (e.g. 'Max', 'Charles', 'Lando') */
  firstName: string;
  /** Driver surname (e.g. 'VERSTAPPEN', 'LECLERC', 'NORRIS') */
  lastName: string;
  /** 3-letter broadcast driver code (e.g. 'VER') */
  driverCode: string;
  /** Team identifier for emblem & subtle accent */
  teamId: F1TeamId;
  /** Fastest lap time in seconds (e.g. 81.707 -> '1:21.707') */
  lapTimeSec: number;
  /** Optional lap number on which the fastest lap was set */
  lapNumber?: number;
  /** Optional on-screen duration in seconds (default: 6.5s) */
  durationSec?: number;
}

/**
 * Pure data-driven F1 Broadcast Fastest Lap Popup HUD.
 *
 * - Never generates or invents fastest laps internally: callers call
 *   `showFastestLap(input)` when any driver sets a new fastest lap and call
 *   `update(dt)` each frame for automatic smooth exit.
 * - Authentic glowing neon magenta `FASTEST LAP` ribbon + 3 angled translucent
 *   diagonal speed-slash chevrons (`///`) + textured translucent dark-purple
 *   broadcast glass strip (no clunky right-hand box).
 * - Exposes configurable `soundHooks` (`start`, `end`, `alert`) with a built-in
 *   subtle broadcast chime fallback on `start`.
 */
export class F1FastestLapHud {
  private readonly root: HTMLDivElement;
  private readonly firstNameEl: HTMLSpanElement;
  private readonly lastNameEl: HTMLSpanElement;
  private readonly logoEl: HTMLSpanElement;
  private readonly timeEl: HTMLSpanElement;

  private activeInput: FastestLapInput | null = null;
  private elapsedSec = 0;
  private durationSec = 6.5;
  private visible = false;
  private soundHooks: HudSoundHooks;
  private readonly unsubscribeLogos: () => void;

  constructor(options?: {soundHooks?: HudSoundHooks}) {
    this.soundHooks = {...(options?.soundHooks ?? {})};

    this.root = document.createElement('div');
    this.root.className = 'f1-fl-hud hidden';
    this.root.setAttribute('data-testid', 'f1-fastest-lap-hud');

    const bar = document.createElement('div');
    bar.className = 'f1-fl-bar';

    // Left neon magenta-purple FASTEST LAP block with slanted speed edge
    const badge = document.createElement('div');
    badge.className = 'f1-fl-badge';
    badge.innerHTML = `<span class="f1-fl-badge-text">VUELTA RÁPIDA</span>`;

    // 3 signature angled translucent magenta speed-slash chevrons (///)
    const slashes = document.createElement('div');
    slashes.className = 'f1-fl-slashes';
    slashes.setAttribute('aria-hidden', 'true');
    slashes.innerHTML =
      `<span class="f1-fl-slash s1"></span>` +
      `<span class="f1-fl-slash s2"></span>` +
      `<span class="f1-fl-slash s3"></span>`;

    // Main translucent dark-purple textured broadcast strip: Max VERSTAPPEN [logo] 1:21.707
    const content = document.createElement('div');
    content.className = 'f1-fl-content';

    const nameWrap = document.createElement('div');
    nameWrap.className = 'f1-fl-driver';

    this.firstNameEl = document.createElement('span');
    this.firstNameEl.className = 'f1-fl-first';
    this.firstNameEl.textContent = '';

    this.lastNameEl = document.createElement('span');
    this.lastNameEl.className = 'f1-fl-last';
    this.lastNameEl.textContent = '';

    nameWrap.append(this.firstNameEl, this.lastNameEl);

    this.logoEl = document.createElement('span');
    this.logoEl.className = 'f1-fl-logo';
    this.logoEl.innerHTML = renderTeamLogoHtml('liga', 20);

    this.timeEl = document.createElement('span');
    this.timeEl.className = 'f1-fl-time';
    this.timeEl.textContent = '';

    content.append(nameWrap, this.logoEl, this.timeEl);
    bar.append(badge, slashes, content);
    this.root.appendChild(bar);

    this.unsubscribeLogos = subscribeHudLogos(() => {
      if (this.activeInput) {
        this.logoEl.innerHTML = renderTeamLogoHtml(this.activeInput.teamId, 20);
      }
    });
  }

  getElement(): HTMLDivElement {
    return this.root;
  }

  isActive(): boolean {
    return this.visible && this.activeInput !== null;
  }

  getLastInput(): FastestLapInput | null {
    return this.activeInput;
  }

  setSoundHooks(hooks: HudSoundHooks): void {
    this.soundHooks = {...this.soundHooks, ...hooks};
  }

  getSoundHooks(): Readonly<HudSoundHooks> {
    return {...this.soundHooks};
  }

  /**
   * Displays the official magenta-purple Fastest Lap broadcast popup.
   */
  showFastestLap(input: FastestLapInput): void {
    const team = F1_TEAMS[input.teamId] ?? F1_TEAMS.redbull;
    this.activeInput = {...input, teamId: team.id};
    this.elapsedSec = 0;
    this.durationSec = Math.max(2.0, input.durationSec ?? 6.5);
    this.visible = true;

    this.firstNameEl.textContent = input.firstName.trim();
    this.lastNameEl.textContent = input.lastName.trim().toUpperCase();
    this.logoEl.innerHTML = renderTeamLogoHtml(team.id, 20);
    this.timeEl.textContent = formatF1LapTime(input.lapTimeSec);

    this.root.classList.remove('hidden');
    this.root.classList.remove('is-open');
    void this.root.offsetWidth;
    this.root.classList.add('is-open');

    hudAudio.playSlot(this.soundHooks.start, 'fastest_lap');
  }

  hide(): void {
    const wasVisible = this.visible;
    this.activeInput = null;
    this.visible = false;
    this.root.classList.remove('is-open');
    this.root.classList.add('hidden');
    if (wasVisible && this.soundHooks.end !== undefined) {
      hudAudio.playSlot(this.soundHooks.end);
    }
  }

  update(dt: number): void {
    if (!this.visible || !this.activeInput) return;
    const safeDt = Math.min(Math.max(Number.isFinite(dt) ? dt : 0.016, 0.001), 0.1);
    this.elapsedSec += safeDt;
    if (this.elapsedSec >= this.durationSec) {
      this.hide();
    }
  }

  dispose(): void {
    this.unsubscribeLogos();
    this.root.remove();
  }
}
