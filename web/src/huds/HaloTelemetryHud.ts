import {
  computeHaloHudState,
  HALO_BAR_SEGMENTS,
  type HaloTelemetryInput,
  type HaloTelemetryState,
} from './haloTelemetryMath';
import {hudAudio, type HudSoundHooks} from './hudAudio';

const SVG_NS = 'http://www.w3.org/2000/svg';
const F1_FONT = "'Formula1', 'Titillium Web', 'Chakra Petch', sans-serif";
const F1_FONT_WIDE = "'Formula1 Wide', 'Formula1', 'Orbitron', sans-serif";

// Authentic broadcast F1 Halo arch geometry calibrated flush to the 3D Halo hoop
// (100% transparent glass vector — zero background box, hugs halo top & arms)
const VB_W = 1120;
const VB_H = 310;
const POD_CX = 560;
const POD_CY = 116;
const POD_OUTER_R = 80;
const SPEED_RING_R = 70;

const GEAR_LABELS = ['N', '1', '2', '3', '4', '5', '6', '7', '8'] as const;

// Progressive speedometer reddening palette:
// - 250..259 km/h: light coral red
// - >= 260 km/h: deep dark crimson red
const RED_LIGHT_RING = '#ff6b6b';
const RED_LIGHT_TEXT = '#ff7b7b';
const RED_LIGHT_HALO = 'rgba(255, 107, 107, 0.78)';
const RED_DARK_RING = '#dc1418';
const RED_DARK_TEXT = '#e51920';
const RED_DARK_HALO = 'rgba(220, 20, 24, 0.88)';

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

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): [number, number] {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startAngleDeg: number,
  endAngleDeg: number,
): string {
  const [sx, sy] = polarToCartesian(cx, cy, r, startAngleDeg);
  const [ex, ey] = polarToCartesian(cx, cy, r, endAngleDeg);
  const largeArc = Math.abs(endAngleDeg - startAngleDeg) > 180 ? 1 : 0;
  const sweep = endAngleDeg >= startAngleDeg ? 1 : 0;
  return `M ${sx.toFixed(2)} ${sy.toFixed(2)} A ${r} ${r} 0 ${largeArc} ${sweep} ${ex.toFixed(2)} ${ey.toFixed(2)}`;
}

/** Builds a curved concentric fan segment path around (cx, cy) */
function describeFanSegment(
  cx: number,
  cy: number,
  rInner: number,
  rOuter: number,
  a0Deg: number,
  a1Deg: number,
): string {
  const [ix0, iy0] = polarToCartesian(cx, cy, rInner, a0Deg);
  const [ox0, oy0] = polarToCartesian(cx, cy, rOuter, a0Deg);
  const [ox1, oy1] = polarToCartesian(cx, cy, rOuter, a1Deg);
  const [ix1, iy1] = polarToCartesian(cx, cy, rInner, a1Deg);
  const sweepOuter = a1Deg >= a0Deg ? 1 : 0;
  const sweepInner = a1Deg >= a0Deg ? 0 : 1;
  return (
    `M ${ix0.toFixed(1)} ${iy0.toFixed(1)} ` +
    `L ${ox0.toFixed(1)} ${oy0.toFixed(1)} ` +
    `A ${rOuter} ${rOuter} 0 0 ${sweepOuter} ${ox1.toFixed(1)} ${oy1.toFixed(1)} ` +
    `L ${ix1.toFixed(1)} ${iy1.toFixed(1)} ` +
    `A ${rInner} ${rInner} 0 0 ${sweepInner} ${ix0.toFixed(1)} ${iy0.toFixed(1)} Z`
  );
}

/** Evaluates a point & tangent angle along a quadratic Bezier curve */
function evalQuadBezier(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  t: number,
): {x: number; y: number; angleDeg: number} {
  const u = 1 - t;
  const x = u * u * x0 + 2 * u * t * cx + t * t * x1;
  const y = u * u * y0 + 2 * u * t * cy + t * t * y1;
  const dx = 2 * u * (cx - x0) + 2 * t * (x1 - cx);
  const dy = 2 * u * (cy - y0) + 2 * t * (y1 - cy);
  const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
  return {x, y, angleDeg};
}

/**
 * Pure Data-Driven Broadcast F1 Halo Telemetry HUD.
 *
 * - Pure receiver: callers feed `HaloTelemetryInput` via `setTelemetry(input, dt)`.
 * - Arched transparent glass geometry flush on top of the 3D Halo hoop.
 * - 14 curved concentric fan segments for BRAKE (left) & THROTTLE (right) with borderless labels.
 * - Active driver row framed with a sleek team-color rounded border pill (P1 top / P2+ bottom).
 * - Progressive speedometer reddening:
 *   - `< 250 km/h`: neutral crisp broadcast white/cyan
 *   - `250..259 km/h`: light coral red (`#ff6b6b`)
 *   - `>= 260 km/h`: deep dark crimson red (`#dc1418`)
 *   - When DRS is OPEN at `>= 250 km/h`, the outer circular ring still reddens around the
 *     glowing neon-green inner DRS ring + green speed + wide green `DRS` (matching real F1 TV!).
 * - Zero dim gray `DRS` pill when DRS is closed (clean large KM/H + MPH stack).
 * - Right wing: curved `GEARS` with soft glowing white active gear + team-color `RPM x1000` bar.
 */
export class HaloTelemetryHud {
  private readonly root: HTMLDivElement;
  private readonly svg: SVGSVGElement;

  // Outer Halo thin sweep lines + glass outlines
  private readonly outerHaloLine: SVGPathElement;
  private readonly lowerHaloLine: SVGPathElement;
  private readonly leftFrameStroke: SVGPathElement;
  private readonly rightFrameStroke: SVGPathElement;

  // Left wing: P1/P2-aware driver rows + team-color active row pill + compact TURN indicator
  private readonly activeDriverBorder: SVGRectElement;
  private readonly topPosText: SVGTextElement;
  private readonly topNameText: SVGTextElement;
  private readonly bottomPosText: SVGTextElement;
  private readonly bottomNameText: SVGTextElement;
  private readonly turnGroup: SVGGElement;
  private readonly turnLabelText: SVGTextElement;
  private readonly turnNumberText: SVGTextElement;
  private readonly turnArrowLeft: SVGPathElement;
  private readonly turnArrowRight: SVGPathElement;

