import {
  F1_TEAMS,
  renderTeamLogoHtml,
  subscribeHudLogos,
  type F1TeamId,
} from '../f1TeamLogos';
import {hudAudio, type HudSoundHooks} from '../hudAudio';
import {attachHudOwnershipPixels} from './hudOwnership';
import {formatF1LapTime, type LeaderboardSessionType} from './leaderboardMath';
import {
  renderCountryFlagHtml,
  renderDriverSilhouetteFallbackHtml,
} from './victoryMath';

/**
 * Pure external input contract for `F1FastestLapHud`.
 *
 * - In Race / Sprint sessions (`sessionType: 'race' | 'sprint'`): renders the official
 *   **DHL Fastest Lap** frosted dark rounded banner with yellow DHL block, protruding
 *   driver portrait (`driverPhotoUrl`), large tabular lap time, team crest & country flag.
 * - In Qualifying (`'q1' | 'q2' | 'q3'`): NEVER renders DHL branding — switches to the
 *   upgraded glowing purple Qualifying Fastest Lap banner instead.
 */
export interface FastestLapInput {
  /** Driver first name (e.g. 'Max', 'Charles', 'Liam') */
  firstName: string;
  /** Driver surname (e.g. 'VERSTAPPEN', 'LECLERC', 'LAWSON') */
  lastName: string;
  /** 3-letter broadcast driver code (e.g. 'VER') */
  driverCode: string;
  /** Team identifier for emblem & subtle accent */
  teamId: F1TeamId;
  /** Fastest lap time in seconds (e.g. 87.335 -> '1:27.335') */
  lapTimeSec: number;
  /** Session context ('race' | 'sprint' allow DHL Fastest Lap; 'q1'..'q3' show Qualy purple card only) */
  sessionType?: LeaderboardSessionType;
  /** Optional explicit visual variant override ('auto' obeys sessionType strictly) */
  variant?: 'auto' | 'race_dhl' | 'qualy';
  /** Optional driver portrait / cutout photo URL or data URI (used in DHL Race Fastest Lap pill) */
  driverPhotoUrl?: string | null;
  /** Optional 2-letter country code for the right-side national flag (e.g. 'NL', 'MC', 'GB', 'US') */
  countryCode?: string;
  /** Optional custom national flag image URL */
  countryFlagUrl?: string | null;
  /** Optional lap number on which the fastest lap was set */
  lapNumber?: number;
  /** Optional on-screen duration in seconds (default: 7.5s) */
  durationSec?: number;
}

export type FastestLapVisualMode = 'race_dhl' | 'qualy' | 'blocked';

/**
 * Enforces the F1 broadcast rule: DHL Fastest Lap is STRICTLY for Race / Sprint sessions
 * (never Qualifying or Practice).
 */
export function resolveFastestLapMode(input: FastestLapInput): FastestLapVisualMode {
  const session = input.sessionType;
  if (session === 'fp1' || session === 'fp2' || session === 'fp3') {
    return 'blocked';
  }
  if (session === 'q1' || session === 'q2' || session === 'q3') {
    return 'qualy';
  }
  if (input.variant === 'qualy') {
    return 'qualy';
  }
  return 'race_dhl';
}

function buildDhlBrandSvgHtml(): string {
  // Sin marcas reales: logo de la liga
  return `<img class="f1-fl-dhl-svg" src="/logo-cmsf1.webp" alt="CM'S F1" width="60" height="17" style="object-fit:contain" />`;
}

/**
 * Pure data-driven F1 Broadcast Fastest Lap Popup HUD.
 *
 * - In Race / Sprint (`resolveFastestLapMode === 'race_dhl'`): renders the official
 *   frosted bottom DHL Fastest Lap photo pill (`DHL FASTEST LAP` + protruding cutout
 *   driver photo + large `1:27.335` + `FIRSTNAME [team] LASTNAME` + national flag).
 * - In Qualifying (`'qualy'`): NEVER shows DHL — renders the upgraded glowing
 *   purple/magenta Qualifying Fastest Lap broadcast banner.
 */
