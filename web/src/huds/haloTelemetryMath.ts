export const HALO_BAR_SEGMENTS = 14;
export const HALO_SHIFT_LEDS = 15;
export const HALO_RPM_MIN = 4000;
export const HALO_RPM_MAX = 15000;
export const HALO_SHIFT_LED_START_RPM = 9400;
export const HALO_SHIFT_FLASH_RPM = 12700;
export const HALO_MAX_SPEED_KMH = 355;
/** Speed at which Halo speedometer ring starts reddening (light red 250..259 km/h) */
export const HALO_SPEED_RED_START_KMH = 250;
/** Speed at which Halo speedometer ring reaches deep dark crimson red (>= 260 km/h) */
export const HALO_SPEED_RED_DARK_KMH = 260;
/** Back-compat alias kept for existing callers/specs */
export const HALO_SPEED_ALERT_RED_KMH = HALO_SPEED_RED_START_KMH;

export type HaloDrsState = 'closed' | 'ready' | 'open';
export type HaloSpeedRedStage = 'none' | 'light' | 'dark';
export type HaloBatteryBand = 'healthy' | 'low' | 'critical';
export type HaloTurnDirection = 'left' | 'right' | 'straight';

/**
 * Pure external telemetry contract consumed by `HaloTelemetryHud` and `F1CircularDialHud`.
 * The Halo HUD NEVER generates or invents data — callers supply this object
 * every frame (from physics, game telemetry, WebSocket, or replay) and the
 * HUD purely reacts and animates from these fields.
 */
export interface HaloTelemetryInput {
  /** Current car speed in km/h (>= 0) */
  speedKmh: number;
  /** Current gear: 0 = Neutral (N), 1..8 = forward gears */
  gear: number;
  /** Engine speed in RPM (typically 4,000..15,000) */
  rpm: number;
  /** Throttle pedal input normalized 0..1 */
  throttle: number;
  /** Brake pedal input normalized 0..1 */
  brake: number;
  /** True when the rear DRS flap is actively open (from external telemetry/FIA conditions) */
  drsOpen: boolean;
  /** True when inside a DRS zone and eligible (automatically suppressed while braking) */
  drsAvailable?: boolean;
  /** ERS battery charge percentage 0..100 */
  ersBatteryPct: number;
  /** Optional explicit override for ERS harvesting/recharging state */
  ersRecharging?: boolean;
  /** Optional explicit override for ERS deploying state */
  ersDeploying?: boolean;
  /** Signed lateral G-force (-6..+6; >0 right turn load, <0 left turn load) */
  lateralG?: number;
  /** Real circuit turn number (1..N), or null on straightaways */
  turnNumber?: number | null;
  /** Corner direction for the animated turn arrow */
  turnDirection?: HaloTurnDirection;
  /** Optional custom turn caption (default: 'TURN') */
  turnLabel?: string;
  /** Configurable driver surname/label (e.g. 'VERSTAPPEN', 'RUSSELL', 'COLAPINTO') */
  driverName?: string;
  /** Configurable driver position (e.g. 1, 6, 13) */
  driverPosition?: number | string | null;
  /** Rival directly ahead when `driverPosition > 1` (e.g. 'NORRIS' at P5 when driver is P6) */
  driverAheadName?: string | null;
  /** Position of the rival ahead (e.g. 5) */
  driverAheadPosition?: number | string | null;
  /** Rival directly behind (shown on the bottom row when `driverPosition === 1`, e.g. '2 NORRIS') */
  driverBehindName?: string | null;
  /** Position of the rival behind (e.g. 2) */
  driverBehindPosition?: number | string | null;
  /** Optional secondary line when no neighbour driver is given (e.g. 'RB21 · #1') */
  driverSubLabel?: string;
  /** Configurable team accent color (CSS hex, e.g. '#38bdf8', '#2dd4bf', '#ef4444') */
  teamColor?: string;
}

