import {F1_TEAMS, type F1TeamId} from './f1TeamLogos';

export interface TeamRadioMessageLine {
  speaker: 'driver' | 'engineer';
  text: string;
}

/**
 * Pure external contract for `F1TeamRadioHud`.
 * External callers (live telemetry, WebSocket, game events, or scripted radio)
 * pass this object to `hud.showTransmission(input)` and the HUD reacts & animates.
 */
export interface TeamRadioInput {
  /** Driver surname shown in header (e.g. 'LECLERC', 'RUSSELL', 'VERSTAPPEN') */
  driverName: string;
  /** Permanent car number (e.g. 16, 63, 1, 4, 43) */
  driverNumber: number | string;
  /** Team identifier for authentic crest logo & default broadcast color */
  teamId: F1TeamId;
  /** Optional custom team accent color override (CSS hex) */
  teamColor?: string;
  /** Optional radio header caption (default: 'RADIO') */
  label?: string;
  /** Optional transcript lines shown below waveform (accepts `{speaker, text}` objects or plain strings) */
  lines?: Array<TeamRadioMessageLine | string>;
  /** How long the transmission stays on screen in seconds (default: 7.5s) */
  durationSec?: number;
  /** Optional external audio amplitude level 0..1 (if omitted, realistic speech cadence is animated) */
  audioLevel?: number;
}

export interface TeamRadioState {
  active: boolean;
  driverName: string;
  driverNumber: string;
  teamId: F1TeamId;
  teamColor: string;
  radioTextColor: string;
  label: string;
  lines: TeamRadioMessageLine[];
  progress01: number; // 0..1 across duration
  remainingSec: number;
  bars: number[]; // 0..1 normalized heights for audio equalizer columns
}

export const RADIO_WAVEFORM_BARS = 32;

/**
 * Computes realistic F1 radio voice waveform bar heights (0..1) from phase & speech envelope.
 * Pure deterministic function so it is unit-testable and smooth at any frame rate.
 */
export function computeRadioWaveformBars(
  elapsedSec: number,
  barCount = RADIO_WAVEFORM_BARS,
  audioLevel?: number,
): number[] {
  const t = Math.max(0, Number.isFinite(elapsedSec) ? elapsedSec : 0);
  const syllableGate =
    audioLevel !== undefined && Number.isFinite(audioLevel)
      ? Math.max(0.06, Math.min(1, audioLevel))
      : Math.max(
          0.12,
          0.55 +
            0.35 * Math.sin(t * 7.8) +
            0.22 * Math.sin(t * 17.3 + 0.7) * Math.cos(t * 2.9),
        );

  const bars: number[] = [];
  for (let i = 0; i < barCount; i++) {
    const u = i / Math.max(1, barCount - 1);
    const bandWeight =
      0.42 +
      0.58 * Math.exp(-Math.pow((u - 0.56) / 0.28, 2)) +
      0.26 * Math.exp(-Math.pow((u - 0.22) / 0.16, 2));
    const harmonic =
      0.5 +
      0.32 * Math.sin(t * 14.2 + i * 0.92) +
      0.22 * Math.cos(t * 23.5 - i * 1.45);
    const height = Math.max(0.06, Math.min(1, bandWeight * harmonic * syllableGate));
    bars.push(Number(height.toFixed(3)));
  }
  return bars;
}

