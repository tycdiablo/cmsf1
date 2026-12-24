import {renderTeamLogoHtml, subscribeHudLogos} from '../f1TeamLogos';
import {hudAudio, type HudSoundHooks} from '../hudAudio';
import {attachHudOwnershipPixels} from './hudOwnership';
import {
  normalizeVictoryInput,
  renderCountryFlagHtml,
  renderDriverSilhouetteFallbackHtml,
  type NormalizedVictoryCard,
  type VictoryCardInput,
} from './victoryMath';

/**
 * Standalone F1 TV Broadcast Race Winner Photo Card (`F1VictoryHud`).
 *
 * Accepts a live driver photo URL or data URI (`driverPhotoUrl`), renders a protruding/framed
 * winner portrait alongside official `RACE WINNER` typography, driver surname, team emblem,
 * flag, lap counter & winning margin, and gracefully falls back to a styled silhouette +
 * team initials whenever no custom image URL is passed.
 *
 * ZERO dependencies on Three.js, XR Blocks, or game simulation loops.
 */
export class F1VictoryHud {
  private readonly root: HTMLDivElement;
  private readonly card: HTMLDivElement;
  private readonly photoBoxEl: HTMLDivElement;
  private readonly headlineEl: HTMLDivElement;
  private readonly sublineEl: HTMLDivElement;
  private readonly firstNameEl: HTMLSpanElement;
  private readonly lastNameEl: HTMLSpanElement;
  private readonly logoEl: HTMLSpanElement;
  private readonly metaRowEl: HTMLDivElement;
  private readonly flagEl: HTMLDivElement;

  private activeInput: VictoryCardInput | null = null;
  private lastNormalized: NormalizedVictoryCard | null = null;
  private elapsedSec = 0;
  private visible = false;
  private soundHooks: HudSoundHooks;
  private readonly unsubscribeLogos: () => void;
  private readonly cleanupOwnership: () => void;

  constructor(options?: {soundHooks?: HudSoundHooks}) {
    this.soundHooks = {...(options?.soundHooks ?? {})};

    this.root = document.createElement('div');
    this.root.className = 'f1-victory-hud hidden';
    this.root.setAttribute('data-testid', 'f1-victory-hud');

    this.card = document.createElement('div');
    this.card.className = 'f1-victory-card';

    this.photoBoxEl = document.createElement('div');
    this.photoBoxEl.className = 'f1-victory-photo-wrap';

    const infoCol = document.createElement('div');
    infoCol.className = 'f1-victory-info';

    const topBadgeRow = document.createElement('div');
    topBadgeRow.className = 'f1-victory-badge-row';

    this.headlineEl = document.createElement('div');
    this.headlineEl.className = 'f1-victory-headline';
    this.headlineEl.textContent = 'GANADOR';

    this.sublineEl = document.createElement('div');
    this.sublineEl.className = 'f1-victory-gp hidden';

    topBadgeRow.append(this.headlineEl, this.sublineEl);

    const nameRow = document.createElement('div');
    nameRow.className = 'f1-victory-name-row';

    const textStack = document.createElement('div');
    textStack.className = 'f1-victory-driver-stack';

    this.firstNameEl = document.createElement('span');
    this.firstNameEl.className = 'f1-victory-first';

    this.lastNameEl = document.createElement('span');
    this.lastNameEl.className = 'f1-victory-last';

    textStack.append(this.firstNameEl, this.lastNameEl);

    this.logoEl = document.createElement('span');
    this.logoEl.className = 'f1-victory-logo';

    nameRow.append(this.logoEl, textStack);

    this.metaRowEl = document.createElement('div');
    this.metaRowEl.className = 'f1-victory-meta hidden';

    infoCol.append(topBadgeRow, nameRow, this.metaRowEl);

    this.flagEl = document.createElement('div');
    this.flagEl.className = 'f1-victory-flag hidden';

    this.card.append(this.photoBoxEl, infoCol, this.flagEl);
    this.root.appendChild(this.card);
    this.cleanupOwnership = attachHudOwnershipPixels(this.card, 'victory-hud');

    this.unsubscribeLogos = subscribeHudLogos(() => {
      if (this.lastNormalized) {
        this.logoEl.innerHTML = renderTeamLogoHtml(this.lastNormalized.teamId, 24);
      }
    });
  }

