import {F1_TEAMS, type F1TeamId} from '../f1TeamLogos';
export type TyreCompoundCode = 'S' | 'M' | 'H' | 'I' | 'W';

export type TyrePerformanceDisplayMode = 'performance' | 'condition';
export type TyreLifeBand = 'optimal' | 'caution' | 'warning' | 'critical';

export interface FourWheelPctInput {
  fl: number;
  fr: number;
  rl: number;
  rr: number;
}

export interface TyrePerformanceInput {
  /** Header mode: 'performance' -> TYRE PERFORMANCE (default), 'condition' -> TYRE CONDITION */
  mode?: TyrePerformanceDisplayMode;
  /** Driver surname (e.g. 'BOTTAS', 'HAMILTON', 'VERSTAPPEN') */
  driverName: string;
  /** Team identifier for left vertical team bar & subtle accents */
  teamId: F1TeamId;
  /** Optional explicit team hex color override */
  teamColor?: string;
  /** Compound letter ('S' | 'M' | 'H' | 'I' | 'W') */
  compound: TyreCompoundCode;
  /** Stint laps completed on this set of tyres */
  laps: number;
  /** Remaining tyre performance percentage per wheel (100 = brand new, 0 = worn out) */
  tyresPct?: FourWheelPctInput;
  /** Alternative input: raw tyre wear percentage per wheel (0 = brand new, 100 = worn -> auto converted as 100 - wear) */
  wearPct?: FourWheelPctInput;
  /** Optional corner puncture flags */
  puncturedCorner?: 'fl' | 'fr' | 'rl' | 'rr' | null;
}

export interface NormalizedCornerTyre {
  remainingPct: number;
  pctText: string;
  color: string;
  band: TyreLifeBand;
  punctured: boolean;
}

export interface NormalizedTyrePerformanceState {
  mode: TyrePerformanceDisplayMode;
  titleLine1: string;
  titleLine2: string;
  driverName: string;
  teamId: F1TeamId;
  teamColor: string;
  compound: TyreCompoundCode;
  compoundLabel: string;
  compoundColor: string;
  laps: number;
  lapsText: string;
  corners: {
    fl: NormalizedCornerTyre;
    fr: NormalizedCornerTyre;
    rl: NormalizedCornerTyre;
    rr: NormalizedCornerTyre;
  };
  averageRemainingPct: number;
}

export const COMPOUND_META_MAP: Record<
  TyreCompoundCode,
  {label: string; color: string}
> = {
  S: {label: 'BLANDO', color: '#ef4444'},
  M: {label: 'MEDIO', color: '#facc15'},
  H: {label: 'DURO', color: '#f8fafc'},
  I: {label: 'INTERMEDIO', color: '#22c55e'},
  W: {label: 'LLUVIA', color: '#38bdf8'},
};

/**
 * Classifies remaining tyre life percentage into official F1 TV color bands:
 * - >= 65%: vivid green (`#00e639`, matches 70% in image_94284d1c.png)
 * - 45..64%: amber/gold (`#f59e0b`, matches 50% in image_2273a456.png)
 * - 25..44%: bright orange (`#f97316`, matches 40% in image_2273a456.png)
 * - < 25%: vivid red (`#ef4444`)
 */
export function resolveTyreLifeBand(remainingPct: number): {
  band: TyreLifeBand;
  color: string;
} {
  if (remainingPct >= 65) return {band: 'optimal', color: '#00e639'};
  if (remainingPct >= 45) return {band: 'caution', color: '#f59e0b'};
  if (remainingPct >= 25) return {band: 'warning', color: '#f97316'};
  return {band: 'critical', color: '#ef4444'};
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 100;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function normalizeCorner(
  remainingRaw: number,
  punctured: boolean,
): NormalizedCornerTyre {
  const remainingPct = punctured ? 0 : clampPct(remainingRaw);
  const {band, color} = resolveTyreLifeBand(remainingPct);
  return {
    remainingPct,
    pctText: `${remainingPct}%`,
    color,
    band,
    punctured,
  };
}

/**
 * Resolves pure external input (`tyresPct` remaining OR `wearPct` used) into
 * display-ready Tyre Performance / Tyre Condition card state.
 */
export function resolveTyrePerformanceState(
  input: TyrePerformanceInput,
): NormalizedTyrePerformanceState {
  const mode: TyrePerformanceDisplayMode =
    input.mode === 'condition' ? 'condition' : 'performance';
  const team = F1_TEAMS[input.teamId] ?? F1_TEAMS.mercedes;
  const compoundMeta = COMPOUND_META_MAP[input.compound] ?? COMPOUND_META_MAP.M;
  const laps = Math.max(0, Math.round(Number.isFinite(input.laps) ? input.laps : 0));

  const getRemaining = (corner: 'fl' | 'fr' | 'rl' | 'rr'): number => {
    if (input.tyresPct) return input.tyresPct[corner];
    if (input.wearPct) return 100 - input.wearPct[corner];
    return 100;
  };

  const fl = normalizeCorner(getRemaining('fl'), input.puncturedCorner === 'fl');
  const fr = normalizeCorner(getRemaining('fr'), input.puncturedCorner === 'fr');
  const rl = normalizeCorner(getRemaining('rl'), input.puncturedCorner === 'rl');
  const rr = normalizeCorner(getRemaining('rr'), input.puncturedCorner === 'rr');

  const avg = Math.round(
    (fl.remainingPct + fr.remainingPct + rl.remainingPct + rr.remainingPct) / 4,
  );

  return {
    mode,
    titleLine1: 'NEUMÁTICOS',
    titleLine2: mode === 'condition' ? 'ESTADO' : 'RENDIMIENTO',
    driverName: String(input.driverName ?? '').trim().toUpperCase().slice(0, 14) || 'DRIVER',
    teamId: team.id,
    teamColor: input.teamColor ?? team.color,
    compound: input.compound,
    compoundLabel: compoundMeta.label,
    compoundColor: compoundMeta.color,
    laps,
    lapsText: `${laps} ${laps === 1 ? 'VUELTA' : 'VUELTAS'}`,
    corners: {fl, fr, rl, rr},
    averageRemainingPct: avg,
  };
}

export const SAMPLE_TYRE_PERFORMANCE_PRESETS: TyrePerformanceInput[] = [
  {
    mode: 'performance',
    driverName: 'VERSTAPPEN',
    teamId: 'redbull',
    compound: 'S',
    laps: 15,
    tyresPct: {fl: 50, fr: 50, rl: 40, rr: 40},
  },
  {
    mode: 'condition',
    driverName: 'HAMILTON',
    teamId: 'ferrari',
    compound: 'M',
    laps: 20,
    tyresPct: {fl: 70, fr: 70, rl: 70, rr: 70},
  },
];
