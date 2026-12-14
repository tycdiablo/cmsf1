import {F1_TEAMS, type F1TeamId} from './f1TeamLogos';

/**
 * Official FIA Race Control / Stewards broadcast notification types:
 * - `noted`               -> Race Control took note of an incident to review.
 * - `under_investigation` -> Stewards opened a formal investigation.
 * - `no_further_action`   -> Stewards closed the case without penalty.
 * - `time_penalty`        -> Official red Time Penalty verdict (5s / 10s).
 * - `drive_through`       -> Official red Drive-Through Penalty verdict.
 * - `stop_and_go`         -> Official red Stop-and-Go Penalty verdict (4-block card or Stewards bar).
 * - `stewards_notice`     -> Generic FIA Race Control / Stewards announcement.
 */
export type RaceControlMessageType =
  | 'noted'
  | 'under_investigation'
  | 'no_further_action'
  | 'time_penalty'
  | 'drive_through'
  | 'stop_and_go'
  | 'stewards_notice';

/**
 * Visual broadcast layout mode:
 * - `'notice_bar'`   -> Navy FIA ribbon with 2 uppercase lines (Noted / Under Investigation / No Further Action)
 * - `'stewards_bar'` -> Navy FIA ribbon + red `!` box on right (e.g. Stop-and-Go text verdict)
 * - `'penalty_card'` -> Iconic 4-block FIA | RED VERDICT | Driver Name + Team Logo | RED `!` banner
 */
export type RaceControlVisualLayout = 'notice_bar' | 'stewards_bar' | 'penalty_card';

export interface RaceControlInput {
  type: RaceControlMessageType;
  /** Optional explicit layout override (auto-selected cleanly from `type` when omitted) */
  layout?: RaceControlVisualLayout;
  /** Primary top line for notice/stewards bars (auto-built when omitted) */
  header?: string;
  /** Secondary detail line for notice/stewards bars (auto-built when omitted) */
  detail?: string;
  /** Involved drivers for incident notices (e.g. ['VERSTAPPEN', 'NORRIS']) */
  drivers?: string[];
  /** Corner number or label (e.g. 1, 5, 'TURN 1') */
  turn?: number | string | null;
  /** Incident reason (e.g. 'IMPEDING', 'CAUSING A COLLISION', 'LEAVING THE TRACK AND GAINING AN ADVANTAGE') */
  reason?: string;
  /** Penalty seconds for `time_penalty` or `stop_and_go` (e.g. 5 or 10) */
  penaltySeconds?: number;
  /** Custom top line in red verdict box (e.g. '5 SECOND', 'PASO POR BOXES') */
  penaltyTopLine?: string;
  /** Custom bottom line in red verdict box (e.g. 'PENALIZACIÓN DE TIEMPO', 'STOP AND GO') */
  penaltyBottomLine?: string;
  /** Driver first name for 4-block penalty card (e.g. 'Yuki', 'George', 'Franco') */
  driverFirstName?: string;
  /** Driver surname for 4-block penalty card (e.g. 'TSUNODA', 'RUSSELL', 'COLAPINTO') */
  driverLastName?: string;
  /** Optional 3-letter code (e.g. 'COL', 'TSU') */
  driverCode?: string;
  /** Optional car number (e.g. 43, 22) */
  carNumber?: number | string;
  /** Team identifier for surname accent color & team crest */
  teamId?: F1TeamId;
  /** Optional explicit override for surname color (e.g. Alpine pink '#ff87bc') */
  driverNameColor?: string;
  /** Show the red `!` alert block on the right side */
  showAlertBox?: boolean;
  /** Display duration in seconds before auto-hiding (default: 8.0s; <= 0 stays visible until `hide()`) */
  durationSec?: number;
}

export interface NormalizedRaceControlState {
  type: RaceControlMessageType;
  layout: RaceControlVisualLayout;
  isPenalty: boolean;
  showAlertBox: boolean;
  headerText: string;
  detailText: string;
  penaltyTopLine: string;
  penaltyBottomLine: string;
  driverFirstName: string;
  driverLastName: string;
  teamId: F1TeamId | null;
  driverNameColor: string;
  durationSec: number;
}

const PENALTY_TYPES: ReadonlySet<RaceControlMessageType> = new Set([
  'time_penalty',
  'drive_through',
  'stop_and_go',
]);

