import {escapeAttr, safeColor} from '../f1TeamLogos';
import {hudAudio, type HudSoundHooks} from '../hudAudio';
import {attachHudOwnershipPixels} from './hudOwnership';
import {
  resolveTyrePerformanceState,
  type NormalizedTyrePerformanceState,
  type TyrePerformanceInput,
} from './tyrePerformanceMath';
import type {TyreCompoundCode} from './tyrePerformanceMath';

function buildTopDownF1CarSvg(): string {
  return `<svg class="f1-tp-car-svg" viewBox="0 0 112 174" width="112" height="174" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <defs>
      <linearGradient id="f1TpBodyGrad" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#64748b"/>
        <stop offset="30%" stop-color="#cbd5e1"/>
        <stop offset="50%" stop-color="#f1f5f9"/>
        <stop offset="70%" stop-color="#cbd5e1"/>
        <stop offset="100%" stop-color="#64748b"/>
      </linearGradient>
      <linearGradient id="f1TpCarbonGrad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#1e293b"/>
        <stop offset="100%" stop-color="#090d16"/>
      </linearGradient>
    </defs>

    <!-- Front Wing Assembly -->
    <path d="M18 11 L94 11 L96 22 L66 24 L56 17 L46 24 L16 22 Z" fill="url(#f1TpBodyGrad)" stroke="#1e293b" stroke-width="1"/>
    <path d="M19 16 L93 16" stroke="#334155" stroke-width="1.2"/>
    <rect x="16" y="10" width="3" height="13" rx="0.8" fill="#0f172a"/>
    <rect x="93" y="10" width="3" height="13" rx="0.8" fill="#0f172a"/>

    <!-- Front Suspension Wishbones -->
    <path d="M27 33 L49 29 L27 41 Z" fill="none" stroke="#1e293b" stroke-width="2.1" stroke-linejoin="round"/>
    <path d="M85 33 L63 29 L85 41 Z" fill="none" stroke="#1e293b" stroke-width="2.1" stroke-linejoin="round"/>

    <!-- Underbody Carbon Floor Edge & Bargeboards -->
    <path d="M35 55 L77 55 L82 132 L72 146 L40 146 L30 132 Z" fill="url(#f1TpCarbonGrad)" stroke="#334155" stroke-width="0.9"/>

    <!-- Nose Cone & Sculpted Sidepods / Engine Cover -->
    <path d="M51 7 L61 7 L64 46 L76 62 L75 96 L65 130 L61 149 L51 149 L47 130 L37 96 L36 62 L48 46 Z" fill="url(#f1TpBodyGrad)" stroke="#1e293b" stroke-width="1"/>

    <!-- Sidepod Air Intakes & Cooling Louvers -->
    <path d="M38 64 L48 61 L48 72 L39 74 Z" fill="#090d16"/>
    <path d="M74 64 L64 61 L64 72 L73 74 Z" fill="#090d16"/>
    <path d="M41 80 L47 92 M71 80 L65 92" stroke="rgba(15,23,42,0.55)" stroke-width="1.4" stroke-linecap="round"/>

    <!-- Cockpit Opening, Driver Helmet & Halo Hoop -->
    <ellipse cx="56" cy="79" rx="7.5" ry="12" fill="#0b101b" stroke="#334155" stroke-width="0.9"/>
    <circle cx="56" cy="82" r="5" fill="#1e293b" stroke="#94a3b8" stroke-width="1"/>
    <path d="M49 77 Q56 64 63 77" fill="none" stroke="#e2e8f0" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M56 66 L56 75" stroke="#e2e8f0" stroke-width="1.9" stroke-linecap="round"/>

    <!-- Rear Suspension Wishbones -->
    <path d="M27 128 L50 134 L27 138 Z" fill="none" stroke="#1e293b" stroke-width="2.1" stroke-linejoin="round"/>
    <path d="M85 128 L62 134 L85 138 Z" fill="none" stroke="#1e293b" stroke-width="2.1" stroke-linejoin="round"/>

    <!-- Rear Wing & Endplates -->
    <rect x="29" y="148" width="54" height="14" rx="1.5" fill="url(#f1TpCarbonGrad)" stroke="#475569" stroke-width="1"/>
    <rect x="31" y="151" width="50" height="7" fill="#334155"/>
    <rect x="27" y="147" width="3" height="16" rx="0.8" fill="#0f172a"/>
    <rect x="82" y="147" width="3" height="16" rx="0.8" fill="#0f172a"/>

    <!-- 4 Dynamic Tyre Capsules (colored dynamically by %) -->
    <rect class="f1-tp-tyre-fl" x="11" y="23" width="16" height="33" rx="5.5" fill="#00e639" stroke="#ffffff" stroke-width="1"/>
    <rect class="f1-tp-tyre-fr" x="85" y="23" width="16" height="33" rx="5.5" fill="#00e639" stroke="#ffffff" stroke-width="1"/>
    <rect class="f1-tp-tyre-rl" x="9" y="114" width="18" height="36" rx="6" fill="#00e639" stroke="#ffffff" stroke-width="1"/>
    <rect class="f1-tp-tyre-rr" x="85" y="114" width="18" height="36" rx="6" fill="#00e639" stroke="#ffffff" stroke-width="1"/>
  </svg>`;
}