export function resolveTeamRadioState(
  input: TeamRadioInput | null,
  elapsedSec: number,
): TeamRadioState {
  if (!input) {
    return {
      active: false,
      driverName: '',
      driverNumber: '',
      teamId: 'ferrari',
      teamColor: F1_TEAMS.ferrari.color,
      radioTextColor: F1_TEAMS.ferrari.radioTextColor,
      label: 'RADIO',
      lines: [],
      progress01: 1,
      remainingSec: 0,
      bars: new Array(RADIO_WAVEFORM_BARS).fill(0.08),
    };
  }

  const team = F1_TEAMS[input.teamId] ?? F1_TEAMS.ferrari;
  const duration = Math.max(1.5, input.durationSec ?? 7.5);
  const safeElapsed = Math.max(0, Number.isFinite(elapsedSec) ? elapsedSec : 0);
  const active = safeElapsed < duration;
  const progress01 = Math.max(0, Math.min(1, safeElapsed / duration));
  const remainingSec = Math.max(0, duration - safeElapsed);

  const teamColor =
    input.teamColor && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(input.teamColor)
      ? input.teamColor
      : team.color;

  return {
    active,
    driverName: (input.driverName || 'PILOTO').trim().toUpperCase().slice(0, 16),
    driverNumber: String(input.driverNumber ?? '').trim().slice(0, 3),
    teamId: team.id,
    teamColor,
    radioTextColor: team.radioTextColor,
    label: (input.label || 'RADIO').trim().toUpperCase().slice(0, 12),
    lines: (input.lines ?? [])
      .map((line, index): TeamRadioMessageLine => {
        if (typeof line === 'string') {
          return {
            speaker: index % 2 === 0 ? 'driver' : 'engineer',
            text: line.trim().toUpperCase(),
          };
        }
        return {
          speaker: line?.speaker === 'engineer' ? 'engineer' : 'driver',
          text: String(line?.text ?? '').trim().toUpperCase(),
        };
      })
      .filter((line) => line.text.length > 0),
    progress01,
    remainingSec,
    bars: active
      ? computeRadioWaveformBars(safeElapsed, RADIO_WAVEFORM_BARS, input.audioLevel)
      : new Array(RADIO_WAVEFORM_BARS).fill(0.08),
  };
}

/**
 * Sample F1 broadcast radio transmissions for quick testing/demonstration
 * (kept strictly OUTSIDE `F1TeamRadioHud` so the HUD itself stays a pure receiver).
 */
export const SAMPLE_TEAM_RADIOS: readonly TeamRadioInput[] = [
  {
    driverName: 'LECLERC',
    driverNumber: 16,
    teamId: 'ferrari',
    durationSec: 8.5,
    lines: [
      {
        speaker: 'driver',
        text: '"THIS IS SO INCREDIBLY FRUSTRATING. WE\'VE LOST ALL COMPETITIVENESS. YOU JUST HAVE TO LISTEN TO ME."',
      },
      {
        speaker: 'driver',
        text: '"NOW IT\'S JUST UNDRIVEABLE. IT\'S A MIRACLE IF WE FINISH ON THE PODIUM."',
      },
    ],
  },
  {
    driverName: 'RUSSELL',
    driverNumber: 63,
    teamId: 'mercedes',
    durationSec: 6.5,
    lines: [
      {
        speaker: 'engineer',
        text: '"GEORGE, DRS ENABLED NEXT ZONE. BATTERY FULL FOR OVERTAKE."',
      },
      {
        speaker: 'driver',
        text: '"COPY, TYRES FEELING GOOD. PUSHING NOW."',
      },
    ],
  },
  {
    driverName: 'VERSTAPPEN',
    driverNumber: 1,
    teamId: 'redbull',
    durationSec: 7.0,
    lines: [
      {
        speaker: 'engineer',
        text: '"MAX, TARGET PLUS TWO ON THE DASH. BOX THIS LAP FOR SOFTS."',
      },
      {
        speaker: 'driver',
        text: '"SIMPLY LOVELY. LET\'S SEND IT ON THIS OUT LAP."',
      },
    ],
  },
  {
    driverName: 'COLAPINTO',
    driverNumber: 43,
    teamId: 'alpine',
    durationSec: 7.0,
    lines: [
      {
        speaker: 'engineer',
        text: '"FRANCO, GREAT PACE IN SECTOR TWO. GAP TO CAR AHEAD IS 0.8."',
      },
      {
        speaker: 'driver',
        text: '"COPY THAT! WE HAVE DRS NEXT STRAIGHT, GOING FOR IT."',
      },
    ],
  },
  {
    driverName: 'PIASTRI',
    driverNumber: 81,
    teamId: 'mclaren',
    durationSec: 7.0,
    lines: [
      {
        speaker: 'engineer',
        text: '"PUSH NOW, OSCAR. YOU ARE 0.2 UP IN SECTOR TWO."',
      },
      {
        speaker: 'driver',
        text: '"COPY, TRACK EVOLUTION IS HUGE RIGHT NOW."',
      },
    ],
  },
];
