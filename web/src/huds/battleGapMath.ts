import {F1_TEAMS, type F1TeamId} from './f1TeamLogos';

export type BattleGapTrend = 'closing' | 'widening' | 'steady';

export interface BattleGapDriverInput {
  position: number;
  firstName: string;
  lastName: string;
  teamId: F1TeamId;
  /** Optional custom team display label (defaults to official team name) */
  teamName?: string;
  /** Optional custom accent color override for the driver surname */
  teamColor?: string;
}

/**
 * Pure external input contract for `F1BattleGapHud` (bottom-center Pursuer / Battle Gap bar).
 * Recreates the official F1 TV head-to-head pursuit overlay (`1 MAX VERSTAPPEN | +0.412s CURRENT GAP | LANDO NORRIS 2`).
 *
 * Color rule for live gap trend:
 * - `'closing'` (`gapDeltaSec < 0`): pursuing car behind is cutting time -> **GREEN (`#00e639`)**.
 * - `'widening'` (`gapDeltaSec > 0`): pursuing car behind is losing time -> **YELLOW (`#facc15`)**.
 * - `'steady'` (`gapDeltaSec ≈ 0`): steady interval -> crisp broadcast amber-yellow.
 */
export interface BattleGapInput {
  defender: BattleGapDriverInput;
  challenger: BattleGapDriverInput;
  /** Live gap between defender and pursuing challenger in seconds (>= 0) */
  gapSec: number;
  /**
   * Optional explicit trend from external telemetry.
   * When omitted, `gapDeltaSec` (or consecutive `gapSec` frames inside `F1BattleGapHud`) determines it automatically.
   */
  trend?: BattleGapTrend;
  /**
   * Optional instantaneous rate of change of the gap in seconds/second (or delta since last sample).
   * Negative (< -0.002) = pursuing driver is closing (GREEN).
   * Positive (> +0.002) = pursuing driver is losing time / widening (YELLOW).
   */
  gapDeltaSec?: number | null;
  /** Center subtitle below the gap figure (default: 'DIFERENCIA') */
  caption?: string;
  /** Optional right-side corner badge (e.g. 'TURN 14' or 14) */
  turnLabel?: string | number | null;
  /** True when the pursuing car is within 1.0s DRS range */
  drsRange?: boolean;
}

export interface NormalizedBattleGapDriver {
  position: number;
  firstName: string;
  lastName: string;
  teamId: F1TeamId;
  teamName: string;
  teamColor: string;
}

export interface NormalizedBattleGapState {
  defender: NormalizedBattleGapDriver;
  challenger: NormalizedBattleGapDriver;
  gapSec: number;
  gapNumericText: string; // e.g. '+0.785'
  trend: BattleGapTrend;
  gapDeltaSec: number;
  caption: string;
  turnText: string | null;
  drsRange: boolean;
}

const BATTLE_TEAM_FULL_NAMES: Record<F1TeamId, string> = {
  redbull: 'RED BULL RACING',
  ferrari: 'FERRARI',
  mercedes: 'MERCEDES',
  mclaren: 'MCLAREN',
  alpine: 'ALPINE',
  aston: 'ASTON MARTIN',
  williams: 'WILLIAMS',
  haas: 'HAAS F1 TEAM',
  rb: 'RACING BULLS',
  sauber: 'KICK SAUBER',
  audi: 'AUDI',
  cadillac: 'CADILLAC',
};

export function formatBattleGapNumeric(gapSec: number): string {
  const safe = Math.max(0, Number.isFinite(gapSec) ? gapSec : 0);
  return `+${safe.toFixed(3)}`;
}

/**
 * Classifies whether the pursuing driver behind is cutting time (`closing` -> green)
 * or losing time (`widening` -> yellow) based on delta or explicit override.
 */