  // 14-segment curved concentric Brake & Throttle fan stacks
  private readonly brakeSegs: SVGPathElement[] = [];
  private readonly throttleSegs: SVGPathElement[] = [];

  // Center circular speed & DRS pod
  private readonly podOuterRing: SVGCircleElement;
  private readonly podInnerRing: SVGCircleElement;
  private readonly speedArcFill: SVGPathElement;
  private readonly speedArcTotalLen: number;
  private readonly kmhCaption: SVGTextElement;
  private readonly speedKmhText: SVGTextElement;
  private readonly drsHeroText: SVGTextElement;
  private readonly drsReadyPill: SVGRectElement;
  private readonly speedMphText: SVGTextElement;
  private readonly mphCaption: SVGTextElement;
  private readonly ersFillRect: SVGRectElement;

  // Right wing: curved GEARS N..8 + team-color RPM x1000 bar
  private readonly gearGlowPill: SVGRectElement;
  private readonly gearNodes: SVGTextElement[] = [];
  private readonly gearCoords: Array<{x: number; y: number; angle: number}> = [];
  private readonly rpmFillPath: SVGPathElement;
  private readonly rpmTotalLen: number;

  // Visual smoothing only (zero data fabrication)
  private smoothSpeed = 0;
  private smoothRpm = 0;
  private smoothGearX = 0;
  private smoothGearY = 0;
  private smoothGearAngle = 0;
  private gearHighlightReady = false;
  private visible = false;
  private lastState: HaloTelemetryState | null = null;
  private soundHooks: HudSoundHooks;
  private prevDrsOpen = false;
  private prevSpeedAlertRed = false;