/**
 * Broadcast penalty surname accent colors tuned for readability on dark FIA navy `#0f2146`
 * (matching official F1 graphics, e.g. Alpine pink for Colapinto/Gasly, Ferrari vivid red,
 * Mercedes turquoise, McLaren papaya, Red Bull bright cobalt).
 */
export const FIA_PENALTY_TEAM_NAME_COLORS: Record<F1TeamId, string> = {
  redbull: '#4f86ff',
  mercedes: '#27f4d2',
  mclaren: '#ff8000',
  ferrari: '#ff2b2b',
  alpine: '#ff87bc',
  williams: '#64c4ff',
  aston: '#22c997',
  haas: '#f87171',
  rb: '#6692ff',
  sauber: '#52e252',
  audi: '#e4e4e7',
  cadillac: '#e2e8f0',
};

function formatTurnPrefix(turn: number | string | null | undefined): string {
  if (turn === null || turn === undefined || turn === '') return '';
  if (typeof turn === 'number' && Number.isFinite(turn)) {
    return `CURVA ${Math.max(1, Math.round(turn))}`;
  }
  const clean = String(turn).trim().toUpperCase();
  if (!clean) return '';
  return clean.startsWith('TURN') ? clean : `CURVA ${clean}`;
}

/**
 * Pure deterministic normalizer for `F1RaceControlHud`.
 * Converts raw external FIA Race Control / Stewards inputs into render-ready copy & layout.
 */
export function resolveRaceControlState(input: RaceControlInput): NormalizedRaceControlState {
  const isPenalty = PENALTY_TYPES.has(input.type);
  const driversList = (input.drivers ?? [])
    .map((d) => d.trim().toUpperCase())
    .filter(Boolean);
  const driversJoined = driversList.join(', ');
  const turnText = formatTurnPrefix(input.turn);
  const reasonText = (input.reason ?? '').trim().toUpperCase();

  let layout: RaceControlVisualLayout = input.layout ?? 'notice_bar';
  if (!input.layout) {
    if (isPenalty) {
      layout = input.driverLastName ? 'penalty_card' : 'stewards_bar';
    } else {
      layout = 'notice_bar';
    }
  }

  const showAlertBox =
    input.showAlertBox !== undefined ? Boolean(input.showAlertBox) : isPenalty;

  const secs =
    input.penaltySeconds !== undefined && Number.isFinite(input.penaltySeconds)
      ? Math.max(1, Math.round(input.penaltySeconds))
      : input.type === 'stop_and_go'
        ? 10
        : 5;

  let penaltyTopLine = (input.penaltyTopLine ?? '').trim().toUpperCase();
  let penaltyBottomLine = (input.penaltyBottomLine ?? '').trim().toUpperCase();
  if (!penaltyTopLine || !penaltyBottomLine) {
    if (input.type === 'time_penalty') {
      penaltyTopLine = penaltyTopLine || `${secs} SEGUNDOS`;
      penaltyBottomLine = penaltyBottomLine || 'PENALIZACIÓN DE TIEMPO';
    } else if (input.type === 'drive_through') {
      penaltyTopLine = penaltyTopLine || 'PASO POR BOXES';
      penaltyBottomLine = penaltyBottomLine || 'PENALIZACIÓN';
    } else if (input.type === 'stop_and_go') {
      penaltyTopLine = penaltyTopLine || `${secs} SEGUNDOS`;
      penaltyBottomLine = penaltyBottomLine || 'STOP AND GO';
    } else {
      penaltyTopLine = penaltyTopLine || 'COMISARIOS';
      penaltyBottomLine = penaltyBottomLine || 'PENALIZACIÓN';
    }
  }

  let headerText = (input.header ?? '').trim().toUpperCase();
  let detailText = (input.detail ?? '').trim().toUpperCase();

  if (!headerText) {
    switch (input.type) {
      case 'noted':
        headerText = driversJoined
          ? `DIRECCIÓN DE CARRERA: INCIDENTE ${driversJoined}`
          : 'DIRECCIÓN DE CARRERA: INCIDENTE ANOTADO';
        break;
      case 'under_investigation':
        headerText = driversJoined
          ? `COMISARIOS: INCIDENTE ${driversJoined}`
          : 'COMISARIOS: EN INVESTIGACIÓN';
        break;
      case 'no_further_action':
        headerText = 'COMISARIOS: SIN MÁS ACCIONES';
        break;
      case 'stop_and_go':
      case 'drive_through':
      case 'time_penalty':
        headerText = 'COMISARIOS:';
        break;
      default:
        headerText = 'DIRECCIÓN DE CARRERA:';
        break;
    }
  }

  if (!detailText) {
    if (input.type === 'noted') {
      const parts = [turnText, reasonText, 'ANOTADO'].filter(Boolean);
      detailText = parts.join(' - ');
    } else if (input.type === 'under_investigation') {
      const parts = [turnText, reasonText, 'EN INVESTIGACIÓN'].filter(Boolean);
      detailText = parts.join(' - ');
    } else if (input.type === 'no_further_action') {
      const parts = [driversJoined, turnText, reasonText].filter(Boolean);
      detailText = parts.join(' - ') || 'SIN MÁS ACCIONES';
    } else if (isPenalty) {
      const carSuffix =
        input.carNumber !== undefined && input.driverCode
          ? `PARA EL AUTO ${input.carNumber} (${input.driverCode.toUpperCase()})`
          : input.driverLastName
            ? `PARA ${input.driverLastName.toUpperCase()}`
            : '';
      detailText = `${penaltyTopLine} ${penaltyBottomLine} ${carSuffix}`.trim();
    } else {
      detailText = [driversJoined, turnText, reasonText].filter(Boolean).join(' - ');
    }
  }

  const teamId: F1TeamId | null = input.teamId && F1_TEAMS[input.teamId] ? input.teamId : null;
  const driverNameColor =
    input.driverNameColor ||
    (teamId ? FIA_PENALTY_TEAM_NAME_COLORS[teamId] ?? F1_TEAMS[teamId].color : '#ffffff');

  const durationSec =
    input.durationSec !== undefined && Number.isFinite(input.durationSec)
      ? input.durationSec
      : 8.5;

  return {
    type: input.type,
    layout,
    isPenalty,
    showAlertBox,
    headerText,
    detailText,
    penaltyTopLine,
    penaltyBottomLine,
    driverFirstName: (input.driverFirstName ?? '').trim(),
    driverLastName: (input.driverLastName ?? '').trim().toUpperCase(),
    teamId,
    driverNameColor,
    durationSec,
  };
}