export interface HaloTelemetryState {
  speedKmh: number;
  speedMph: number;
  speedNormalized: number; // 0..1 relative to HALO_MAX_SPEED_KMH
  gear: number; // 0 = N, 1..8
  rpm: number;
  rpmK: number;
  rpmDisplayText: string; // e.g. '12.4'
  rpmNormalized: number; // 0..1
  rpmBand: 'normal' | 'high' | 'shift';
  shiftLedCount: number; // 0..15 progressive F1 steering-wheel RPM shift LEDs
  shiftLedFlash: boolean; // true at redline shift point (>= 12,700 RPM)
  throttle: number; // 0..1
  brake: number; // 0..1
  throttlePct: number; // 0..100
  brakePct: number; // 0..100
  throttleSegments: number; // 0..10
  brakeSegments: number; // 0..10
  isRecharging: boolean;
  isDeploying: boolean;
  drsState: HaloDrsState; // 'open' (green) | 'ready' (amber zone, never when braking) | 'closed'
  drsOpen: boolean;
  drsReady: boolean;
  /** True when speed >= 250 km/h (reddens outer speed ring even while DRS is open; full pod reddens when DRS closed) */
  speedAlertRed: boolean;
  /** Progressive speed reddening stage: 'none' (<250), 'light' (250..259), 'dark' (>=260 km/h) */
  speedRedStage: HaloSpeedRedStage;
  /** Smooth 0..1 reddening intensity: 0 (<250), 0.35..0.80 (250..259 light red), 1.0 (>=260 dark crimson) */
  speedRedIntensity: number;
  ersBatteryPct: number; // 0..100
  batteryBand: HaloBatteryBand;
  lateralG: number; // signed lateral G (-6..+6)
  gForceDisplay: string; // e.g. '2.8G'
  turnNumber: number | null;
  turnDirection: HaloTurnDirection;
  turnLabel: string;
  driverName: string;
  driverPositionText: string;
  driverAheadName: string;
  driverAheadPositionText: string;
  driverBehindName: string;
  driverBehindPositionText: string;
  driverSubLabel: string;
  /**
   * Resolved left-wing broadcast rows:
   * - If active driver is P1: Top row = `1 VERSTAPPEN` (active), Bottom row = `2 NORRIS` (behind).
   * - If active driver is P2..P22: Top row = car ahead (e.g. `5 NORRIS`), Bottom row = active driver (`6 VERSTAPPEN`).
   * Never renders duplicate `1 LEADER` above `1 VERSTAPPEN`!
   */
  topRowPositionText: string;
  topRowName: string;
  topRowIsActive: boolean;
  bottomRowPositionText: string;
  bottomRowName: string;
  bottomRowIsActive: boolean;
  teamColor: string;
}

export function kmhToMph(kmh: number): number {
  if (!Number.isFinite(kmh) || kmh <= 0) return 0;
  return Math.round(kmh * 0.621371);
}

export function quantizeSegments(value01: number, total = HALO_BAR_SEGMENTS): number {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(value01) ? value01 : 0));
  if (clamped <= 0.025) return 0;
  return Math.min(total, Math.max(1, Math.round(clamped * total)));
}

export function computeShiftLedCount(rpm: number): number {
  if (!Number.isFinite(rpm) || rpm < HALO_SHIFT_LED_START_RPM) return 0;
  const span = HALO_SHIFT_FLASH_RPM - HALO_SHIFT_LED_START_RPM;
  const ratio = Math.max(0, Math.min(1, (rpm - HALO_SHIFT_LED_START_RPM) / span));
  return Math.min(HALO_SHIFT_LEDS, Math.max(1, Math.round(ratio * HALO_SHIFT_LEDS)));
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function sanitizeLabel(value: string | null | undefined, fallback: string, maxLen = 18): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen).toUpperCase();
}

function sanitizePosition(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  return String(value).trim().slice(0, 4).toUpperCase();
}

function parseNumericPosition(value: number | string | null | undefined): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  if (typeof value === 'string') {
    const parsed = Number.parseInt(value.trim().replace(/^P/i, ''), 10);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function sanitizeColor(value: string | undefined, fallback = '#38bdf8'): string {
  const trimmed = (value ?? '').trim();
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(trimmed)) return trimmed;
  return fallback;
}

/**
 * Pure, stateless mapping from external `HaloTelemetryInput` into render-ready
 * `HaloTelemetryState`. Never fabricates corner numbers or random telemetry.
 */