  constructor(options?: {soundHooks?: HudSoundHooks}) {
    this.soundHooks = {...(options?.soundHooks ?? {})};
    this.root = document.createElement('div');
    this.root.className = 'f1-halo-hud hidden';
    this.root.setAttribute('data-testid', 'f1-halo-hud');

    this.svg = svgEl('svg', {
      viewBox: `0 0 ${VB_W} ${VB_H}`,
      class: 'f1-halo-hud-svg',
      preserveAspectRatio: 'xMidYMax meet',
      'aria-label': 'F1 Broadcast Halo Telemetry HUD',
    });

    const defs = svgEl('defs');

    // Translucent dark slate broadcast glass for wings
    const wingGlassGrad = svgEl('linearGradient', {
      id: 'haloPureGlassGrad',
      x1: '0%',
      y1: '0%',
      x2: '0%',
      y2: '100%',
    });
    wingGlassGrad.append(
      svgEl('stop', {offset: '0%', 'stop-color': '#0b1824', 'stop-opacity': '0.68'}),
      svgEl('stop', {offset: '100%', 'stop-color': '#050c15', 'stop-opacity': '0.80'}),
    );
    defs.appendChild(wingGlassGrad);

    // Center pod glass: neutral, DRS open green, light red (250..259), dark crimson (>=260)
    const podGlassGrad = svgEl('radialGradient', {
      id: 'haloPurePodGrad',
      cx: '50%',
      cy: '36%',
      r: '70%',
    });
    podGlassGrad.append(
      svgEl('stop', {offset: '0%', 'stop-color': '#122636', 'stop-opacity': '0.84'}),
      svgEl('stop', {offset: '72%', 'stop-color': '#08141f', 'stop-opacity': '0.90'}),
      svgEl('stop', {offset: '100%', 'stop-color': '#040b12', 'stop-opacity': '0.95'}),
    );
    defs.appendChild(podGlassGrad);

    const podDrsGlowGrad = svgEl('radialGradient', {
      id: 'haloPodDrsGrad',
      cx: '50%',
      cy: '45%',
      r: '68%',
    });
    podDrsGlowGrad.append(
      svgEl('stop', {offset: '0%', 'stop-color': '#0f3c26', 'stop-opacity': '0.88'}),
      svgEl('stop', {offset: '68%', 'stop-color': '#072216', 'stop-opacity': '0.92'}),
      svgEl('stop', {offset: '100%', 'stop-color': '#04140d', 'stop-opacity': '0.96'}),
    );
    defs.appendChild(podDrsGlowGrad);

    const podLightRedGrad = svgEl('radialGradient', {
      id: 'haloPodLightRedGrad',
      cx: '50%',
      cy: '45%',
      r: '70%',
    });
    podLightRedGrad.append(
      svgEl('stop', {offset: '0%', 'stop-color': '#4d141a', 'stop-opacity': '0.88'}),
      svgEl('stop', {offset: '68%', 'stop-color': '#2b0a0e', 'stop-opacity': '0.92'}),
      svgEl('stop', {offset: '100%', 'stop-color': '#180507', 'stop-opacity': '0.96'}),
    );
    defs.appendChild(podLightRedGrad);

    const podDarkRedGrad = svgEl('radialGradient', {
      id: 'haloPodDarkRedGrad',
      cx: '50%',
      cy: '45%',
      r: '70%',
    });
    podDarkRedGrad.append(
      svgEl('stop', {offset: '0%', 'stop-color': '#3e0609', 'stop-opacity': '0.92'}),
      svgEl('stop', {offset: '68%', 'stop-color': '#220305', 'stop-opacity': '0.94'}),
      svgEl('stop', {offset: '100%', 'stop-color': '#110203', 'stop-opacity': '0.97'}),
    );
    defs.appendChild(podDarkRedGrad);

    // Glow filters
    const makeGlow = (id: string, stdDev: number) => {
      const f = svgEl('filter', {id, x: '-30%', y: '-30%', width: '160%', height: '160%'});
      f.append(svgEl('feGaussianBlur', {stdDeviation: String(stdDev), result: 'gblur'}));
      const m = svgEl('feMerge');
      m.append(svgEl('feMergeNode', {in: 'gblur'}), svgEl('feMergeNode', {in: 'SourceGraphic'}));
      f.append(m);
      return f;
    };
    defs.append(
      makeGlow('haloDrsGlow', 3.0),
      makeGlow('haloRedLightGlow', 2.8),
      makeGlow('haloRedDarkGlow', 3.6),
      makeGlow('haloSoftWhiteGlow', 3.2),
    );

    // Continuous sleek arched glass wings matching the 3D Halo hoop slope (~19 deg)
    const leftWingPathD =
      'M 102 238 Q 254 176 404 128 Q 413 125 415 135 L 434 196 Q 436 204 428 207 Q 280 248 132 302 Q 120 306 115 295 L 97 251 Q 93 242 102 238 Z';
    const rightWingPathD =
      'M 716 128 Q 866 176 1018 238 Q 1027 242 1023 251 L 1005 295 Q 1000 306 988 302 Q 840 248 692 207 Q 684 204 686 196 L 705 135 Q 707 125 716 128 Z';

    const leftClip = svgEl('clipPath', {id: 'haloLeftWingClip'});
    leftClip.appendChild(svgEl('path', {d: leftWingPathD}));
    defs.appendChild(leftClip);

    const rightClip = svgEl('clipPath', {id: 'haloRightWingClip'});
    rightClip.appendChild(svgEl('path', {d: rightWingPathD}));
    defs.appendChild(rightClip);

    const podClip = svgEl('clipPath', {id: 'haloCenterPodClip'});
    podClip.appendChild(svgEl('circle', {cx: POD_CX, cy: POD_CY, r: POD_OUTER_R - 2}));
    defs.appendChild(podClip);

    defs.appendChild(
      svgEl('path', {
        id: 'haloPureGearsTitlePath',
        d: 'M 728 145 Q 862 187 996 248',
      }),
    );
    defs.appendChild(
      svgEl('path', {
        id: 'haloPureRpmTitlePath',
        d: 'M 714 198 Q 846 240 976 300',
      }),
    );

    this.svg.appendChild(defs);

    // =========================================================================
    // LAYER 1: ICONIC THIN FLOATING OUTER & LOWER HALO SWEEP ARCS
    // =========================================================================
    this.outerHaloLine = svgEl('path', {
      d: 'M 102 234 Q 254 170 406 122 C 468 98, 502 22, 560 22 C 618 22, 652 98, 714 122 Q 866 170 1018 234',
      fill: 'none',
      stroke: 'rgba(200, 236, 255, 0.48)',
      'stroke-width': 1.8,
      'stroke-linecap': 'round',
    });
    this.svg.appendChild(this.outerHaloLine);

    this.lowerHaloLine = svgEl('path', {
      d: 'M 126 303 Q 560 104 994 303',
      fill: 'none',
      stroke: 'rgba(200, 236, 255, 0.34)',
      'stroke-width': 1.5,
      'stroke-linecap': 'round',
    });
    this.svg.appendChild(this.lowerHaloLine);

    // =========================================================================
    // LAYER 2: TRANSLUCENT DARK GLASS WINGS
    // =========================================================================
    this.svg.appendChild(
      svgEl('path', {
        d: leftWingPathD,
        fill: 'url(#haloPureGlassGrad)',
      }),
    );
    this.leftFrameStroke = svgEl('path', {
      d: leftWingPathD,
      fill: 'none',
      stroke: 'rgba(148, 226, 255, 0.38)',
      'stroke-width': 1.35,
    });
    this.svg.appendChild(this.leftFrameStroke);

    this.svg.appendChild(
      svgEl('path', {
        d: rightWingPathD,
        fill: 'url(#haloPureGlassGrad)',
      }),
    );
    this.rightFrameStroke = svgEl('path', {
      d: rightWingPathD,
      fill: 'none',
      stroke: 'rgba(148, 226, 255, 0.38)',
      'stroke-width': 1.35,
    });
    this.svg.appendChild(this.rightFrameStroke);

    // =========================================================================
    // LAYER 3: LEFT WING — TEAM-BORDERED DRIVER ROWS + PROPORTIONAL TURN
    // =========================================================================
    const leftContent = svgEl('g', {'clip-path': 'url(#haloLeftWingClip)'});

    const driverGroup = svgEl('g', {transform: 'translate(230, 222) rotate(-19.5)'});

    // Sleek team-color rounded outline pill around whichever driver row is active (matches real F1 TV!)
    this.activeDriverBorder = svgEl('rect', {
      x: -102,
      y: 2,
      width: 196,
      height: 25,
      rx: 6,
      fill: 'rgba(4, 10, 18, 0.28)',
      stroke: '#38bdf8',
      'stroke-width': 1.8,
    });
    driverGroup.appendChild(this.activeDriverBorder);

    // Top row (active driver when P1, or car ahead when P2+)
    this.topPosText = svgEl('text', {
      x: -88,
      y: -9,
      'text-anchor': 'start',
      fill: 'rgba(203, 213, 225, 0.80)',
      'font-family': F1_FONT,
      'font-size': 12.5,
      'font-weight': 400,
    });
    this.topNameText = svgEl('text', {
      x: -58,
      y: -9,
      'text-anchor': 'start',
      fill: 'rgba(226, 232, 240, 0.85)',
      'font-family': F1_FONT,
      'font-size': 13.5,
      'font-weight': 400,
      'letter-spacing': 0.35,
    });
    driverGroup.append(this.topPosText, this.topNameText);

    // Bottom row (P2 behind when P1, or active driver when P2+)
    this.bottomPosText = svgEl('text', {
      x: -88,
      y: 19,
      'text-anchor': 'start',
      fill: '#ffffff',
      'font-family': F1_FONT,
      'font-size': 13.5,
      'font-weight': 700,
    });
    this.bottomNameText = svgEl('text', {
      x: -58,
      y: 19,
      'text-anchor': 'start',
      fill: '#ffffff',
      'font-family': F1_FONT,
      'font-size': 14,
      'font-weight': 700,
      'letter-spacing': 0.3,
    });
    driverGroup.append(this.bottomPosText, this.bottomNameText);
    leftContent.appendChild(driverGroup);

    // Compact proportional TURN block on the inner edge of the left wing (hidden on straights)
    this.turnGroup = svgEl('g', {
      transform: 'translate(376, 174) rotate(-14.5)',
      opacity: 0,
    });

    this.turnArrowLeft = svgEl('path', {
      d: 'M 4 -12 L 4 -18 Q 4 -22 0 -22 L -7 -22 M -3.5 -25.5 L -7.5 -22 L -3.5 -18.5',
      fill: 'none',
      stroke: '#e2e8f0',
      'stroke-width': 2.1,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      opacity: 0,
    });
    this.turnArrowRight = svgEl('path', {
      d: 'M -4 -12 L -4 -18 Q -4 -22 0 -22 L 7 -22 M 3.5 -25.5 L 7.5 -22 L 3.5 -18.5',
      fill: 'none',
      stroke: '#e2e8f0',
      'stroke-width': 2.1,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      opacity: 0,
    });
    this.turnGroup.append(this.turnArrowLeft, this.turnArrowRight);

    this.turnLabelText = svgEl('text', {
      x: 0,
      y: 0,
      'text-anchor': 'middle',
      fill: 'rgba(226, 232, 240, 0.90)',
      'font-family': F1_FONT,
      'font-size': 9.5,
      'font-weight': 700,
      'letter-spacing': 0.7,
    });
    this.turnLabelText.textContent = 'CURVA';

    this.turnNumberText = svgEl('text', {
      x: 0,
      y: 20,
      'text-anchor': 'middle',
      fill: '#ffffff',
      'font-family': F1_FONT,
      'font-size': 18.5,
      'font-weight': 700,
    });
    this.turnGroup.append(this.turnLabelText, this.turnNumberText);
    leftContent.appendChild(this.turnGroup);

    this.svg.appendChild(leftContent);

    // =========================================================================
    // LAYER 4: 14-SEGMENT CURVED CONCENTRIC BRAKE & THROTTLE FAN BARS
    // =========================================================================
    const FAN_R_IN = 89;
    const FAN_R_OUT = 136;
    const FAN_START_DEG = 133; // bottom
    const FAN_END_DEG = 90; // top
    const FAN_SPAN = FAN_START_DEG - FAN_END_DEG;

    // Subtle concentric housing rails hugging the pod
    const brakeHousing = svgEl('path', {
      d: describeFanSegment(POD_CX, POD_CY, FAN_R_IN - 2, FAN_R_OUT + 2, -FAN_START_DEG - 1.5, -FAN_END_DEG + 1.5),
      fill: 'rgba(6, 14, 22, 0.56)',
    });
    this.svg.appendChild(brakeHousing);

    for (let i = 0; i < HALO_BAR_SEGMENTS; i++) {
      const a0 = -(FAN_START_DEG - (i / HALO_BAR_SEGMENTS) * FAN_SPAN);
      const a1 = -(FAN_START_DEG - ((i + 0.72) / HALO_BAR_SEGMENTS) * FAN_SPAN);
      const seg = svgEl('path', {
        d: describeFanSegment(POD_CX, POD_CY, FAN_R_IN, FAN_R_OUT, a0, a1),
        fill: 'rgba(100, 116, 139, 0.24)',
      });
      this.svg.appendChild(seg);
      this.brakeSegs.push(seg);
    }

    // Borderless crisp broadcast white BRAKE caption (dark outline keeps it crisp over white liveries)
    const brakeCaption = svgEl('text', {
      x: 0,
      y: 0,
      transform: 'translate(454, 211) rotate(-13.5)',
      'text-anchor': 'middle',
      fill: '#ffffff',
      stroke: 'rgba(4, 10, 18, 0.88)',
      'stroke-width': 2.6,
      'paint-order': 'stroke',
      'font-family': F1_FONT,
      'font-size': 9.4,
      'font-weight': 700,
      'letter-spacing': 0.65,
    });
    brakeCaption.textContent = 'FRENO';
    this.svg.appendChild(brakeCaption);

    const throttleHousing = svgEl('path', {
      d: describeFanSegment(POD_CX, POD_CY, FAN_R_IN - 2, FAN_R_OUT + 2, FAN_START_DEG + 1.5, FAN_END_DEG - 1.5),
      fill: 'rgba(6, 14, 22, 0.56)',
    });
    this.svg.appendChild(throttleHousing);

    for (let i = 0; i < HALO_BAR_SEGMENTS; i++) {
      const a0 = FAN_START_DEG - (i / HALO_BAR_SEGMENTS) * FAN_SPAN;
      const a1 = FAN_START_DEG - ((i + 0.72) / HALO_BAR_SEGMENTS) * FAN_SPAN;
      const seg = svgEl('path', {
        d: describeFanSegment(POD_CX, POD_CY, FAN_R_IN, FAN_R_OUT, a0, a1),
        fill: 'rgba(100, 116, 139, 0.24)',
      });
      this.svg.appendChild(seg);
      this.throttleSegs.push(seg);
    }

    // Borderless crisp broadcast white THROTTLE caption (dark outline keeps it crisp over white liveries)
    const throttleCaption = svgEl('text', {
      x: 0,
      y: 0,
      transform: 'translate(666, 211) rotate(13.5)',
      'text-anchor': 'middle',
      fill: '#ffffff',
      stroke: 'rgba(4, 10, 18, 0.88)',
      'stroke-width': 2.6,
      'paint-order': 'stroke',
      'font-family': F1_FONT,
      'font-size': 9.4,
      'font-weight': 700,
      'letter-spacing': 0.55,
    });
    throttleCaption.textContent = 'ACEL.';
    this.svg.appendChild(throttleCaption);

    // =========================================================================
    // LAYER 5: CENTER CIRCULAR SPEED & DRS POD (DUAL-RING 250+ RED / DRS GREEN)
    // =========================================================================
    this.podOuterRing = svgEl('circle', {
      cx: POD_CX,
      cy: POD_CY,
      r: POD_OUTER_R,
      fill: 'url(#haloPurePodGrad)',
      stroke: 'rgba(148, 226, 255, 0.65)',
      'stroke-width': 3.6,
    });
    this.svg.appendChild(this.podOuterRing);

    this.podInnerRing = svgEl('circle', {
      cx: POD_CX,
      cy: POD_CY,
      r: SPEED_RING_R,
      fill: 'none',
      stroke: 'rgba(148, 163, 184, 0.26)',
      'stroke-width': 4.4,
    });
    this.svg.appendChild(this.podInnerRing);

    const speedArcD = describeArc(POD_CX, POD_CY, SPEED_RING_R, -138, 138);
    this.speedArcTotalLen = (276 / 360) * 2 * Math.PI * SPEED_RING_R;
    this.speedArcFill = svgEl('path', {
      d: speedArcD,
      fill: 'none',
      stroke: '#e2e8f0',
      'stroke-width': 4.8,
      'stroke-linecap': 'round',
      'stroke-dasharray': this.speedArcTotalLen.toFixed(1),
      'stroke-dashoffset': this.speedArcTotalLen.toFixed(1),
    });
    this.svg.appendChild(this.speedArcFill);

    const podGroup = svgEl('g', {'clip-path': 'url(#haloCenterPodClip)'});

    this.kmhCaption = svgEl('text', {
      x: POD_CX,
      y: 66,
      'text-anchor': 'middle',
      fill: 'rgba(226, 232, 240, 0.90)',
      'font-family': F1_FONT,
      'font-size': 8.5,
      'font-weight': 400,
      'letter-spacing': 0.85,
    });
    this.kmhCaption.textContent = 'KM/H';
    podGroup.appendChild(this.kmhCaption);

    this.speedKmhText = svgEl('text', {
      x: POD_CX,
      y: 110,
      'text-anchor': 'middle',
      fill: '#ffffff',
      'font-family': F1_FONT,
      'font-size': 35,
      'font-weight': 700,
      'letter-spacing': 0.2,
    });
    this.speedKmhText.textContent = '0';
    podGroup.appendChild(this.speedKmhText);

    // Amber pill ONLY shown when drsState === 'ready' (hidden completely when closed or open!)
    this.drsReadyPill = svgEl('rect', {
      x: POD_CX - 46,
      y: 105,
      width: 92,
      height: 21,
      rx: 10.5,
      fill: 'rgba(234, 179, 8, 0.22)',
      stroke: 'rgba(250, 204, 21, 0.78)',
      'stroke-width': 1.1,
      opacity: 0,
    });
    podGroup.appendChild(this.drsReadyPill);

    // Wide neon-green DRS text when OPEN, or amber DRS READY; hidden completely when CLOSED!
    this.drsHeroText = svgEl('text', {
      x: POD_CX,
      y: 124,
      'text-anchor': 'middle',
      fill: '#4ade80',
      'font-family': F1_FONT_WIDE,
      'font-size': 21,
      'font-weight': 700,
      'letter-spacing': 1.0,
      opacity: 0,
    });
    this.drsHeroText.textContent = '';
    podGroup.appendChild(this.drsHeroText);

    this.speedMphText = svgEl('text', {
      x: POD_CX,
      y: 147,
      'text-anchor': 'middle',
      fill: '#e2e8f0',
      'font-family': F1_FONT,
      'font-size': 21,
      'font-weight': 700,
    });
    this.speedMphText.textContent = '0';
    podGroup.appendChild(this.speedMphText);

    this.mphCaption = svgEl('text', {
      x: POD_CX,
      y: 162,
      'text-anchor': 'middle',
      fill: 'rgba(203, 213, 225, 0.88)',
      'font-family': F1_FONT,
      'font-size': 8.2,
      'font-weight': 400,
      'letter-spacing': 0.85,
    });
    this.mphCaption.textContent = 'MPH';
    podGroup.appendChild(this.mphCaption);

    // Subtle slim ERS battery micro-bar tucked neatly at pod base
    podGroup.appendChild(
      svgEl('rect', {
        x: POD_CX - 25,
        y: 173,
        width: 50,
        height: 4.5,
        rx: 2.25,
        fill: 'rgba(15, 23, 42, 0.86)',
        stroke: 'rgba(148, 163, 184, 0.28)',
        'stroke-width': 0.7,
      }),
    );
    this.ersFillRect = svgEl('rect', {
      x: POD_CX - 24,
      y: 173.8,
      width: 48,
      height: 2.9,
      rx: 1.45,
      fill: '#38bdf8',
    });
    podGroup.appendChild(this.ersFillRect);

    this.svg.appendChild(podGroup);

    // =========================================================================
    // LAYER 6: RIGHT WING — CURVED GEARS N 1..8 (GLOWING ACTIVE) + RPM x1000
    // =========================================================================
    const rightContent = svgEl('g', {'clip-path': 'url(#haloRightWingClip)'});

    const gearsTitle = svgEl('text', {
      fill: 'rgba(226, 232, 240, 0.90)',
      'font-family': F1_FONT,
      'font-size': 9,
      'font-weight': 700,
      'letter-spacing': 1.0,
    });
    const gearsTitleTp = svgEl('textPath', {
      href: '#haloPureGearsTitlePath',
      startOffset: '50%',
      'text-anchor': 'middle',
    });
    gearsTitleTp.textContent = 'MARCHAS';
    gearsTitle.appendChild(gearsTitleTp);
    rightContent.appendChild(gearsTitle);

    // Sleek soft frosted white glow behind the active gear (NO clunky solid blue square!)
    this.gearGlowPill = svgEl('rect', {
      x: -11,
      y: -12.5,
      width: 22,
      height: 23,
      rx: 7,
      fill: 'rgba(255, 255, 255, 0.22)',
      stroke: 'rgba(255, 255, 255, 0.42)',
      'stroke-width': 0.9,
      filter: 'url(#haloSoftWhiteGlow)',
    });
    rightContent.appendChild(this.gearGlowPill);

    for (let i = 0; i < GEAR_LABELS.length; i++) {
      const t = i / (GEAR_LABELS.length - 1);
      const pt = evalQuadBezier(722, 164, 858, 206, 988, 268, t);
      this.gearCoords.push({x: pt.x, y: pt.y, angle: pt.angleDeg});
      const gText = svgEl('text', {
        x: 0,
        y: 5.5,
        transform: `translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)}) rotate(${pt.angleDeg.toFixed(1)})`,
        'text-anchor': 'middle',
        fill: 'rgba(226, 232, 240, 0.62)',
        'font-family': F1_FONT,
        'font-size': 13.5,
        'font-weight': 700,
      });
      gText.textContent = GEAR_LABELS[i];
      rightContent.appendChild(gText);
      this.gearNodes.push(gText);
    }

    const rpmPathD = 'M 712 184 Q 846 226 978 289';
    rightContent.appendChild(
      svgEl('path', {
        d: rpmPathD,
        fill: 'none',
        stroke: 'rgba(148, 163, 184, 0.26)',
        'stroke-width': 4.4,
        'stroke-linecap': 'round',
      }),
    );

    this.rpmTotalLen = 290;
    this.rpmFillPath = svgEl('path', {
      d: rpmPathD,
      fill: 'none',
      stroke: '#e10600',
      'stroke-width': 4.6,
      'stroke-linecap': 'round',
      'stroke-dasharray': this.rpmTotalLen.toFixed(1),
      'stroke-dashoffset': this.rpmTotalLen.toFixed(1),
    });
    rightContent.appendChild(this.rpmFillPath);

    const rpmZero = svgEl('text', {
      x: 703,
      y: 196,
      fill: 'rgba(226, 232, 240, 0.90)',
      'font-family': F1_FONT,
      'font-size': 9,
      'font-weight': 400,
    });
    rpmZero.textContent = '0';
    rightContent.appendChild(rpmZero);

    const rpmMax = svgEl('text', {
      x: 974,
      y: 300,
      'text-anchor': 'end',
      fill: 'rgba(226, 232, 240, 0.90)',
      'font-family': F1_FONT,
      'font-size': 9,
      'font-weight': 400,
    });
    rpmMax.textContent = '15';
    rightContent.appendChild(rpmMax);

    const rpmTitle = svgEl('text', {
      fill: 'rgba(226, 232, 240, 0.88)',
      'font-family': F1_FONT,
      'font-size': 9,
      'font-weight': 400,
      'letter-spacing': 0.8,
    });
    const rpmTitleTp = svgEl('textPath', {
      href: '#haloPureRpmTitlePath',
      startOffset: '50%',
      'text-anchor': 'middle',
    });
    rpmTitleTp.textContent = 'RPM x1000';
    rpmTitle.appendChild(rpmTitleTp);
    rightContent.appendChild(rpmTitle);

    this.svg.appendChild(rightContent);
    this.root.appendChild(this.svg);
  }

