import {F1_TEAMS, type F1TeamId} from './f1TeamLogos';

export type PitStopStatus = 'in_pit' | 'stopped';

/**
 * Pure external input for a single car inside the official F1 TV `PIT LANE` HUD.
 */
export interface PitLaneEntryInput {
  position: number;
  lastName: string;
  teamId: F1TeamId;
  /** `'in_pit'` shows `PIT <pitLaneTimeSec> | <stationaryTimeSec>`; `'stopped'` shows `STOP TIME | <stationaryTimeSec>` */
  status: PitStopStatus;
  /** Total elapsed pit-lane time in seconds (e.g. 16.4) */
  pitLaneTimeSec: number;
  /** Stationary box stop time in seconds (e.g. 2.1, 2.3) */
  stationaryTimeSec: number;
  /** Optional custom highlight color for the stationary stop time */
  accentColor?: string;
}

export interface PitLaneInput {
  /** Header title (default: 'CALLE DE BOXES') */
  title?: string;
  /** Up to 6 simultaneous pit-lane entries */
  entries: PitLaneEntryInput[];
}

export interface NormalizedPitLaneEntry {
  position: number;
  lastName: string;
  teamId: F1TeamId;
  teamColor: string;
  accentColor: string;
  status: PitStopStatus;
  pitLaneTimeSec: number;
  stationaryTimeSec: number;
  pitLaneTimeText: string;
  stationaryTimeText: string;
}

export interface NormalizedPitLaneState {
  title: string;
  entries: NormalizedPitLaneEntry[];
}

export function formatPitStopTenths(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  return safe.toFixed(1);
}

export function resolvePitLaneState(input: PitLaneInput): NormalizedPitLaneState {
  const title = (input.title || 'CALLE DE BOXES').trim().toUpperCase();
  const entries: NormalizedPitLaneEntry[] = (input.entries ?? []).slice(0, 6).map((item) => {
    const team = F1_TEAMS[item.teamId] ?? F1_TEAMS.mercedes;
    const pitSec = Math.max(0, Number.isFinite(item.pitLaneTimeSec) ? item.pitLaneTimeSec : 0);
    const stopSec = Math.max(
      0,
      Number.isFinite(item.stationaryTimeSec) ? item.stationaryTimeSec : 0,
    );
    return {
      position: Math.max(1, Math.min(22, Math.round(item.position || 1))),
      lastName: (item.lastName || 'PILOTO').trim().toUpperCase().slice(0, 14),
      teamId: team.id,
      teamColor: team.color,
      accentColor: item.accentColor || team.radioTextColor || team.color,
      status: item.status === 'stopped' ? 'stopped' : 'in_pit',
      pitLaneTimeSec: pitSec,
      stationaryTimeSec: stopSec,
      pitLaneTimeText: formatPitStopTenths(pitSec),
      stationaryTimeText: formatPitStopTenths(stopSec),
    };
  });

  return {title, entries};
}
