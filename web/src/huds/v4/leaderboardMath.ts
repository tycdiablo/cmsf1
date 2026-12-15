import {F1_TEAMS, type F1TeamId} from '../f1TeamLogos';
import type {VictoryCardInput} from './victoryMath';

export type TyreCompoundCode = 'S' | 'M' | 'H' | 'I' | 'W';
export type SectorColor = 'none' | 'yellow' | 'green' | 'purple';

/**
 * Duration (seconds) after which a GREEN FLAG broadcast banner automatically clears.
 */
export const GREEN_FLAG_AUTO_CLEAR_SEC = 5.0;

/**
 * Explicit F1 broadcast session types.
 * Clicking the LAP bar NEVER mutates `sessionType` — it only cycles the
 * race data column (`interval` / `leader` / `tyre_age` / `gained_lost`).
 */
export type LeaderboardSessionType =
  | 'race'
  | 'sprint'
  | 'fp1'
  | 'fp2'
  | 'fp3'
  | 'q1'
  | 'q2'
  | 'q3';

/**
 * Broadcast data column displayed during Race / Sprint sessions.
 */
export type LeaderboardColumnMode = 'interval' | 'leader' | 'tyre_age' | 'gained_lost';

/**
 * Official F1 Broadcast Track Flag banner states embedded inside the Leaderboard header.
 */
export type LeaderboardTrackFlagType =
  | 'none'
  | 'yellow_flag'
  | 'safety_car'
  | 'vsc'
  | 'safety_car_ending'
  | 'red_flag'
  | 'green_flag';

export interface LeaderboardTrackFlagInput {
  type: LeaderboardTrackFlagType;
  /** Optional sector number for `'yellow_flag'` (e.g. `3` -> `'SECTOR 3'`) */
  sector?: 1 | 2 | 3 | null;
  /** Optional custom bottom line text (e.g. `'TRACK HAZARD'`, `'SESSION STOPPED'`, `'TRACK CLEAR'`) */
  subtext?: string | null;
}

export interface NormalizedLeaderboardTrackFlag {
  type: LeaderboardTrackFlagType;
  active: boolean;
  primaryText: string;
  secondaryText: string;
  endingBanner: boolean;
  showFiaLogo: boolean;
  showCrossedFlags: boolean;
  borderTone: 'none' | 'yellow' | 'red' | 'green';
}

/**
 * Pure external input row for a single driver in the Leaderboard.
 */
export interface LeaderboardDriverInput {
  /** 3-letter broadcast code (e.g. 'RUS', 'VER', 'LEC') */
  code: string;
  /** Full surname or display name (e.g. 'VERSTAPPEN') */
  fullName: string;
  /** Team identifier for authentic emblem & team color */
  teamId: F1TeamId;
  /** Live race/session position (1..22) */
  position: number;
  /** Current tyre compound ('S' | 'M' | 'H' | 'I' | 'W') */
  tyre: TyreCompoundCode;
  /** Age of the current tyre set in laps */
  tyreAgeLaps?: number;
  /** Time gap to the car directly ahead in seconds (for 'interval' column) */
  intervalSec?: number | null;
  /** Time gap to the race/session leader in seconds (for 'leader' column) */
  gapToLeaderSec?: number | null;
  /** Best lap time in seconds (used in FP / Qualifying & Fastest Lap calculation) */
  bestLapSec?: number | null;
  /** Number of laps down behind the leader (>= 1 shows '+1 Lap' / '+N Laps') */
  lapsDown?: number;
  /** True when the car is currently in the pit lane */
  inPit?: boolean;
  /** True when the driver has crossed the checkered flag */
  finished?: boolean;
  /** True when the driver has retired ('Out') */
  retired?: boolean;
  /** Alias for `retired` */
  out?: boolean;
  /** Optional status string (e.g. `'OUT'`, `'DNF'`) */
  status?: string | null;
  /** True for the currently driven / focus car */
  isPlayer?: boolean;
  /** Position delta (+N = gained positions -> green ▲, -N = lost -> red ▼, 0 = steady) */
  positionDelta?: number;
  /** Optional FIA alert badge on the right edge of the row (yellow `!` investigation, red `!` penalty) */
  warningBadge?: 'investigation' | 'penalty' | null;
  /** Optional 3-sector mini-bar underlines (Qualifying / Practice S1/S2/S3 colored bars) */
  miniSectors?: [SectorColor, SectorColor, SectorColor];
  /** Eliminated knockout stage: hidden automatically during Q2 ('q1') and Q3 ('q1' | 'q2') */
  eliminatedInSession?: 'q1' | 'q2' | null;
}