export function computeHaloHudState(input: HaloTelemetryInput): HaloTelemetryState {
  const rawSpeed = Number.isFinite(input.speedKmh) ? input.speedKmh : 0;
  const speedKmh = Math.max(0, Math.round(rawSpeed));
  const speedMph = kmhToMph(speedKmh);
  const speedNormalized = Math.max(0, Math.min(1, speedKmh / HALO_MAX_SPEED_KMH));

  const rawGear = Number.isFinite(input.gear) ? Math.round(input.gear) : 0;
  const gear = speedKmh < 3 && rawGear <= 1 ? 0 : Math.max(0, Math.min(8, rawGear));

  const rawRpm = Number.isFinite(input.rpm) ? input.rpm : HALO_RPM_MIN;
  const rpm = Math.max(0, Math.min(HALO_RPM_MAX, Math.round(rawRpm)));
  const rpmK = Number((rpm / 1000).toFixed(1));
  const rpmDisplayText = rpmK.toFixed(1);
  const rpmNormalized = Math.max(0, Math.min(1, rpm / HALO_RPM_MAX));
  const rpmBand: 'normal' | 'high' | 'shift' =
    rpm >= HALO_SHIFT_FLASH_RPM ? 'shift' : rpm >= 11500 ? 'high' : 'normal';
  const shiftLedCount = computeShiftLedCount(rpm);
  const shiftLedFlash = rpm >= HALO_SHIFT_FLASH_RPM;

  const throttle = clamp01(input.throttle);
  const brake = clamp01(input.brake);
  const throttlePct = Math.round(throttle * 100);
  const brakePct = Math.round(brake * 100);
  const throttleSegments = quantizeSegments(throttle);
  const brakeSegments = quantizeSegments(brake);

  const rawBattery = Number.isFinite(input.ersBatteryPct) ? input.ersBatteryPct : 0;
  const ersBatteryPct = Math.max(0, Math.min(100, rawBattery));
  const batteryBand: HaloBatteryBand =
    ersBatteryPct <= 15 ? 'critical' : ersBatteryPct <= 35 ? 'low' : 'healthy';

  const isRecharging =
    typeof input.ersRecharging === 'boolean'
      ? input.ersRecharging
      : ersBatteryPct < 99.5 && (brake > 0.08 || (throttle < 0.08 && speedKmh > 65));
  const isDeploying =
    typeof input.ersDeploying === 'boolean'
      ? input.ersDeploying
      : !isRecharging && throttle > 0.25 && ersBatteryPct > 1.5;

  // FIA rule: touching the brake immediately closes DRS and NEVER displays DRS READY!
  const isBraking = brake > 0.05;
  const drsOpen = !isBraking && Boolean(input.drsOpen);
  const drsReady = !isBraking && !drsOpen && Boolean(input.drsAvailable);
  const drsState: HaloDrsState = drsOpen ? 'open' : drsReady ? 'ready' : 'closed';
  // Official F1 TV Halo rule (verified on image_f7defce1.png & image_de91c46f.png):
  // Speedometer outer ring transitions to light red starting at 250 km/h (250..259)
  // and deep dark crimson red at >= 260 km/h (never triggered by braking).
  let speedRedStage: HaloSpeedRedStage = 'none';
  let speedRedIntensity = 0;
  if (speedKmh >= HALO_SPEED_RED_DARK_KMH) {
    speedRedStage = 'dark';
    speedRedIntensity = 1;
  } else if (speedKmh >= HALO_SPEED_RED_START_KMH) {
    speedRedStage = 'light';
    const frac =
      (speedKmh - HALO_SPEED_RED_START_KMH) /
      Math.max(1, HALO_SPEED_RED_DARK_KMH - HALO_SPEED_RED_START_KMH);
    speedRedIntensity = Number((0.35 + frac * 0.45).toFixed(3));
  }
  const speedAlertRed = speedKmh >= HALO_SPEED_RED_START_KMH;

  const rawLatG = Number.isFinite(input.lateralG) ? (input.lateralG as number) : 0;
  const lateralG = Math.max(-6, Math.min(6, rawLatG));
  const gForceDisplay = `${Math.abs(lateralG).toFixed(1)}G`;

  const turnNumber =
    typeof input.turnNumber === 'number' &&
    Number.isFinite(input.turnNumber) &&
    input.turnNumber >= 1
      ? Math.round(input.turnNumber)
      : null;

  let turnDirection: HaloTurnDirection = input.turnDirection ?? 'straight';
  if (turnDirection !== 'left' && turnDirection !== 'right' && turnDirection !== 'straight') {
    turnDirection = 'straight';
  }
  if (turnNumber === null) {
    // Straightaways show NO stray arrow unless an explicit turnNumber is active
    turnDirection = 'straight';
  }

  const driverName = sanitizeLabel(input.driverName, 'PILOTO', 16);
  const driverPositionText = sanitizePosition(input.driverPosition);
  const numericPos = parseNumericPosition(input.driverPosition);
  const driverAheadRaw = sanitizeLabel(input.driverAheadName, '', 16);
  const driverAheadName = driverAheadRaw === 'LEADER' ? '' : driverAheadRaw;
  const driverAheadPositionText = sanitizePosition(input.driverAheadPosition);
  const driverBehindRaw = sanitizeLabel(input.driverBehindName, '', 16);
  const driverBehindName = driverBehindRaw === 'LEADER' ? '' : driverBehindRaw;
  const driverBehindPositionText = sanitizePosition(input.driverBehindPosition);
  const driverSubLabel = sanitizeLabel(input.driverSubLabel, '', 18);

  // Authentic F1 left-wing row ordering:
  // - When P1: Active driver on TOP (`1 VERSTAPPEN`), P2 driver behind on BOTTOM (`2 NORRIS`)
  // - When P2..P22: Car ahead on TOP (`5 NORRIS`), Active driver on BOTTOM (`6 VERSTAPPEN`)
  let topRowPositionText = '';
  let topRowName = '';
  let topRowIsActive = false;
  let bottomRowPositionText = '';
  let bottomRowName = '';
  let bottomRowIsActive = true;

  if (numericPos === 1) {
    topRowPositionText = driverPositionText || '1';
    topRowName = driverName;
    topRowIsActive = true;

    const fallbackBehindName =
      driverBehindName || (driverAheadName && driverAheadName !== driverName ? driverAheadName : '');
    if (fallbackBehindName) {
      bottomRowPositionText = driverBehindPositionText || '2';
      bottomRowName = fallbackBehindName;
    } else {
      bottomRowPositionText = '';
      bottomRowName = driverSubLabel;
    }
    bottomRowIsActive = false;
  } else {
    if (driverAheadName && driverAheadName !== driverName) {
      topRowPositionText =
        driverAheadPositionText || (numericPos && numericPos > 1 ? String(numericPos - 1) : '');
      topRowName = driverAheadName;
    } else {
      topRowPositionText = '';
      topRowName = driverSubLabel;
    }
    topRowIsActive = false;

    bottomRowPositionText = driverPositionText;
    bottomRowName = driverName;
    bottomRowIsActive = true;
  }

  return {
    speedKmh,
    speedMph,
    speedNormalized,
    gear,
    rpm,
    rpmK,
    rpmDisplayText,
    rpmNormalized,
    rpmBand,
    shiftLedCount,
    shiftLedFlash,
    throttle,
    brake,
    throttlePct,
    brakePct,
    throttleSegments,
    brakeSegments,
    isRecharging,
    isDeploying,
    drsState,
    drsOpen,
    drsReady,
    speedAlertRed,
    speedRedStage,
    speedRedIntensity,
    ersBatteryPct,
    batteryBand,
    lateralG,
    gForceDisplay,
    turnNumber,
    turnDirection,
    turnLabel: sanitizeLabel(input.turnLabel, 'CURVA', 10),
    driverName,
    driverPositionText,
    driverAheadName,
    driverAheadPositionText,
    driverBehindName,
    driverBehindPositionText,
    driverSubLabel,
    topRowPositionText,
    topRowName,
    topRowIsActive,
    bottomRowPositionText,
    bottomRowName,
    bottomRowIsActive,
    teamColor: sanitizeColor(input.teamColor, '#38bdf8'),
  };
}