/**
 * Authentic sample Race Control & Stewards messages matching real F1 TV broadcasts
 * (used by the preview buttons in Circuito 3D — external integrators pass their own payloads).
 */
export const SAMPLE_RACE_CONTROL_MESSAGES: readonly RaceControlInput[] = [
  {
    type: 'noted',
    drivers: ['VERSTAPPEN', 'NORRIS'],
    turn: 1,
    reason: 'IMPEDING',
    durationSec: 8,
  },
  {
    type: 'under_investigation',
    drivers: ['VERSTAPPEN', 'NORRIS'],
    turn: 1,
    reason: 'FORCING ANOTHER DRIVER OFF THE TRACK',
    durationSec: 8.5,
  },
  {
    type: 'no_further_action',
    drivers: ['NORRIS', 'TSUNODA'],
    turn: 5,
    reason: 'LEAVING THE TRACK AND GAINING AN ADVANTAGE',
    durationSec: 8.5,
  },
  {
    type: 'time_penalty',
    layout: 'penalty_card',
    penaltySeconds: 5,
    driverFirstName: 'Yuki',
    driverLastName: 'TSUNODA',
    teamId: 'redbull',
    durationSec: 9,
  },
  {
    type: 'time_penalty',
    layout: 'penalty_card',
    penaltySeconds: 5,
    driverFirstName: 'Franco',
    driverLastName: 'COLAPINTO',
    teamId: 'alpine',
    durationSec: 9,
  },
  {
    type: 'drive_through',
    layout: 'penalty_card',
    driverFirstName: 'George',
    driverLastName: 'RUSSELL',
    teamId: 'mercedes',
    durationSec: 9,
  },
  {
    type: 'stop_and_go',
    layout: 'stewards_bar',
    header: 'COMISARIOS:',
    detail: '10 SECOND STOP-AND-GO PENALTY FOR CAR 43 (COL)',
    showAlertBox: true,
    durationSec: 9,
  },
];