/**
 * Pure external input for expanding a "BATTLE FOR XTH" section inside the Leaderboard
 * (matching official F1 TV expanded white surname rows & bold gap dividers).
 */
export interface LeaderboardBattleInput {
  /** Position being fought over (defaults to the first listed driver's live position) */
  forPosition?: number;
  /** 2 or 3 consecutive driver 3-letter codes in the battle (e.g. ['VER', 'NOR', 'PIA']) */
  driverCodes: string[];
  /**
   * `'expanded_gaps'` inserts bold dark `+0.040` gap blocks between the white surname rows;
   * `'compact'` stacks crisp white full-surname rows directly below `BATTLE FOR XTH`.
   */
  style?: 'expanded_gaps' | 'compact';
  /** Optional custom gap values (in seconds) between consecutive battling drivers */
  gapsSec?: Array<number | null>;
}

/**
 * Pure external media source for the Leaderboard's embedded Picture-in-Picture mini camera
 * (expands the targeted driver row horizontally + vertically, pushing lower rows down smoothly).
 * Can run SIMULTANEOUSLY with an expanded `battle` section further up the Leaderboard (e.g.,
 * A vs B in foreground `BATTLE FOR 1ST` while C opens a mini-camera watching C vs D!).
 */
export interface LeaderboardMiniCameraInput {
  /** 3-letter driver code whose row opens the mini-camera viewport (e.g. 'COL', 'LEC', 'VER') */
  driverCode: string;
  /** Optional small live label inside the viewport corner (e.g. 'VS GAS +0.41S', 'ONBOARD') */
  label?: string;
  /** Optional rival driver code being fought in the secondary PiP battle (for auto-formatting) */
  opponentCode?: string;
  /** Optional live gap in seconds to the rival inside the secondary PiP battle */
  gapSec?: number | null;
  /** Live MediaStream (e.g. WebRTC or secondary canvas.captureStream()) */
  stream?: MediaStream | null;
  /** Video clip URL (MP4/WebM) */
  videoUrl?: string | null;
  /** Live HTMLCanvasElement rendered by an external 3D/2D camera */
  canvas?: HTMLCanvasElement | null;
  /** Static/MJPEG image URL */
  imageUrl?: string | null;
}

/**
 * Pure external input for a bottom Driver Sector Timing Card (supports single or multiple simultaneous drivers).
 */
export interface DriverSectorTimingInput {
  driverName: string;
  driverCode: string;
  teamId: F1TeamId;
  position: number;
  tyre: TyreCompoundCode;
  /** Current lap elapsed time in seconds (e.g. 32.5 -> '32.5', 81.4 -> '1:21.4') */
  currentLapTimeSec: number;
  /** Currently active sector (1, 2, or 3) */
  activeSector: 1 | 2 | 3;
  /** Normalized progress 0..1 inside the currently active sector */
  sectorProgress01?: number;
  /** Official F1 color per sector: 'purple' (overall fastest), 'green' (PB), 'yellow' (slower than PB), 'none' (pending) */
  sectors: [SectorColor, SectorColor, SectorColor];
  /** Optional reference/fastest target lap or sector time displayed top-right (e.g. 63.539 -> '1:03.539') */
  benchmarkTimeSec?: number | null;
  /** Optional driver surname holding the fastest/benchmark sector or lap displayed beneath `benchmarkTimeSec` (e.g. 'NORRIS') */
  benchmarkDriverName?: string | null;
  /**
   * Optional signed split delta in seconds (negative = faster, positive = slower):
   * - Purple `-0.340` when `deltaStatus === 'purple'` (overall fastest)
   * - Green `-0.340` when faster (`deltaSec <= 0`)
   * - Yellow `+0.185` when slower (`deltaSec > 0`)
   */
  deltaSec?: number | null;
  /** Explicit delta badge color override ('purple' | 'green' | 'yellow' | 'none') */
  deltaStatus?: SectorColor;
}