function buildCompoundBadgeSvg(compound: TyreCompoundCode, color: string): string {
  return `<svg viewBox="0 0 32 32" width="26" height="26" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <circle cx="16" cy="16" r="14.5" fill="#0c0f16"/>
    <circle cx="16" cy="16" r="11.5" stroke="${safeColor(color, '#ffffff')}" stroke-width="2.6" stroke-dasharray="15.5 3.2" stroke-linecap="round" transform="rotate(-18 16 16)"/>
    <text x="16" y="20.5" text-anchor="middle" fill="#ffffff" font-family="'Formula1','Titillium Web',sans-serif" font-size="13.5" font-weight="700">${escapeAttr(compound)}</text>
  </svg>`;
}

/**
 * Pure Data-Driven Official F1 TV `TYRE PERFORMANCE` / `TYRE CONDITION` HUD.
 *
 * Recreates the right-side broadcast tyre life & compound card (without third-party AWS branding):
 * - Thin `#e10600` top border + sharp dark translucent card
 * - Centered `TYRE / PERFORMANCE` (or `TYRE / CONDITION`) title in `Formula1` Bold
 * - Vertical team stripe + uppercase driver surname
 * - Top-down F1 chassis SVG flanked by 4 color-coded tyre capsules + crisp `XX%` readouts
 * - Pirelli compound ring (`S`/`M`/`H`/`I`/`W`) + compound name + `XX LAPS`
 * - Bottom `PERFORMANCE` gradient bar (`100%` Green -> `50%` Amber -> `0%` Red)
 *
 * ZERO dependencies on Three.js, XR Blocks, or game physics.
 */
export class F1TyrePerformanceHud {
  private readonly root: HTMLDivElement;
  private readonly cardEl: HTMLDivElement;
  private readonly titleEl: HTMLDivElement;
  private readonly teamBarEl: HTMLSpanElement;
  private readonly driverNameEl: HTMLSpanElement;

  private readonly pctEls: Record<'fl' | 'fr' | 'rl' | 'rr', HTMLSpanElement>;
  private readonly tyreRects: Record<'fl' | 'fr' | 'rl' | 'rr', SVGRectElement>;

  private readonly compoundIconEl: HTMLSpanElement;
  private readonly compoundWordEl: HTMLDivElement;
  private readonly lapsEl: HTMLDivElement;

  private visible = false;
  private lastInput: TyrePerformanceInput | null = null;
  private lastState: NormalizedTyrePerformanceState | null = null;
  private soundHooks: HudSoundHooks;
  private readonly cleanupOwnership: () => void;