export class F1FastestLapHud {
  private readonly root: HTMLDivElement;
  private readonly barEl: HTMLDivElement;
  private readonly dhlClusterEl: HTMLDivElement;
  private readonly photoSlotEl: HTMLDivElement;
  private readonly badgeEl: HTMLDivElement;
  private readonly slashesEl: HTMLDivElement;
  private readonly contentEl: HTMLDivElement;
  private readonly firstNameEl: HTMLSpanElement;
  private readonly lastNameEl: HTMLSpanElement;
  private readonly logoEl: HTMLSpanElement;
  private readonly timeEl: HTMLSpanElement;
  private readonly flagSlotEl: HTMLDivElement;

  private activeInput: FastestLapInput | null = null;
  private activeMode: FastestLapVisualMode = 'race_dhl';
  private elapsedSec = 0;
  private durationSec = 7.5;
  private visible = false;
  private soundHooks: HudSoundHooks;
  private readonly unsubscribeLogos: () => void;
  private readonly cleanupOwnership: () => void;

  constructor(options?: {soundHooks?: HudSoundHooks}) {
    this.soundHooks = {...(options?.soundHooks ?? {})};

    this.root = document.createElement('div');
    this.root.className = 'f1v4 f1-fl-hud hidden';
    this.root.setAttribute('data-testid', 'f1-fastest-lap-hud');

    this.barEl = document.createElement('div');
    this.barEl.className = 'f1-fl-bar';

    // Qualy Mode: Left glowing magenta FASTEST LAP block + 3 speed-slash chevrons
    this.badgeEl = document.createElement('div');
    this.badgeEl.className = 'f1-fl-badge';
    this.badgeEl.innerHTML = `<span class="f1-fl-badge-tag">CLASIFICACIÓN</span><span class="f1-fl-badge-text">VUELTA RÁPIDA</span>`;

    this.slashesEl = document.createElement('div');
    this.slashesEl.className = 'f1-fl-slashes';
    this.slashesEl.setAttribute('aria-hidden', 'true');
    this.slashesEl.innerHTML =
      `<span class="f1-fl-slash s1"></span>` +
      `<span class="f1-fl-slash s2"></span>` +
      `<span class="f1-fl-slash s3"></span>`;

    // Race Mode: DHL + stacked bold yellow FASTEST / LAP cluster
    this.dhlClusterEl = document.createElement('div');
    this.dhlClusterEl.className = 'f1-fl-dhl-cluster';
    this.dhlClusterEl.innerHTML =
      `<div class="f1-fl-dhl-logo">${buildDhlBrandSvgHtml()}</div>` +
      `<div class="f1-fl-dhl-title"><span>VUELTA</span><span>RÁPIDA</span></div>`;

    // Race Mode: Protruding driver portrait cutout rising cleanly above the frosted bar
    this.photoSlotEl = document.createElement('div');
    this.photoSlotEl.className = 'f1-fl-photo-slot';

    // Shared Time / Driver Name / Team Logo content block
    this.contentEl = document.createElement('div');
    this.contentEl.className = 'f1-fl-content';

    const driverRow = document.createElement('div');
    driverRow.className = 'f1-fl-driver';

    this.firstNameEl = document.createElement('span');
    this.firstNameEl.className = 'f1-fl-first';
    this.firstNameEl.textContent = 'MAX';

    this.logoEl = document.createElement('span');
    this.logoEl.className = 'f1-fl-logo';
    this.logoEl.innerHTML = renderTeamLogoHtml('redbull', 20);

    this.lastNameEl = document.createElement('span');
    this.lastNameEl.className = 'f1-fl-last';
    this.lastNameEl.textContent = 'VERSTAPPEN';

    driverRow.append(this.firstNameEl, this.logoEl, this.lastNameEl);

    this.timeEl = document.createElement('span');
    this.timeEl.className = 'f1-fl-time';
    this.timeEl.textContent = '1:27.335';

    this.contentEl.append(this.timeEl, driverRow);

    this.flagSlotEl = document.createElement('div');
    this.flagSlotEl.className = 'f1-fl-flag';

    this.barEl.append(
      this.badgeEl,
      this.slashesEl,
      this.dhlClusterEl,
      this.photoSlotEl,
      this.contentEl,
      this.flagSlotEl,
    );
    this.root.appendChild(this.barEl);
    this.cleanupOwnership = attachHudOwnershipPixels(this.barEl, 'fastest-lap-hud');

    this.unsubscribeLogos = subscribeHudLogos(() => {
      if (this.activeInput) {
        const size = this.activeMode === 'race_dhl' ? 18 : 20;
        this.logoEl.innerHTML = renderTeamLogoHtml(this.activeInput.teamId, size);
      }
    });
  }