/**
 * Pure external input contract for `F1LeaderboardHud.setData(input)`.
 * The HUD NEVER simulates race positions or invents times — callers supply
 * this complete snapshot from physics, simulation, or external telemetry.
 */
export interface LeaderboardInput {
  sessionType: LeaderboardSessionType;
  /** Current race lap (used in 'race' | 'sprint') */
  lap: number;
  /** Scheduled total laps (e.g. 58, 70) */
  totalLaps: number;
  /** Remaining session clock in seconds (used in FP1/FP2/FP3/Q1/Q2/Q3) */
  sessionClockSec?: number;
  /** Active display column in Race/Sprint: 'interval' | 'leader' | 'tyre_age' | 'gained_lost' */
  displayColumn: LeaderboardColumnMode;
  /** Optional elimination cutoff position in Q1 (16) / Q2 (10) */
  eliminationCutoff?: number | null;
  /** Optional official Track Flag banner embedded directly inside the Leaderboard header */
  trackFlag?: LeaderboardTrackFlagInput | null;
  /**
   * 3-letter code of the ACTUAL driver holding the fastest valid lap of the session.
   * The purple stopwatch badge is placed STRICTLY on this driver (never hardcoded to P4).
   */
  fastestLapDriverCode?: string | null;
  /**
   * Optional 3-letter code of a driver who JUST set a new overall fastest lap —
   * renders the vivid purple 'FASTEST LAP' row banner.
   */
  fastestLapFlashCode?: string | null;
  /** Optional active head-to-head battle expansion ("BATTLE FOR 1ST") inside the tower */
  battle?: LeaderboardBattleInput | null;
  /** Optional embedded Picture-in-Picture mini camera opened on a specific driver row */
  miniCamera?: LeaderboardMiniCameraInput | null;
  /** Optional Race Winner portrait card embedded directly below P1 in the tower */
  raceWinner?: VictoryCardInput | null;
  /** Ordered (or sortable) array of up to 22 drivers */
  entries: LeaderboardDriverInput[];
  /** Optional single bottom-left Driver Sector Timing Card payload */
  sectorTiming?: DriverSectorTimingInput | null;
  /** Optional simultaneous array of Driver Sector Timing Cards rendered side-by-side along the bottom */
  sectorTimings?: DriverSectorTimingInput[] | null;
}

export interface NormalizedLeaderboardRow {
  code: string;
  fullName: string;
  teamId: F1TeamId;
  teamColor: string;
  position: number;
  bestLapSec: number | null;
  tyre: TyreCompoundCode;
  tyreAgeLaps: number;
  valueText: string;
  gainedLostDirection: 'up' | 'down' | 'flat';
  intervalSec: number | null;
  showTyre: boolean;
  hasFastestLap: boolean;
  isFastestLapFlash: boolean;
  inPit: boolean;
  finished: boolean;
  retired: boolean;
  isPlayer: boolean;
  positionDelta: number;
  warningBadge: 'investigation' | 'penalty' | null;
  miniSectors: [SectorColor, SectorColor, SectorColor] | null;
  /** True when this driver is part of the active expanded "BATTLE FOR XTH" block */
  inBattle: boolean;
  /** Non-null formatted gap (e.g. '+0.373') rendered in the dark expanded strip right below this row */
  battleGapAfterText: string | null;
  /** True when the embedded PiP mini camera is open on this driver row */
  hasMiniCamera: boolean;
}

export interface NormalizedLeaderboardBattle {
  forPosition: number;
  headerText: string;
  headerOrdinalPrefix: string;
  headerOrdinalSuffix: string;
  startIndex: number;
  driverCodes: string[];
  style: 'expanded_gaps' | 'compact';
}

