import {F1_TEAMS, type F1TeamId} from './f1TeamLogos';

/**
 * Pure external input for one driver row in `F1StartAnalysisHud` (Lights-Out Reaction Time comparison).
 */
export interface StartAnalysisDriverInput {
  lastName: string;
  teamId: F1TeamId;
  /** Lights-out start reaction time in seconds (e.g. 0.28 -> '0.28s') */
  reactionTimeSec: number;
  /** Optional livery accent override for the miniature F1 car nose graphic */
  teamColor?: string;
}

export interface StartAnalysisInput {
  /** Top title (default: 'START ANALYSIS') */
  title?: string;
  /** Amber subheader label (default: 'TIEMPO DE REACCIÓN') */
  subtitle?: string;
  /** 2 to 4 drivers compared head-to-head */
  drivers: StartAnalysisDriverInput[];
}

export interface NormalizedStartAnalysisDriver {
  lastName: string;
  teamId: F1TeamId;
  teamColor: string;
  reactionTimeSec: number;
  reactionTimeText: string;
  isFastestReaction: boolean;
}

export interface NormalizedStartAnalysisState {
  titleLine1: string;
  titleLine2: string;
  subtitle: string;
  drivers: NormalizedStartAnalysisDriver[];
}

export function formatReactionTimeSec(seconds: number): string {
  const safe = Math.max(0.05, Math.min(9.99, Number.isFinite(seconds) ? seconds : 0.3));
  return `${safe.toFixed(2)}s`;
}

export function resolveStartAnalysisState(
  input: StartAnalysisInput,
): NormalizedStartAnalysisState {
  const rawTitle = (input.title || 'ANÁLISIS DE LARGADA').trim().toUpperCase();
  const parts = rawTitle.split(/\s+/);
  const titleLine1 = parts[0] || 'ANÁLISIS';
  const titleLine2 = parts.slice(1).join(' ') || 'DE LARGADA';
  const subtitle = (input.subtitle || 'TIEMPO DE REACCIÓN').trim().toUpperCase();

  const rawDrivers = (input.drivers ?? []).slice(0, 4);
  let bestReaction = Infinity;
  for (const d of rawDrivers) {
    if (Number.isFinite(d.reactionTimeSec) && d.reactionTimeSec > 0 && d.reactionTimeSec < bestReaction) {
      bestReaction = d.reactionTimeSec;
    }
  }

  const drivers: NormalizedStartAnalysisDriver[] = rawDrivers.map((d) => {
    const team = F1_TEAMS[d.teamId] ?? F1_TEAMS.ferrari;
    const sec = Math.max(0.05, Math.min(9.99, Number.isFinite(d.reactionTimeSec) ? d.reactionTimeSec : 0.3));
    return {
      lastName: (d.lastName || 'DRIVER').trim().toUpperCase().slice(0, 14),
      teamId: team.id,
      teamColor: d.teamColor || team.color,
      reactionTimeSec: sec,
      reactionTimeText: formatReactionTimeSec(sec),
      isFastestReaction: rawDrivers.length > 1 && Math.abs(sec - bestReaction) < 0.001,
    };
  });

  return {
    titleLine1,
    titleLine2,
    subtitle,
    drivers,
  };
}