  getElement(): HTMLDivElement {
    return this.root;
  }

  isVisible(): boolean {
    return this.visible;
  }

  getLastState(): HaloTelemetryState | null {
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
      if (visible) {
        if (this.soundHooks.start !== undefined) {
          hudAudio.playSlot(this.soundHooks.start);
        }
      } else {
        if (this.soundHooks.end !== undefined) {
          hudAudio.playSlot(this.soundHooks.end);
        }
      }
    }
  }

  /**
   * Pure data receiver: accepts external `HaloTelemetryInput` and updates
   * every gauge smoothly without creating or inventing any telemetry.
   */
  setTelemetry(input: HaloTelemetryInput, dt = 0.016): HaloTelemetryState {
    const state = computeHaloHudState(input);
    this.lastState = state;
    const safeDt = Math.min(Math.max(Number.isFinite(dt) ? dt : 0.016, 0.001), 0.1);

    // 1. P1/P2-aware Left-Wing Driver Rows + sleek team-color active border pill
    this.activeDriverBorder.setAttribute('stroke', state.teamColor);
    this.activeDriverBorder.setAttribute('y', state.topRowIsActive ? '-26' : '2');

    const styleRow = (
      posEl: SVGTextElement,
      nameEl: SVGTextElement,
      posText: string,
      nameText: string,
      isActive: boolean,
    ) => {
      const display = nameText.slice(0, 12);
      posEl.textContent = posText;
      nameEl.textContent = display;
      if (isActive) {
        posEl.setAttribute('fill', '#ffffff');
        posEl.setAttribute('font-family', F1_FONT);
        posEl.setAttribute('font-size', '13.5');
        posEl.setAttribute('font-weight', '700');
        nameEl.setAttribute('fill', '#ffffff');
        nameEl.setAttribute('font-family', F1_FONT);
        nameEl.setAttribute('font-size', display.length > 9 ? '12.5' : '14');
        nameEl.setAttribute('font-weight', '700');
      } else {
        posEl.setAttribute('fill', 'rgba(203, 213, 225, 0.78)');
        posEl.setAttribute('font-family', F1_FONT);
        posEl.setAttribute('font-size', '12');
        posEl.setAttribute('font-weight', '400');
        nameEl.setAttribute('fill', 'rgba(226, 232, 240, 0.80)');
        nameEl.setAttribute('font-family', F1_FONT);
        nameEl.setAttribute('font-size', display.length > 9 ? '11.5' : '13');
        nameEl.setAttribute('font-weight', '400');
      }
    };

    styleRow(
      this.topPosText,
      this.topNameText,
      state.topRowPositionText,
      state.topRowName,
      state.topRowIsActive,
    );
    styleRow(
      this.bottomPosText,
      this.bottomNameText,
      state.bottomRowPositionText,
      state.bottomRowName,
      state.bottomRowIsActive,
    );

    // 2. Compact Proportional TURN indicator — hidden completely on straightaways
    const hasTurn = state.turnNumber !== null;
    this.turnGroup.setAttribute('opacity', hasTurn ? '1' : '0');
    if (hasTurn) {
      this.turnLabelText.textContent = state.turnLabel;
      this.turnNumberText.textContent = String(state.turnNumber);
      this.turnArrowLeft.setAttribute('opacity', state.turnDirection === 'left' ? '1' : '0');
      this.turnArrowRight.setAttribute('opacity', state.turnDirection === 'right' ? '1' : '0');
    } else {
      this.turnNumberText.textContent = '';
      this.turnArrowLeft.setAttribute('opacity', '0');
      this.turnArrowRight.setAttribute('opacity', '0');
    }

    // 3. 14-segment curved concentric Brake & Throttle fan bars
    const highThreshold = Math.floor(HALO_BAR_SEGMENTS * 0.7);
    for (let i = 0; i < HALO_BAR_SEGMENTS; i++) {
      const lit = i < state.brakeSegments;
      this.brakeSegs[i].setAttribute(
        'fill',
        lit ? (i >= highThreshold ? '#ff2a3c' : '#ef4444') : 'rgba(100, 116, 139, 0.22)',
      );
    }
    for (let i = 0; i < HALO_BAR_SEGMENTS; i++) {
      const lit = i < state.throttleSegments;
      this.throttleSegs[i].setAttribute(
        'fill',
        lit ? (i >= highThreshold ? '#4ade80' : '#22c55e') : 'rgba(100, 116, 139, 0.22)',
      );
    }

    // 4. Center Circular Pod: Dual-Ring Progressive Reddening (250..259 light, >=260 dark) + DRS Open
    const speedLerp = 1 - Math.exp(-18 * safeDt);
    this.smoothSpeed += (state.speedNormalized - this.smoothSpeed) * speedLerp;
    const speedDash = this.speedArcTotalLen * (1 - this.smoothSpeed);
    this.speedArcFill.setAttribute('stroke-dashoffset', speedDash.toFixed(1));
    this.speedKmhText.textContent = String(state.speedKmh);
    this.speedMphText.textContent = String(state.speedMph);

    const isRedDark = state.speedRedStage === 'dark';
    const isRedLight = state.speedRedStage === 'light';
    const isRedAny = isRedDark || isRedLight;
    const redRingStroke = isRedDark ? RED_DARK_RING : RED_LIGHT_RING;
    const redTextFill = isRedDark ? RED_DARK_TEXT : RED_LIGHT_TEXT;
    const redHaloStroke = isRedDark ? RED_DARK_HALO : RED_LIGHT_HALO;
    const redGlowFilter = isRedDark ? 'url(#haloRedDarkGlow)' : 'url(#haloRedLightGlow)';

    if (state.drsState === 'open') {
      // DRS OPEN: Outer halo sweep & inner circle glow electric green, AND if speed >= 250 km/h
      // the outer pod ring STILL reddens (light coral 250..259, dark crimson >= 260 — matching image_f7defce1.png!)
      this.outerHaloLine.setAttribute('stroke', '#4ade80');
      this.outerHaloLine.setAttribute('filter', 'url(#haloDrsGlow)');
      this.lowerHaloLine.setAttribute('stroke', 'rgba(74, 222, 128, 0.58)');
      this.leftFrameStroke.setAttribute('stroke', 'rgba(74, 222, 128, 0.56)');
      this.rightFrameStroke.setAttribute('stroke', 'rgba(74, 222, 128, 0.56)');

      this.podOuterRing.setAttribute('fill', 'url(#haloPodDrsGrad)');
      this.podOuterRing.setAttribute('stroke', isRedAny ? redRingStroke : '#4ade80');
      this.podOuterRing.setAttribute('filter', isRedAny ? redGlowFilter : 'url(#haloDrsGlow)');

      this.podInnerRing.setAttribute('stroke', 'rgba(74, 222, 128, 0.85)');
      this.speedArcFill.setAttribute('stroke', '#4ade80');

      this.kmhCaption.setAttribute('y', '65');
      this.kmhCaption.setAttribute('fill', '#bbf7d0');
      this.speedKmhText.setAttribute('y', '94');
      this.speedKmhText.setAttribute('font-size', '26');
      this.speedKmhText.setAttribute('fill', '#6ee7a0');
      this.speedKmhText.removeAttribute('filter');

      this.drsReadyPill.setAttribute('opacity', '0');
      this.drsHeroText.textContent = 'DRS';
      this.drsHeroText.setAttribute('opacity', '1');
      this.drsHeroText.setAttribute('font-family', F1_FONT_WIDE);
      this.drsHeroText.setAttribute('font-size', '22');
      this.drsHeroText.setAttribute('y', '124');
      this.drsHeroText.setAttribute('fill', '#4ade80');
      this.drsHeroText.setAttribute('filter', 'url(#haloDrsGlow)');

      this.speedMphText.setAttribute('y', '151');
      this.speedMphText.setAttribute('font-size', '18');
      this.speedMphText.setAttribute('fill', '#6ee7a0');
      this.mphCaption.setAttribute('y', '163');
    } else if (state.drsState === 'ready') {
      // DRS READY (only when NOT braking): subtle amber badge; outer ring still reddens if >= 250
      this.outerHaloLine.setAttribute('stroke', isRedAny ? redHaloStroke : 'rgba(148, 226, 255, 0.65)');
      if (isRedAny) this.outerHaloLine.setAttribute('filter', redGlowFilter);
      else this.outerHaloLine.removeAttribute('filter');

      this.lowerHaloLine.setAttribute('stroke', isRedAny ? redHaloStroke : 'rgba(148, 226, 255, 0.34)');
      this.leftFrameStroke.setAttribute('stroke', 'rgba(148, 226, 255, 0.40)');
      this.rightFrameStroke.setAttribute('stroke', 'rgba(148, 226, 255, 0.40)');

      this.podOuterRing.setAttribute(
        'fill',
        isRedDark ? 'url(#haloPodDarkRedGrad)' : isRedLight ? 'url(#haloPodLightRedGrad)' : 'url(#haloPurePodGrad)',
      );
      this.podOuterRing.setAttribute('stroke', isRedAny ? redRingStroke : '#facc15');
      if (isRedAny) this.podOuterRing.setAttribute('filter', redGlowFilter);
      else this.podOuterRing.removeAttribute('filter');

      this.podInnerRing.setAttribute('stroke', isRedAny ? redHaloStroke : 'rgba(148, 163, 184, 0.26)');
      this.speedArcFill.setAttribute('stroke', isRedAny ? redRingStroke : '#e2e8f0');

      this.kmhCaption.setAttribute('y', '64');
      this.kmhCaption.setAttribute('fill', 'rgba(226, 232, 240, 0.90)');
      this.speedKmhText.setAttribute('y', '96');
      this.speedKmhText.setAttribute('font-size', '28');
      this.speedKmhText.setAttribute('fill', isRedAny ? redTextFill : '#ffffff');
      if (isRedAny) this.speedKmhText.setAttribute('filter', redGlowFilter);
      else this.speedKmhText.removeAttribute('filter');

      this.drsReadyPill.setAttribute('opacity', '1');
      this.drsHeroText.textContent = 'DRS LISTO';
      this.drsHeroText.setAttribute('opacity', '1');
      this.drsHeroText.setAttribute('font-family', F1_FONT);
      this.drsHeroText.setAttribute('font-size', '9.5');
      this.drsHeroText.setAttribute('y', '119');
      this.drsHeroText.setAttribute('fill', '#fde047');
      this.drsHeroText.removeAttribute('filter');

      this.speedMphText.setAttribute('y', '151');
      this.speedMphText.setAttribute('font-size', '18');
      this.speedMphText.setAttribute('fill', isRedAny ? redTextFill : '#e2e8f0');
      this.mphCaption.setAttribute('y', '163');
    } else {
      // DRS CLOSED: NO gray DRS pill! Clean centered large KM/H + MPH stack (like image_de91c46f.png)
      this.drsReadyPill.setAttribute('opacity', '0');
      this.drsHeroText.setAttribute('opacity', '0');
      this.drsHeroText.textContent = '';

      this.kmhCaption.setAttribute('y', '69');
      this.speedKmhText.setAttribute('y', '111');
      this.speedKmhText.setAttribute('font-size', '35');
      this.speedMphText.setAttribute('y', '147');
      this.speedMphText.setAttribute('font-size', '21');
      this.mphCaption.setAttribute('y', '161');

      if (isRedAny) {
        this.outerHaloLine.setAttribute('stroke', redHaloStroke);
        this.outerHaloLine.setAttribute('filter', redGlowFilter);
        this.lowerHaloLine.setAttribute('stroke', redHaloStroke);
        this.leftFrameStroke.setAttribute(
          'stroke',
          isRedDark ? 'rgba(220, 20, 24, 0.56)' : 'rgba(255, 107, 107, 0.48)',
        );
        this.rightFrameStroke.setAttribute(
          'stroke',
          isRedDark ? 'rgba(220, 20, 24, 0.56)' : 'rgba(255, 107, 107, 0.48)',
        );
        this.podOuterRing.setAttribute(
          'fill',
          isRedDark ? 'url(#haloPodDarkRedGrad)' : 'url(#haloPodLightRedGrad)',
        );
        this.podOuterRing.setAttribute('stroke', redRingStroke);
        this.podOuterRing.setAttribute('filter', redGlowFilter);
        this.podInnerRing.setAttribute(
          'stroke',
          isRedDark ? 'rgba(220, 20, 24, 0.58)' : 'rgba(255, 107, 107, 0.48)',
        );
        this.speedArcFill.setAttribute('stroke', redRingStroke);
        this.kmhCaption.setAttribute('fill', 'rgba(254, 202, 202, 0.90)');
        this.speedKmhText.setAttribute('fill', redTextFill);
        this.speedKmhText.setAttribute('filter', redGlowFilter);
        this.speedMphText.setAttribute('fill', redTextFill);
      } else {
        this.outerHaloLine.setAttribute('stroke', 'rgba(148, 226, 255, 0.58)');
        this.outerHaloLine.removeAttribute('filter');
        this.lowerHaloLine.setAttribute('stroke', 'rgba(148, 226, 255, 0.30)');
        this.leftFrameStroke.setAttribute('stroke', 'rgba(148, 226, 255, 0.38)');
        this.rightFrameStroke.setAttribute('stroke', 'rgba(148, 226, 255, 0.38)');
        this.podOuterRing.setAttribute('fill', 'url(#haloPurePodGrad)');
        this.podOuterRing.setAttribute('stroke', 'rgba(148, 226, 255, 0.65)');
        this.podOuterRing.removeAttribute('filter');
        this.podInnerRing.setAttribute('stroke', 'rgba(148, 163, 184, 0.26)');
        this.speedArcFill.setAttribute('stroke', '#e2e8f0');
        this.kmhCaption.setAttribute('fill', 'rgba(226, 232, 240, 0.90)');
        this.speedKmhText.setAttribute('fill', '#ffffff');
        this.speedKmhText.removeAttribute('filter');
        this.speedMphText.setAttribute('fill', '#e2e8f0');
      }
    }

    if (this.visible && this.soundHooks.alert !== undefined) {
      if ((state.drsOpen && !this.prevDrsOpen) || (state.speedAlertRed && !this.prevSpeedAlertRed)) {
        hudAudio.playSlot(this.soundHooks.alert);
      }
    }
    this.prevDrsOpen = state.drsOpen;
    this.prevSpeedAlertRed = state.speedAlertRed;

    const ersW = Math.max(0, Math.min(48, (state.ersBatteryPct / 100) * 48));
    this.ersFillRect.setAttribute('width', ersW.toFixed(1));
    this.ersFillRect.setAttribute(
      'fill',
      state.batteryBand === 'critical'
        ? '#ef4444'
        : state.batteryBand === 'low'
          ? '#facc15'
          : state.drsState === 'open'
            ? '#4ade80'
            : '#38bdf8',
    );

    // 5. Right Wing: Sleek Glowing White Active Gear & Team-Color Curved RPM Bar
    const gIdx = Math.max(0, Math.min(GEAR_LABELS.length - 1, state.gear));
    const targetCoord = this.gearCoords[gIdx];
    if (!this.gearHighlightReady) {
      this.smoothGearX = targetCoord.x;
      this.smoothGearY = targetCoord.y;
      this.smoothGearAngle = targetCoord.angle;
      this.gearHighlightReady = true;
    } else {
      const k = 1 - Math.exp(-22 * safeDt);
      this.smoothGearX += (targetCoord.x - this.smoothGearX) * k;
      this.smoothGearY += (targetCoord.y - this.smoothGearY) * k;
      this.smoothGearAngle += (targetCoord.angle - this.smoothGearAngle) * k;
    }
    this.gearGlowPill.setAttribute(
      'transform',
      `translate(${this.smoothGearX.toFixed(1)}, ${this.smoothGearY.toFixed(1)}) rotate(${this.smoothGearAngle.toFixed(1)})`,
    );
    this.gearGlowPill.setAttribute(
      'fill',
      state.rpmBand === 'shift' ? 'rgba(239, 68, 68, 0.34)' : 'rgba(255, 255, 255, 0.22)',
    );
    this.gearGlowPill.setAttribute(
      'stroke',
      state.rpmBand === 'shift' ? 'rgba(248, 113, 113, 0.65)' : 'rgba(255, 255, 255, 0.45)',
    );

    for (let i = 0; i < this.gearNodes.length; i++) {
      const active = i === gIdx;
      this.gearNodes[i].setAttribute('fill', active ? '#ffffff' : 'rgba(226, 232, 240, 0.62)');
      this.gearNodes[i].setAttribute('font-size', active ? '16.5' : '13');
      if (active) {
        this.gearNodes[i].setAttribute('filter', 'url(#haloSoftWhiteGlow)');
      } else {
        this.gearNodes[i].removeAttribute('filter');
      }
    }

    this.smoothRpm += (state.rpmNormalized - this.smoothRpm) * (1 - Math.exp(-16 * safeDt));
    const rpmDash = this.rpmTotalLen * (1 - this.smoothRpm);
    this.rpmFillPath.setAttribute('stroke-dashoffset', rpmDash.toFixed(1));
    // RPM fill uses team color (like Ferrari crimson in image_f7defce1.png), shifting bright red on redline
    this.rpmFillPath.setAttribute(
      'stroke',
      state.rpmBand === 'shift' ? '#ff2a3c' : state.teamColor,
    );

    return state;
  }

  dispose(): void {
    this.root.remove();
  }
}