export interface NormalizedLeaderboardState {
  sessionType: LeaderboardSessionType;
  isRaceSession: boolean;
  isPracticeSession: boolean;
  isQualiSession: boolean;
  headerPrimary: string;
  headerLapBold: string;
  headerLapSuffix: string;
  columnSubHeader: string | null;
  displayColumn: LeaderboardColumnMode;
  eliminationCutoff: number | null;
  trackFlag: NormalizedLeaderboardTrackFlag;
  fastestLapDriverCode: string | null;
  fastestLapFlashCode: string | null;
  battle: NormalizedLeaderboardBattle | null;
  miniCameraDriverCode: string | null;
  raceWinner: VictoryCardInput | null;
  rows: NormalizedLeaderboardRow[];
  sectorTiming: DriverSectorTimingInput | null;
  sectorTimings: DriverSectorTimingInput[];
}

export function resolveLeaderboardTrackFlag(
  input: LeaderboardTrackFlagInput | null | undefined,
): NormalizedLeaderboardTrackFlag {
  const type: LeaderboardTrackFlagType = input?.type ?? 'none';
  const customSub = input?.subtext ? input.subtext.trim().toUpperCase() : '';

  switch (type) {
    case 'yellow_flag': {
      const sectorNum =
        input?.sector === 1 || input?.sector === 2 || input?.sector === 3 ? input.sector : 3;
      return {
        type,
        active: true,
        primaryText: 'YELLOW FLAG',
        secondaryText: customSub || `SECTOR ${sectorNum}`,
        endingBanner: false,
        showFiaLogo: false,
        showCrossedFlags: true,
        borderTone: 'yellow',
      };
    }
    case 'safety_car':
      return {
        type,
        active: true,
        primaryText: 'SAFETY',
        secondaryText: customSub || 'CAR',
        endingBanner: false,
        showFiaLogo: true,
        showCrossedFlags: false,
        borderTone: 'yellow',
      };
    case 'safety_car_ending':
      return {
        type,
        active: true,
        primaryText: 'SAFETY',
        secondaryText: customSub || 'CAR',
        endingBanner: true,
        showFiaLogo: true,
        showCrossedFlags: false,
        borderTone: 'yellow',
      };
    case 'vsc':
      return {
        type,
        active: true,
        primaryText: 'VIRTUAL',
        secondaryText: customSub || 'SAFETY CAR',
        endingBanner: false,
        showFiaLogo: true,
        showCrossedFlags: false,
        borderTone: 'yellow',
      };
    case 'red_flag':
      return {
        type,
        active: true,
        primaryText: 'RED FLAG',
        secondaryText: customSub || 'SESSION STOPPED',
        endingBanner: false,
        showFiaLogo: false,
        showCrossedFlags: false,
        borderTone: 'red',
      };
    case 'green_flag':
      return {
        type,
        active: true,
        primaryText: 'GREEN FLAG',
        secondaryText: customSub || 'TRACK CLEAR',
        endingBanner: false,
        showFiaLogo: false,
        showCrossedFlags: false,
        borderTone: 'green',
      };
    case 'none':
    default:
      return {
        type: 'none',
        active: false,
        primaryText: '',
        secondaryText: '',
        endingBanner: false,
        showFiaLogo: false,
        showCrossedFlags: false,
        borderTone: 'none',
      };
  }
}

/**
 * Formats an integer race position into English broadcast ordinal parts (e.g. 3 -> { num: '3', suffix: 'RD' }).
 */
export function formatOrdinalPositionParts(position: number): {num: string; suffix: string} {
  const n = Math.max(1, Math.round(Number.isFinite(position) ? position : 1));
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) {
    return {num: String(n), suffix: 'TH'};
  }
  const mod10 = n % 10;
  if (mod10 === 1) return {num: String(n), suffix: 'ST'};
  if (mod10 === 2) return {num: String(n), suffix: 'ND'};
  if (mod10 === 3) return {num: String(n), suffix: 'RD'};
  return {num: String(n), suffix: 'TH'};
}