export function classifyBattleGapTrend(
  gapDeltaSec: number | null | undefined,
  explicitTrend?: BattleGapTrend,
  epsilon = 0.0015,
): BattleGapTrend {
  if (explicitTrend === 'closing' || explicitTrend === 'widening' || explicitTrend === 'steady') {
    return explicitTrend;
  }
  if (gapDeltaSec === null || gapDeltaSec === undefined || !Number.isFinite(gapDeltaSec)) {
    return 'steady';
  }
  if (gapDeltaSec <= -epsilon) return 'closing';
  if (gapDeltaSec >= epsilon) return 'widening';
  return 'steady';
}

function normalizeDriver(d: BattleGapDriverInput): NormalizedBattleGapDriver {
  const team = F1_TEAMS[d.teamId] ?? F1_TEAMS.redbull;
  return {
    position: Math.max(1, Math.min(22, Math.round(d.position || 1))),
    firstName: (d.firstName || '').trim().toUpperCase(),
    lastName: (d.lastName || '').trim().toUpperCase(),
    teamId: team.id,
    teamName: (d.teamName || BATTLE_TEAM_FULL_NAMES[team.id] || team.name).trim().toUpperCase(),
    teamColor: d.teamColor || team.radioTextColor || team.color,
  };
}

export function resolveBattleGapState(
  input: BattleGapInput,
  fallbackDeltaSec?: number | null,
): NormalizedBattleGapState {
  const gapSec = Math.max(0, Number.isFinite(input.gapSec) ? input.gapSec : 0);
  const effectiveDelta =
    input.gapDeltaSec !== undefined && input.gapDeltaSec !== null && Number.isFinite(input.gapDeltaSec)
      ? input.gapDeltaSec
      : fallbackDeltaSec !== undefined && fallbackDeltaSec !== null && Number.isFinite(fallbackDeltaSec)
        ? fallbackDeltaSec
        : 0;
  const trend = classifyBattleGapTrend(effectiveDelta, input.trend);

  let turnText: string | null = null;
  if (typeof input.turnLabel === 'number' && Number.isFinite(input.turnLabel)) {
    turnText = `CURVA ${Math.max(1, Math.round(input.turnLabel))}`;
  } else if (typeof input.turnLabel === 'string' && input.turnLabel.trim()) {
    turnText = input.turnLabel.trim().toUpperCase();
  }

  return {
    defender: normalizeDriver(input.defender),
    challenger: normalizeDriver(input.challenger),
    gapSec,
    gapNumericText: formatBattleGapNumeric(gapSec),
    trend,
    gapDeltaSec: effectiveDelta,
    caption: (input.caption || 'DIFERENCIA').trim().toUpperCase(),
    turnText,
    drsRange: input.drsRange !== undefined ? Boolean(input.drsRange) : gapSec <= 1.0,
  };
}

export const SAMPLE_BATTLE_GAPS: readonly BattleGapInput[] = [
  {
    defender: {
      position: 1,
      firstName: 'MAX',
      lastName: 'VERSTAPPEN',
      teamId: 'redbull',
      teamColor: '#4c88e8',
    },
    challenger: {
      position: 2,
      firstName: 'LANDO',
      lastName: 'NORRIS',
      teamId: 'mclaren',
      teamColor: '#ff8000',
    },
    gapSec: 0.428,
    trend: 'closing',
    gapDeltaSec: -0.065,
    caption: 'DIFERENCIA',
    turnLabel: 'TURN 14',
  },
  {
    defender: {
      position: 3,
      firstName: 'OSCAR',
      lastName: 'PIASTRI',
      teamId: 'mclaren',
      teamColor: '#ff8000',
    },
    challenger: {
      position: 4,
      firstName: 'CHARLES',
      lastName: 'LECLERC',
      teamId: 'ferrari',
      teamColor: '#f24452',
    },
    gapSec: 0.785,
    trend: 'widening',
    gapDeltaSec: 0.052,
    caption: 'DIFERENCIA',
    turnLabel: 'TURN 1',
  },
];
