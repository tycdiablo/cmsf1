import {renderTeamLogoHtml, subscribeHudLogos} from './f1TeamLogos';
import {hudAudio, type HudSoundHooks} from './hudAudio';
import {
  formatPitStopTenths,
  resolvePitLaneState,
  type NormalizedPitLaneState,
  type PitLaneInput,
} from './pitLaneMath';

interface PitRowRefs {
  wrapEl: HTMLDivElement;
  posEl: HTMLSpanElement;
  logoTileEl: HTMLSpanElement;
  nameEl: HTMLSpanElement;
  leftEl: HTMLDivElement;
  rightEl: HTMLDivElement;
  lastTeamId: string;
  lastStatus: string;
}

/**
 * Pure Data-Driven Official F1 TV `PIT LANE` Timing Card HUD.
 *
 * Recreates the right-side vertical Pit Stop broadcast card:
 * - Black header with vivid red `PIT LANE` title
 * - Crisp white driver bar (`[pos] [team tile + logo] [ITALIC SURNAME]`)
 * - Dark timing block:
 *   - While in pit (`status: 'in_pit'`): `PIT 16.4` on left + bold team-colored `2.1` on right
 *   - Once released (`status: 'stopped'`): `STOP / TIME` on left + bold team-colored `2.3` on right
 *
 * ZERO dependencies on Three.js, XR Blocks, or game physics.
 */
export class F1PitLaneHud {
  private readonly root: HTMLDivElement;
  private readonly cardEl: HTMLDivElement;
  private readonly titleEl: HTMLDivElement;
  private readonly listEl: HTMLDivElement;
  private readonly rowPool: PitRowRefs[] = [];

  private visible = false;
  private lastInput: PitLaneInput | null = null;
  private lastState: NormalizedPitLaneState | null = null;
  private soundHooks: HudSoundHooks;
  private readonly unsubscribeLogos: () => void;

  constructor(options?: {soundHooks?: HudSoundHooks}) {
    this.soundHooks = {...(options?.soundHooks ?? {})};

    this.root = document.createElement('div');
    this.root.className = 'f1-pit-root hidden';
    this.root.setAttribute('data-testid', 'f1-pit-lane-hud');

    this.cardEl = document.createElement('div');
    this.cardEl.className = 'f1-pit-card';

    this.titleEl = document.createElement('div');
    this.titleEl.className = 'f1-pit-header';
    this.titleEl.textContent = 'CALLE DE BOXES';

    this.listEl = document.createElement('div');
    this.listEl.className = 'f1-pit-list';

    this.cardEl.append(this.titleEl, this.listEl);
    this.root.appendChild(this.cardEl);

    this.unsubscribeLogos = subscribeHudLogos(() => {
      for (const refs of this.rowPool) {
        refs.lastTeamId = '';
      }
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

  getLastState(): NormalizedPitLaneState | null {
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
          hudAudio.playSlot(this.soundHooks.start, 'pit_lane');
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
   * Feeds live pit-lane entries into the HUD.
   */
  setData(input: PitLaneInput): NormalizedPitLaneState {
    this.lastInput = input;
    const state = resolvePitLaneState(input);
    this.lastState = state;

    this.titleEl.textContent = state.title;

    while (this.rowPool.length < state.entries.length) {
      const refs = this.createRow();
      this.rowPool.push(refs);
      this.listEl.appendChild(refs.wrapEl);
    }

    for (let i = 0; i < this.rowPool.length; i++) {
      const refs = this.rowPool[i];
      const entry = state.entries[i];
      if (!entry) {
        refs.wrapEl.classList.add('hidden');
        continue;
      }
      refs.wrapEl.classList.remove('hidden');
      refs.posEl.textContent = String(entry.position);
      refs.logoTileEl.style.backgroundColor = entry.teamColor;
      if (refs.lastTeamId !== entry.teamId) {
        refs.logoTileEl.innerHTML = renderTeamLogoHtml(entry.teamId, 16);
        refs.lastTeamId = entry.teamId;
      }
      refs.nameEl.textContent = entry.lastName;

      refs.wrapEl.style.setProperty('--pit-idx', String(i));
      refs.wrapEl.classList.toggle('is-stopped', entry.status === 'stopped');
      if (refs.lastStatus && refs.lastStatus !== entry.status && entry.status === 'stopped') {
        refs.wrapEl.classList.remove('is-stop-flash');
        void refs.wrapEl.offsetWidth;
        refs.wrapEl.classList.add('is-stop-flash');
      }
      refs.lastStatus = entry.status;

      if (entry.status === 'stopped') {
        refs.leftEl.innerHTML = `<span class="f1-pit-stop-label">PARADA</span><span class="f1-pit-stop-label">DETENIDO</span>`;
      } else {
        refs.leftEl.innerHTML = `<span class="f1-pit-lbl">BOX</span><span class="f1-pit-elapsed">${formatPitStopTenths(entry.pitLaneTimeSec)}</span>`;
      }
      refs.rightEl.textContent = entry.stationaryTimeText;
      refs.rightEl.style.color = entry.accentColor;
    }

    return state;
  }

  private createRow(): PitRowRefs {
    const wrapEl = document.createElement('div');
    wrapEl.className = 'f1-pit-entry';

    const topBar = document.createElement('div');
    topBar.className = 'f1-pit-driver-bar';

    const posEl = document.createElement('span');
    posEl.className = 'f1-pit-pos';

    const logoTileEl = document.createElement('span');
    logoTileEl.className = 'f1-pit-logo-tile';

    const nameEl = document.createElement('span');
    nameEl.className = 'f1-pit-name';

    topBar.append(posEl, logoTileEl, nameEl);

    const timeRow = document.createElement('div');
    timeRow.className = 'f1-pit-time-row';

    const leftEl = document.createElement('div');
    leftEl.className = 'f1-pit-time-left';

    const rightEl = document.createElement('div');
    rightEl.className = 'f1-pit-time-right';

    timeRow.append(leftEl, rightEl);
    wrapEl.append(topBar, timeRow);

    return {
      wrapEl,
      posEl,
      logoTileEl,
      nameEl,
      leftEl,
      rightEl,
      lastTeamId: '',
      lastStatus: '',
    };
  }

  dispose(): void {
    this.unsubscribeLogos();
    this.root.remove();
  }
}