export const TYRE_COLORS: Record<TyreCompoundCode, string> = {
  S: '#ef4444',
  M: '#facc15',
  H: '#f8fafc',
  I: '#22c55e',
  W: '#38bdf8',
};

/**
 * Official F1 sector color classification rule:
 * - 'purple': fastest sector time across ALL drivers in the session (overall best)
 * - 'green' : driver's own personal best (faster than their prior best, slower than overall best)
 * - 'yellow': slower than the driver's own personal best
 * - 'none'  : invalid / uncompleted sector
 */
export function classifySectorColor(
  sectorTimeSec: number,
  personalBestSec: number | null,
  overallBestSec: number | null,
): SectorColor {
  if (!Number.isFinite(sectorTimeSec) || sectorTimeSec <= 0) return 'none';
  if (overallBestSec !== null && Number.isFinite(overallBestSec) && sectorTimeSec <= overallBestSec + 0.0005) {
    return 'purple';
  }
  if (personalBestSec !== null && Number.isFinite(personalBestSec) && sectorTimeSec <= personalBestSec + 0.0005) {
    return 'green';
  }
  return 'yellow';
}

export function formatF1LapTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '--:--.---';
  const mins = Math.floor(seconds / 60);
  const rem = seconds - mins * 60;
  const wholeSec = Math.floor(rem);
  const ms = Math.round((rem - wholeSec) * 1000);
  const adjustedSec = ms >= 1000 ? wholeSec + 1 : wholeSec;
  const adjustedMs = ms >= 1000 ? 0 : ms;
  const finalMins = adjustedSec >= 60 ? mins + 1 : mins;
  const finalSec = adjustedSec >= 60 ? 0 : adjustedSec;
  return `${finalMins}:${String(finalSec).padStart(2, '0')}.${String(adjustedMs).padStart(3, '0')}`;
}

export function formatSectorCardTimer(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0.0';
  if (seconds < 60) {
    return seconds.toFixed(1);
  }
  const mins = Math.floor(seconds / 60);
  const rem = seconds - mins * 60;
  return `${mins}:${rem.toFixed(1).padStart(4, '0')}`;
}

/**
 * Formats a signed sector/split delta (`-0.340` when faster, `+0.185` when slower).
 */
export function formatSectorDelta(deltaSec: number): string {
  if (!Number.isFinite(deltaSec)) return '+0.000';
  const sign = deltaSec <= 0 ? '-' : '+';
  return `${sign}${Math.abs(deltaSec).toFixed(3)}`;
}

/**
 * Resolves the official F1 broadcast color class for a sector split delta badge.
 */
export function resolveSectorDeltaColor(timing: DriverSectorTimingInput): SectorColor {
  if (timing.deltaStatus && timing.deltaStatus !== 'none') {
    return timing.deltaStatus;
  }
  if (timing.deltaSec === undefined || timing.deltaSec === null || !Number.isFinite(timing.deltaSec)) {
    return 'none';
  }
  if (timing.deltaSec <= 0) {
    const idx = Math.max(0, Math.min(2, timing.activeSector - 1));
    if (timing.sectors[idx] === 'purple') return 'purple';
    return 'green';
  }
  return 'yellow';
}

export function formatSessionClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function cycleRaceDisplayColumn(current: LeaderboardColumnMode): LeaderboardColumnMode {
  if (current === 'interval') return 'leader';
  if (current === 'leader') return 'tyre_age';
  if (current === 'tyre_age') return 'gained_lost';
  return 'interval';
}

export function isRaceStyleSession(sessionType: LeaderboardSessionType): boolean {
  return sessionType === 'race' || sessionType === 'sprint';
}

export function isPracticeSession(sessionType: LeaderboardSessionType): boolean {
  return sessionType === 'fp1' || sessionType === 'fp2' || sessionType === 'fp3';
}

export function isQualifyingSession(sessionType: LeaderboardSessionType): boolean {
  return sessionType === 'q1' || sessionType === 'q2' || sessionType === 'q3';
}

