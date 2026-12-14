import {
  computeHaloHudState,
  type HaloTelemetryInput,
  type HaloTelemetryState,
} from './haloTelemetryMath';
import {hudAudio, type HudSoundHooks} from './hudAudio';

const SVG_NS = 'http://www.w3.org/2000/svg';
const F1_FONT = "'Formula1', 'Titillium Web', 'Chakra Petch', sans-serif";
const CX = 110;
const CY = 110;

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs?: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, String(v));
    }
  }
  return el;
}

function polar(cx: number, cy: number, r: number, angleDeg: number): [number, number] {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function arcPath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const [sx, sy] = polar(cx, cy, r, startDeg);
  const [ex, ey] = polar(cx, cy, r, endDeg);
  const large = Math.abs(endDeg - startDeg) > 180 ? 1 : 0;
  const sweep = endDeg >= startDeg ? 1 : 0;
  return `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${r} ${r} 0 ${large} ${sweep} ${ex.toFixed(2)} ${ey.toFixed(2)}`;
}

/**
 * Circular F1 Broadcast Telemetry Dial.
 * Pure data-driven receiver using the exact same `HaloTelemetryInput` contract:
 * - Outer royal-blue 0..360 km/h speed ring with live sweeping fill
 * - Inner green THROTTLE arc (left) & red BRAKE arc (right)
 * - Crisp center `KMH`, `RPM`, 3-state green `DRS` pill (never READY while braking), and `GEAR`.
 */
export class F1CircularDialHud {
  private readonly root: HTMLDivElement;
  private readonly speedFill: SVGPathElement;
  private readonly speedTotalLen: number;
  private readonly throttleFill: SVGPathElement;
  private readonly throttleTotalLen: number;
  private readonly brakeFill: SVGPathElement;
  private readonly brakeTotalLen: number;
  private readonly speedText: SVGTextElement;
  private readonly rpmText: SVGTextElement;
  private readonly drsBg: SVGRectElement;
  private readonly drsText: SVGTextElement;
  private readonly gearValueText: SVGTextElement;

  private smoothSpeed = 0;
  private smoothThrottle = 0;
  private smoothBrake = 0;
  private visible = false;
  private soundHooks: HudSoundHooks;