  constructor(options?: {soundHooks?: HudSoundHooks}) {
    this.soundHooks = {...(options?.soundHooks ?? {})};

    this.root = document.createElement('div');
    this.root.className = 'f1-tp-root hidden';
    this.root.setAttribute('data-testid', 'f1-tyre-performance-hud');

    this.cardEl = document.createElement('div');
    this.cardEl.className = 'f1-tp-card';

    const topStripe = document.createElement('div');
    topStripe.className = 'f1-tp-top-stripe';

    this.titleEl = document.createElement('div');
    this.titleEl.className = 'f1-tp-title';
    this.titleEl.innerHTML =
      '<span class="f1-tp-title-l1">NEUMÁTICOS</span><span class="f1-tp-title-l2">RENDIMIENTO</span>';

    const divider = document.createElement('div');
    divider.className = 'f1-tp-divider';

    const driverRow = document.createElement('div');
    driverRow.className = 'f1-tp-driver-row';

    this.teamBarEl = document.createElement('span');
    this.teamBarEl.className = 'f1-tp-team-bar';

    this.driverNameEl = document.createElement('span');
    this.driverNameEl.className = 'f1-tp-driver-name';
    this.driverNameEl.textContent = 'VERSTAPPEN';

    driverRow.append(this.teamBarEl, this.driverNameEl);

    const carWrap = document.createElement('div');
    carWrap.className = 'f1-tp-car-stage';
    carWrap.innerHTML = buildTopDownF1CarSvg();

    const makePctLabel = (cls: string): HTMLSpanElement => {
      const s = document.createElement('span');
      s.className = `f1-tp-pct ${cls}`;
      s.textContent = '100%';
      carWrap.appendChild(s);
      return s;
    };

    this.pctEls = {
      fl: makePctLabel('pct-fl'),
      fr: makePctLabel('pct-fr'),
      rl: makePctLabel('pct-rl'),
      rr: makePctLabel('pct-rr'),
    };

    this.tyreRects = {
      fl: carWrap.querySelector('.f1-tp-tyre-fl') as SVGRectElement,
      fr: carWrap.querySelector('.f1-tp-tyre-fr') as SVGRectElement,
      rl: carWrap.querySelector('.f1-tp-tyre-rl') as SVGRectElement,
      rr: carWrap.querySelector('.f1-tp-tyre-rr') as SVGRectElement,
    };

    const compoundRow = document.createElement('div');
    compoundRow.className = 'f1-tp-compound-row';

    this.compoundIconEl = document.createElement('span');
    this.compoundIconEl.className = 'f1-tp-compound-icon';
    this.compoundIconEl.innerHTML = buildCompoundBadgeSvg('S', '#ef4444');

    const compoundText = document.createElement('div');
    compoundText.className = 'f1-tp-compound-text';

    this.compoundWordEl = document.createElement('div');
    this.compoundWordEl.className = 'f1-tp-compound-word';
    this.compoundWordEl.textContent = 'BLANDO';

    this.lapsEl = document.createElement('div');
    this.lapsEl.className = 'f1-tp-laps';
    this.lapsEl.textContent = '0 VUELTAS';

    compoundText.append(this.compoundWordEl, this.lapsEl);
    compoundRow.append(this.compoundIconEl, compoundText);

    const perfScale = document.createElement('div');
    perfScale.className = 'f1-tp-scale-wrap';
    perfScale.innerHTML = `
      <div class="f1-tp-scale-label">RENDIMIENTO</div>
      <div class="f1-tp-scale-bar"></div>
      <div class="f1-tp-scale-ticks">
        <span>100%</span>
        <span>50%</span>
        <span>0%</span>
      </div>
    `;

    this.cardEl.append(
      topStripe,
      this.titleEl,
      divider,
      driverRow,
      carWrap,
      compoundRow,
      perfScale,
    );
    this.root.appendChild(this.cardEl);
    this.cleanupOwnership = attachHudOwnershipPixels(this.cardEl, 'tyre-performance-hud');
  }

  getElement(): HTMLDivElement {
    return this.root;
  }

  isVisible(): boolean {
    return this.visible;
  }

  getLastState(): NormalizedTyrePerformanceState | null {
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
        if (!silent && this.soundHooks.start !== undefined) {
          hudAudio.playSlot(this.soundHooks.start);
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
   * Pure data-driven update: accepts either `tyresPct` (remaining %) or `wearPct` (worn %).
   */
  setData(input: TyrePerformanceInput): NormalizedTyrePerformanceState {
    const prevKey = this.lastState
      ? `${this.lastState.compound}|${this.lastState.driverName}`
      : '';
    this.lastInput = input;
    const state = resolveTyrePerformanceState(input);
    this.lastState = state;

    const l1 = this.titleEl.querySelector('.f1-tp-title-l1');
    const l2 = this.titleEl.querySelector('.f1-tp-title-l2');
    if (l1) l1.textContent = state.titleLine1;
    if (l2) l2.textContent = state.titleLine2;

    this.teamBarEl.style.backgroundColor = state.teamColor;
    this.driverNameEl.textContent = state.driverName;

    for (const c of ['fl', 'fr', 'rl', 'rr'] as const) {
      const corner = state.corners[c];
      this.pctEls[c].textContent = corner.pctText;
      this.pctEls[c].classList.toggle('is-critical', corner.band === 'critical');
      const rect = this.tyreRects[c];
      if (rect) {
        rect.setAttribute('fill', corner.color);
        rect.setAttribute(
          'stroke',
          corner.band === 'critical' ? '#fecaca' : 'rgba(255,255,255,0.9)',
        );
      }
    }

    const nextKey = `${state.compound}|${state.driverName}`;
    if (prevKey !== nextKey) {
      this.compoundIconEl.innerHTML = buildCompoundBadgeSvg(
        state.compound,
        state.compoundColor,
      );
    }
    this.compoundWordEl.textContent = state.compoundLabel;
    this.lapsEl.textContent = state.lapsText;

    return state;
  }

  getLastInput(): TyrePerformanceInput | null {
    return this.lastInput;
  }

  dispose(): void {
    this.soundHooks = {};
    this.cleanupOwnership();
    this.root.remove();
  }
}