/**
 * Filters Qualifying elimination knockouts accurately:
 * - Q2 removes drivers marked `eliminatedInSession === 'q1'` (or keeps top 15 when unmarked on >15-car grids)
 * - Q3 removes drivers marked `eliminatedInSession === 'q1' | 'q2'` (or keeps top 10 when unmarked on >10-car grids)
 */
export function filterEntriesForSession(
  entries: LeaderboardDriverInput[],
  sessionType: LeaderboardSessionType,
): LeaderboardDriverInput[] {
  const sorted = [...entries].sort((a, b) => a.position - b.position).slice(0, 22);
  if (sessionType === 'q2') {
    const hasExplicitTags = sorted.some((e) => e.eliminatedInSession === 'q1');
    const filtered = sorted.filter((e) => e.eliminatedInSession !== 'q1');
    return hasExplicitTags ? filtered.slice(0, 15) : filtered.slice(0, 15);
  }
  if (sessionType === 'q3') {
    const hasExplicitTags = sorted.some(
      (e) => e.eliminatedInSession === 'q1' || e.eliminatedInSession === 'q2',
    );
    const filtered = sorted.filter(
      (e) => e.eliminatedInSession !== 'q1' && e.eliminatedInSession !== 'q2',
    );
    return hasExplicitTags ? filtered.slice(0, 10) : filtered.slice(0, 10);
  }
  return sorted;
}

/**
 * Pure normalizer converting external `LeaderboardInput` into render-ready rows.
 * Strictly deterministic and unit-testable in Node.
 */