  getElement(): HTMLDivElement {
    return this.root;
  }

  isActive(): boolean {
    return this.visible && this.activeInput !== null;
  }

  getLastState(): NormalizedVictoryCard | null {
    return this.lastNormalized;
  }

  setSoundHooks(hooks: HudSoundHooks): void {
    this.soundHooks = {...this.soundHooks, ...hooks};
  }

  getSoundHooks(): Readonly<HudSoundHooks> {
    return {...this.soundHooks};
  }

  showVictory(input: VictoryCardInput): NormalizedVictoryCard {
    const state = normalizeVictoryInput(input);
    this.activeInput = input;
    this.lastNormalized = state;
    this.elapsedSec = 0;
    this.visible = true;

    this.card.style.setProperty('--victory-team-color', state.teamColor);
    this.headlineEl.textContent = state.headline;

    if (state.grandPrixName) {
      this.sublineEl.textContent = state.grandPrixName;
      this.sublineEl.classList.remove('hidden');
    } else {
      this.sublineEl.classList.add('hidden');
    }

    this.firstNameEl.textContent = state.firstName;
    this.firstNameEl.classList.toggle('hidden', state.firstName.length === 0);
    this.lastNameEl.textContent = state.lastName;
    this.logoEl.innerHTML = renderTeamLogoHtml(state.teamId, 24);

    const metaParts: string[] = [];
    if (state.teamName) metaParts.push(state.teamName.toUpperCase());
    if (state.lapSummary) metaParts.push(state.lapSummary);
    if (state.winningMargin) metaParts.push(state.winningMargin);
    if (metaParts.length > 0) {
      this.metaRowEl.textContent = metaParts.join(' · ');
      this.metaRowEl.classList.remove('hidden');
    } else {
      this.metaRowEl.classList.add('hidden');
    }

    if (state.countryCode || state.countryFlagUrl) {
      this.flagEl.innerHTML = renderCountryFlagHtml(
        state.countryCode,
        state.countryFlagUrl,
        36,
        24,
      );
      this.flagEl.classList.remove('hidden');
    } else {
      this.flagEl.classList.add('hidden');
    }

    this.renderDriverPhoto(state);

    this.root.classList.remove('hidden');
    this.root.classList.remove('is-open');
    void this.root.offsetWidth;
    this.root.classList.add('is-open');

    hudAudio.playSlot(this.soundHooks.start, 'fastest_lap');
    return state;
  }

  private renderDriverPhoto(state: NormalizedVictoryCard): void {
    this.photoBoxEl.innerHTML = '';
    if (state.driverPhotoUrl) {
      const img = document.createElement('img');
      img.className = 'f1-victory-photo-img';
      img.src = state.driverPhotoUrl;
      img.alt = state.fullNameUpper;
      img.setAttribute('referrerpolicy', 'no-referrer');
      img.addEventListener('error', () => {
        this.photoBoxEl.innerHTML = renderDriverSilhouetteFallbackHtml(
          state.initials,
          state.teamColor,
        );
      });
      this.photoBoxEl.appendChild(img);
    } else {
      this.photoBoxEl.innerHTML = renderDriverSilhouetteFallbackHtml(
        state.initials,
        state.teamColor,
      );
    }
  }

  hide(silent = false): void {
    const wasVisible = this.visible;
    this.activeInput = null;
    this.visible = false;
    this.root.classList.remove('is-open');
    this.root.classList.add('hidden');
    if (wasVisible && !silent && this.soundHooks.end !== undefined) {
      hudAudio.playSlot(this.soundHooks.end);
    }
  }

  update(dt: number): void {
    if (!this.visible || !this.lastNormalized) return;
    if (!Number.isFinite(this.lastNormalized.durationSec)) return;
    const safeDt = Math.min(Math.max(Number.isFinite(dt) ? dt : 0.016, 0.001), 0.1);
    this.elapsedSec += safeDt;
    if (this.elapsedSec >= this.lastNormalized.durationSec) {
      this.hide(false);
    }
  }

  dispose(): void {
    this.soundHooks = {};
    this.unsubscribeLogos();
    this.cleanupOwnership();
    this.root.remove();
  }
}