  constructor(options?: {soundHooks?: HudSoundHooks}) {
    this.soundHooks = {...(options?.soundHooks ?? {})};
    this.root = document.createElement('div');
    this.root.className = 'f1-circular-dial hidden';
    this.root.setAttribute('data-testid', 'f1-circular-dial');

    const svg = svgEl('svg', {
      viewBox: '0 0 220 220',
      class: 'f1-circular-dial-svg',
      'aria-label': 'F1 Circular Telemetry Dial',
    });

    svg.appendChild(
      svgEl('circle', {
        cx: CX,
        cy: CY,
        r: 105,
        fill: 'rgba(84, 86, 92, 0.88)',
        stroke: 'rgba(148, 163, 184, 0.25)',
        'stroke-width': 1.2,
      }),
    );

    const speedD = arcPath(CX, CY, 94, -140, 140);
    svg.appendChild(
      svgEl('path', {
        d: speedD,
        fill: 'none',
        stroke: 'rgba(13, 91, 217, 0.42)',
        'stroke-width': 17,
      }),
    );
    this.speedTotalLen = (280 / 360) * 2 * Math.PI * 94;
    this.speedFill = svgEl('path', {
      d: speedD,
      fill: 'none',
      stroke: '#0d5bd9',
      'stroke-width': 17,
      'stroke-dasharray': this.speedTotalLen.toFixed(2),
      'stroke-dashoffset': this.speedTotalLen.toFixed(2),
    });
    svg.appendChild(this.speedFill);

    for (let v = 0; v <= 360; v += 60) {
      const ang = -140 + (v / 360) * 280;
      const [tx, ty] = polar(CX, CY, 94, ang);
      const t = svgEl('text', {
        x: 0,
        y: 3,
        transform: `translate(${tx.toFixed(1)}, ${ty.toFixed(1)}) rotate(${ang.toFixed(1)})`,
        'text-anchor': 'middle',
        fill: '#ffffff',
        'font-family': F1_FONT,
        'font-size': 8.2,
        'font-weight': 400,
      });
      t.textContent = String(v);
      svg.appendChild(t);
    }

    const throtD = arcPath(CX, CY, 74, -136, 36);
    svg.appendChild(
      svgEl('path', {
        d: throtD,
        fill: 'none',
        stroke: 'rgba(22, 163, 74, 0.22)',
        'stroke-width': 15,
        'stroke-linecap': 'butt',
      }),
    );
    this.throttleTotalLen = (172 / 360) * 2 * Math.PI * 74;
    this.throttleFill = svgEl('path', {
      d: throtD,
      fill: 'none',
      stroke: '#16a34a',
      'stroke-width': 15,
      'stroke-dasharray': this.throttleTotalLen.toFixed(2),
      'stroke-dashoffset': this.throttleTotalLen.toFixed(2),
    });
    svg.appendChild(this.throttleFill);

    const brakeD = arcPath(CX, CY, 74, 136, 46);
    svg.appendChild(
      svgEl('path', {
        d: brakeD,
        fill: 'none',
        stroke: 'rgba(220, 38, 38, 0.22)',
        'stroke-width': 15,
        'stroke-linecap': 'butt',
      }),
    );
    this.brakeTotalLen = (90 / 360) * 2 * Math.PI * 74;
    this.brakeFill = svgEl('path', {
      d: brakeD,
      fill: 'none',
      stroke: '#dc2626',
      'stroke-width': 15,
      'stroke-dasharray': this.brakeTotalLen.toFixed(2),
      'stroke-dashoffset': this.brakeTotalLen.toFixed(2),
    });
    svg.appendChild(this.brakeFill);

    const throtLbl = svgEl('text', {
      x: 41,
      y: 112,
      'text-anchor': 'middle',
      fill: '#ffffff',
      'font-family': F1_FONT,
      'font-size': 8.2,
      'font-weight': 400,
      'letter-spacing': 0.5,
      transform: 'rotate(-78 41 112)',
    });
    throtLbl.textContent = 'ACELERADOR';
    const brakeLbl = svgEl('text', {
      x: 179,
      y: 112,
      'text-anchor': 'middle',
      fill: '#ffffff',
      'font-family': F1_FONT,
      'font-size': 8.2,
      'font-weight': 400,
      'letter-spacing': 0.5,
      transform: 'rotate(78 179 112)',
    });
    brakeLbl.textContent = 'FRENO';
    svg.append(throtLbl, brakeLbl);

    this.speedText = svgEl('text', {
      x: CX,
      y: 95,
      'text-anchor': 'middle',
      fill: '#ffffff',
      'font-family': F1_FONT,
      'font-size': 31,
      'font-weight': 700,
    });
    this.speedText.textContent = '0';

    const kmhLbl = svgEl('text', {
      x: CX,
      y: 111,
      'text-anchor': 'middle',
      fill: '#f8fafc',
      'font-family': F1_FONT,
      'font-size': 10.5,
      'font-weight': 400,
      'letter-spacing': 0.7,
    });
    kmhLbl.textContent = 'KM/H';

    this.rpmText = svgEl('text', {
      x: CX,
      y: 133,
      'text-anchor': 'middle',
      fill: '#ffffff',
      'font-family': F1_FONT,
      'font-size': 16.5,
      'font-weight': 400,
    });
    this.rpmText.textContent = '0';

    const rpmLbl = svgEl('text', {
      x: CX,
      y: 146,
      'text-anchor': 'middle',
      fill: '#e2e8f0',
      'font-family': F1_FONT,
      'font-size': 9.8,
      'font-weight': 400,
      'letter-spacing': 0.7,
    });
    rpmLbl.textContent = 'RPM';

    this.drsBg = svgEl('rect', {
      x: CX - 28,
      y: 152,
      width: 56,
      height: 21,
      rx: 5,
      fill: 'rgba(15, 23, 42, 0.85)',
      stroke: 'rgba(148, 163, 184, 0.45)',
      'stroke-width': 1.3,
    });
    this.drsText = svgEl('text', {
      x: CX,
      y: 167,
      'text-anchor': 'middle',
      fill: '#94a3b8',
      'font-family': F1_FONT,
      'font-size': 12.2,
      'font-weight': 700,
      'letter-spacing': 0.6,
    });
    this.drsText.textContent = 'DRS';

    const gearRow = svgEl('text', {
      x: CX,
      y: 194,
      'text-anchor': 'middle',
      fill: '#f1f5f9',
      'font-family': F1_FONT,
      'font-size': 10.2,
      'font-weight': 400,
      'letter-spacing': 0.5,
    });
    gearRow.textContent = 'MARCHA ';
    this.gearValueText = svgEl('tspan', {
      fill: '#ffffff',
      'font-family': F1_FONT,
      'font-size': 15,
      'font-weight': 700,
    });
    this.gearValueText.textContent = 'N';
    gearRow.appendChild(this.gearValueText);

    svg.append(
      this.speedText,
      kmhLbl,
      this.rpmText,
      rpmLbl,
      this.drsBg,
      this.drsText,
      gearRow,
    );

    this.root.appendChild(svg);
  }