export function normalizeLeaderboardInput(input: LeaderboardInput): NormalizedLeaderboardState {
  const isRaceSession = isRaceStyleSession(input.sessionType);
  const practiceSession = isPracticeSession(input.sessionType);
  const qualiSession = isQualifyingSession(input.sessionType);
  const displayColumn: LeaderboardColumnMode = input.displayColumn ?? 'interval';
  const sorted = filterEntriesForSession(input.entries, input.sessionType);

  const p1BestLap =
    sorted.find((e) => !e.retired && e.bestLapSec && e.bestLapSec > 0)?.bestLapSec ?? null;

  const fastestCode = input.fastestLapDriverCode
    ? input.fastestLapDriverCode.trim().toUpperCase()
    : null;
  const flashCode = input.fastestLapFlashCode
    ? input.fastestLapFlashCode.trim().toUpperCase()
    : null;
  const miniCamCode = input.miniCamera?.driverCode
    ? input.miniCamera.driverCode.trim().toUpperCase().slice(0, 3)
    : null;

  const rows: NormalizedLeaderboardRow[] = sorted.map((entry, idx) => {
    const pos = entry.position > 0 ? Math.round(entry.position) : idx + 1;
    const code = entry.code.trim().toUpperCase().slice(0, 3);
    const team = F1_TEAMS[entry.teamId] ?? F1_TEAMS.redbull;
    const retired = Boolean(
      entry.retired ||
        entry.out ||
        (typeof entry.status === 'string' && /^(out|dnf|retired)$/i.test(entry.status.trim())),
    );
    const inPit = !retired && Boolean(entry.inPit);
    const finished = !retired && Boolean(entry.finished);
    const lapsDown = Math.max(0, Math.floor(entry.lapsDown ?? 0));
    const tyreAgeLaps = Math.max(0, Math.floor(entry.tyreAgeLaps ?? 0));
    const positionDelta = Math.round(entry.positionDelta ?? 0);
    const bestLapSec =
      entry.bestLapSec !== undefined &&
      entry.bestLapSec !== null &&
      Number.isFinite(entry.bestLapSec) &&
      entry.bestLapSec > 0
        ? entry.bestLapSec
        : null;
    const intervalSec =
      entry.intervalSec !== undefined &&
      entry.intervalSec !== null &&
      Number.isFinite(entry.intervalSec)
        ? Math.max(0, entry.intervalSec)
        : null;

    let valueText = '';
    let gainedLostDirection: 'up' | 'down' | 'flat' = 'flat';

    if (retired) {
      valueText = 'Out';
    } else if (isRaceSession) {
      if (displayColumn === 'gained_lost') {
        if (positionDelta > 0) {
          valueText = `▲ ${positionDelta}`;
          gainedLostDirection = 'up';
        } else if (positionDelta < 0) {
          valueText = `▼ ${Math.abs(positionDelta)}`;
          gainedLostDirection = 'down';
        } else {
          valueText = '—';
          gainedLostDirection = 'flat';
        }
      } else if (lapsDown >= 1) {
        valueText = lapsDown === 1 ? '+1 Lap' : `+${lapsDown} Laps`;
      } else if (displayColumn === 'tyre_age') {
        valueText = `${tyreAgeLaps}L`;
      } else if (pos === 1) {
        valueText = displayColumn === 'leader' ? 'Leader' : 'Interval';
      } else if (displayColumn === 'leader') {
        const g = Math.max(0, entry.gapToLeaderSec ?? entry.intervalSec ?? 0);
        valueText = `+${g.toFixed(3)}`;
      } else {
        const iv = Math.max(0, entry.intervalSec ?? 0);
        valueText = `+${iv.toFixed(3)}`;
      }
    } else {
      if (pos === 1 && bestLapSec) {
        valueText = formatF1LapTime(bestLapSec);
      } else if (bestLapSec && p1BestLap && bestLapSec >= p1BestLap) {
        valueText = `+${(bestLapSec - p1BestLap).toFixed(3)}`;
      } else if (entry.gapToLeaderSec !== undefined && entry.gapToLeaderSec !== null) {
        valueText = `+${Math.max(0, entry.gapToLeaderSec).toFixed(3)}`;
      } else {
        valueText = 'NO TIME';
      }
    }

    const miniSectors: [SectorColor, SectorColor, SectorColor] | null =
      Array.isArray(entry.miniSectors) && entry.miniSectors.length === 3
        ? [entry.miniSectors[0], entry.miniSectors[1], entry.miniSectors[2]]
        : null;

    return {
      code,
      fullName: (entry.fullName || code).trim().toUpperCase(),
      teamId: team.id,
      teamColor: team.color,
      position: pos,
      bestLapSec,
      tyre: entry.tyre,
      tyreAgeLaps,
      valueText,
      gainedLostDirection,
      intervalSec,
      showTyre: !retired,
      hasFastestLap: Boolean(fastestCode && code === fastestCode),
      isFastestLapFlash: Boolean(flashCode && code === flashCode),
      inPit,
      finished,
      retired,
      isPlayer: Boolean(entry.isPlayer),
      positionDelta,
      warningBadge: entry.warningBadge ?? null,
      miniSectors,
      inBattle: false,
      battleGapAfterText: null,
      hasMiniCamera: Boolean(miniCamCode && code === miniCamCode),
    };
  });

  // Resolve optional active head-to-head BATTLE expansion ("BATTLE FOR 1ST")
  let normalizedBattle: NormalizedLeaderboardBattle | null = null;
  if (
    !input.raceWinner &&
    input.battle &&
    Array.isArray(input.battle.driverCodes) &&
    input.battle.driverCodes.length >= 2
  ) {
    const requestedCodes = input.battle.driverCodes
      .map((c) => c.trim().toUpperCase().slice(0, 3))
      .filter(Boolean);
    const matchedIndices = requestedCodes
      .map((c) => rows.findIndex((r) => r.code === c))
      .filter((i) => i >= 0)
      .sort((a, b) => a - b);

    const uniqueIndices = Array.from(new Set(matchedIndices));
    if (uniqueIndices.length >= 2) {
      const startIndex = uniqueIndices[0];
      const forPosition =
        input.battle.forPosition !== undefined && input.battle.forPosition > 0
          ? Math.round(input.battle.forPosition)
          : rows[startIndex].position;
      const ord = formatOrdinalPositionParts(forPosition);
      const style = input.battle.style ?? 'expanded_gaps';

      for (let k = 0; k < uniqueIndices.length; k++) {
        const rowIdx = uniqueIndices[k];
        rows[rowIdx].inBattle = true;
        if (style === 'expanded_gaps' && k < uniqueIndices.length - 1) {
          const nextRowIdx = uniqueIndices[k + 1];
          const explicitGap = input.battle.gapsSec?.[k];
          const gapVal =
            explicitGap !== undefined && explicitGap !== null && Number.isFinite(explicitGap)
              ? Math.max(0, explicitGap)
              : rows[nextRowIdx].intervalSec ?? 0.35;
          rows[rowIdx].battleGapAfterText = `+${gapVal.toFixed(3)}`;
        }
      }

      normalizedBattle = {
        forPosition,
        headerText: `BATTLE FOR ${ord.num}${ord.suffix}`,
        headerOrdinalPrefix: `BATTLE FOR ${ord.num}`,
        headerOrdinalSuffix: ord.suffix,
        startIndex,
        driverCodes: uniqueIndices.map((idx) => rows[idx].code),
        style,
      };
    }
  }

  const verifiedMiniCamCode =
    !input.raceWinner && miniCamCode && rows.some((r) => r.code === miniCamCode)
      ? miniCamCode
      : null;

  const sessionLabels: Record<LeaderboardSessionType, string> = {
    race: 'LAP',
    sprint: 'SPRINT',
    fp1: 'FP1',
    fp2: 'FP2',
    fp3: 'FP3',
    q1: 'Q1',
    q2: 'Q2',
    q3: 'Q3',
  };

  let headerPrimary = sessionLabels[input.sessionType];
  let headerLapBold = '';
  let headerLapSuffix = '';

  if (isRaceSession) {
    const safeLap = Math.max(1, Math.min(Math.max(1, input.totalLaps), Math.round(input.lap)));
    const safeTotal = Math.max(1, Math.round(input.totalLaps));
    headerPrimary = input.sessionType === 'sprint' ? 'SPRINT' : 'LAP';
    headerLapBold = String(safeLap);
    headerLapSuffix = `/ ${safeTotal}`;
  } else {
    headerPrimary = sessionLabels[input.sessionType];
    headerLapBold = formatSessionClock(input.sessionClockSec ?? (practiceSession ? 3600 : 900));
    headerLapSuffix = '';
  }

  let columnSubHeader: string | null = null;
  if (isRaceSession) {
    if (displayColumn === 'tyre_age') {
      columnSubHeader = 'TYRE AGE (LAPS)';
    } else if (displayColumn === 'leader') {
      columnSubHeader = 'TO LEADER';
    } else if (displayColumn === 'gained_lost') {
      columnSubHeader = 'GAINED / LOST';
    }
  }

  // Strictly NO elimination zone in Practice or Q3; only Q1 (15) and Q2 (10)
  let eliminationCutoff: number | null = null;
  if (qualiSession) {
    if (input.eliminationCutoff !== undefined) {
      eliminationCutoff = input.sessionType === 'q3' ? null : input.eliminationCutoff;
    } else if (input.sessionType === 'q1') {
      eliminationCutoff = 15;
    } else if (input.sessionType === 'q2') {
      eliminationCutoff = 10;
    }
  }

  const sectorTimings: DriverSectorTimingInput[] =
    Array.isArray(input.sectorTimings) && input.sectorTimings.length > 0
      ? input.sectorTimings.slice(0, 4)
      : input.sectorTiming
        ? [input.sectorTiming]
        : [];

  return {
    sessionType: input.sessionType,
    isRaceSession,
    isPracticeSession: practiceSession,
    isQualiSession: qualiSession,
    headerPrimary,
    headerLapBold,
    headerLapSuffix,
    columnSubHeader,
    displayColumn,
    eliminationCutoff,
    trackFlag: resolveLeaderboardTrackFlag(input.trackFlag),
    fastestLapDriverCode: fastestCode,
    fastestLapFlashCode: flashCode,
    battle: normalizedBattle,
    miniCameraDriverCode: verifiedMiniCamCode,
    raceWinner: input.raceWinner ?? null,
    rows,
    sectorTiming: sectorTimings[0] ?? null,
    sectorTimings,
  };
}