  getElement(): HTMLDivElement {
    return this.root;
  }

  isActive(): boolean {
    return this.visible && this.activeInput !== null;
  }

  getActiveMode(): FastestLapVisualMode {
    return this.activeMode;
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
   * Displays the Fastest Lap popup.
   * - Race / Sprint -> Official DHL Fastest Lap frosted photo banner.
   * - Qualifying (`q1`..`q3`) -> Purple Qualifying Fastest Lap banner (NO DHL logo).
   * - Free Practice (`fp1`..`fp3`) -> Ignored (returns `'blocked'`).
   */
  showFastestLap(input: FastestLapInput): FastestLapVisualMode {
    const mode = resolveFastestLapMode(input);
    if (mode === 'blocked') {
      this.hide();
      return 'blocked';
    }

    const team = F1_TEAMS[input.teamId] ?? F1_TEAMS.redbull;
    this.activeInput = {...input, teamId: team.id};
    this.activeMode = mode;
    this.elapsedSec = 0;
    this.durationSec = Math.max(2.0, input.durationSec ?? (mode === 'race_dhl' ? 7.5 : 6.5));
    this.visible = true;

    this.root.classList.toggle('is-dhl', mode === 'race_dhl');
    this.root.classList.toggle('is-qualy', mode === 'qualy');
    this.barEl.style.setProperty('--fl-team-color', team.color);

    const firstUpper = input.firstName.trim().toUpperCase();
    const lastUpper = input.lastName.trim().toUpperCase();
    this.firstNameEl.textContent = mode === 'race_dhl' ? firstUpper : input.firstName.trim();
    this.lastNameEl.textContent = lastUpper;
    this.logoEl.innerHTML = renderTeamLogoHtml(team.id, mode === 'race_dhl' ? 18 : 20);
    this.timeEl.textContent = formatF1LapTime(input.lapTimeSec);

    if (mode === 'qualy') {
      const tagEl = this.badgeEl.querySelector('.f1-fl-badge-tag');
      if (tagEl) {
        tagEl.textContent = (input.sessionType || 'QUALI').toUpperCase();
      }
      this.photoSlotEl.innerHTML = '';
      this.flagSlotEl.innerHTML = '';
    } else {
      const initials = `${firstUpper.charAt(0)}${lastUpper.charAt(0)}`.slice(0, 2);
      this.photoSlotEl.innerHTML = '';
      if (input.driverPhotoUrl && input.driverPhotoUrl.trim().length > 0) {
        const img = document.createElement('img');
        img.className = 'f1-fl-photo-img';
        img.src = input.driverPhotoUrl.trim();
        img.alt = `${firstUpper} ${lastUpper}`;
        img.setAttribute('referrerpolicy', 'no-referrer');
        img.addEventListener('error', () => {
          this.photoSlotEl.innerHTML = renderDriverSilhouetteFallbackHtml(initials, team.color);
        });
        this.photoSlotEl.appendChild(img);
      } else {
        this.photoSlotEl.innerHTML = renderDriverSilhouetteFallbackHtml(initials, team.color);
      }

      if (input.countryCode || input.countryFlagUrl) {
        this.flagSlotEl.innerHTML = renderCountryFlagHtml(
          input.countryCode,
          input.countryFlagUrl,
          44,
          28,
        );
        this.flagSlotEl.classList.remove('hidden');
      } else {
        this.flagSlotEl.innerHTML = '';
        this.flagSlotEl.classList.add('hidden');
      }
    }

    this.root.classList.remove('hidden');
    this.root.classList.remove('is-open');
    void this.root.offsetWidth;
    this.root.classList.add('is-open');

    hudAudio.playSlot(this.soundHooks.start, 'fastest_lap');
    return mode;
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
    this.soundHooks = {};
    this.unsubscribeLogos();
    this.cleanupOwnership();
    this.root.remove();
  }
}