  getElement(): HTMLDivElement {
    return this.root;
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

  isVisible(): boolean {
    return this.visible;
  }

  setTelemetry(input: HaloTelemetryInput, dt = 0.016): HaloTelemetryState {
    const state = computeHaloHudState(input);
    const safeDt = Math.max(0.001, Math.min(0.1, Number.isFinite(dt) ? dt : 0.016));
    const k = 1 - Math.exp(-16 * safeDt);

    const speedRatio = Math.max(0, Math.min(1, state.speedKmh / 360));
    this.smoothSpeed += (speedRatio - this.smoothSpeed) * k;
    this.smoothThrottle += (state.throttle - this.smoothThrottle) * k;
    this.smoothBrake += (state.brake - this.smoothBrake) * k;

    this.speedFill.setAttribute(
      'stroke-dashoffset',
      (this.speedTotalLen * (1 - this.smoothSpeed)).toFixed(2),
    );
    this.throttleFill.setAttribute(
      'stroke-dashoffset',
      (this.throttleTotalLen * (1 - this.smoothThrottle)).toFixed(2),
    );
    this.brakeFill.setAttribute(
      'stroke-dashoffset',
      (this.brakeTotalLen * (1 - this.smoothBrake)).toFixed(2),
    );

    this.speedText.textContent = String(state.speedKmh);
    this.rpmText.textContent = String(state.rpm);
    this.gearValueText.textContent = state.gear === 0 ? 'N' : String(state.gear);

    if (state.drsState === 'open') {
      this.drsBg.setAttribute('fill', '#1eff3c');
      this.drsBg.setAttribute('stroke', '#86efac');
      this.drsText.setAttribute('fill', '#041208');
      this.drsText.textContent = 'DRS';
    } else if (state.drsState === 'ready') {
      this.drsBg.setAttribute('fill', 'rgba(245, 158, 11, 0.35)');
      this.drsBg.setAttribute('stroke', '#fbbf24');
      this.drsText.setAttribute('fill', '#fde68a');
      this.drsText.textContent = 'DRS';
    } else {
      this.drsBg.setAttribute('fill', 'rgba(15, 23, 42, 0.85)');
      this.drsBg.setAttribute('stroke', 'rgba(148, 163, 184, 0.38)');
      this.drsText.setAttribute('fill', '#64748b');
      this.drsText.textContent = 'DRS';
    }

    return state;
  }

  dispose(): void {
    this.root.remove();
  }
}
