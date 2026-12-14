import {F1_TEAMS, type F1TeamId} from './f1TeamLogos';

export type TeamRadioSpeaker = 'driver' | 'engineer';

export interface TeamRadioMessageLine {
  speaker: TeamRadioSpeaker;
  text: string;
  /**
   * Optional delay in seconds from transmission start before this line appears.
   * Allows external callers to schedule a driver -> engineer back-and-forth in a single payload.
   * Omit or set `0` to display immediately.
   */
  delaySec?: number;
  /** Optional explicit speaker tag (e.g. 'INGENIERO', 'GP', 'BONO') shown above the line when provided */
  speakerLabel?: string;
}

/**
 * Pure external payload for live appending a reply (typically from the Race Engineer)
 * into an active transmission—or opening the radio directly if none is currently active.
 */
export interface TeamRadioAppendInput {
  speaker: TeamRadioSpeaker;
  text: string;
  speakerLabel?: string;
  /** Seconds to extend remaining on-screen duration when the reply arrives (default: 5.5s) */
  extendDurationSec?: number;
  /** Whether to trigger the radio reply chirp sound hook (default: true) */
  playBeep?: boolean;
  /** Optional driver context used ONLY if no transmission is currently open */
  driverName?: string;
  driverNumber?: number | string;
  teamId?: F1TeamId;
  teamColor?: string;
  label?: string;
}

/**
 * Pure external contract for `F1TeamRadioHud`.
 * External callers (live telemetry, WebSocket, game events, or scripted radio)
 * pass this object to `hud.showTransmission(input)` and can append live engineer
 * responses at any time via `hud.sendEngineerReply(...)` or `hud.appendMessage(...)`.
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
  /** Optional transcript lines shown below waveform (accepts `{speaker, text, delaySec?}` objects or plain strings) */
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
  /** Currently visible transcript lines at `elapsedSec` (respecting optional `delaySec`) */
  lines: TeamRadioMessageLine[];
  /** Total scheduled lines in the transmission */
  totalLines: number;
  /** Speaker currently speaking (derived from the most recently revealed line) */
  activeSpeaker: TeamRadioSpeaker;
  progress01: number; // 0..1 across duration
  remainingSec: number;
  bars: number[]; // 0..1 normalized heights for audio equalizer columns
}

/** Authentic stepped F1 TV equalizer column count (24 crisp broadcast bars) */
export const RADIO_WAVEFORM_BARS = 24;

function normalizeRadioLine(
  raw: TeamRadioMessageLine | string,
  index: number,
): TeamRadioMessageLine | null {
  if (typeof raw === 'string') {
    const text = raw.trim().toUpperCase();
    if (!text) return null;
    return {
      speaker: index % 2 === 0 ? 'driver' : 'engineer',
      text,
      delaySec: 0,
    };
  }
  const text = String(raw?.text ?? '').trim().toUpperCase();
  if (!text) return null;
  const delaySec =
    typeof raw?.delaySec === 'number' && Number.isFinite(raw.delaySec)
      ? Math.max(0, raw.delaySec)
      : 0;
  const speakerLabel = raw?.speakerLabel?.trim().toUpperCase();
  return {
    speaker: raw?.speaker === 'engineer' ? 'engineer' : 'driver',
    text,
    delaySec,
    ...(speakerLabel ? {speakerLabel} : {}),
  };
}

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
          0.14,
          0.56 +
            0.34 * Math.sin(t * 7.8) +
            0.22 * Math.sin(t * 17.3 + 0.7) * Math.cos(t * 2.9),
        );

  const bars: number[] = [];
  for (let i = 0; i < barCount; i++) {
    const u = i / Math.max(1, barCount - 1);
    const bandWeight =
      0.38 +
      0.62 * Math.exp(-Math.pow((u - 0.58) / 0.27, 2)) +
      0.28 * Math.exp(-Math.pow((u - 0.22) / 0.16, 2));
    const harmonic =
      0.5 +
      0.34 * Math.sin(t * 13.8 + i * 0.96) +
      0.22 * Math.cos(t * 22.4 - i * 1.48);
    // Subtle quantize step for authentic F1 TV stepped-column silhouette
    const rawHeight = Math.max(0.08, Math.min(1, bandWeight * harmonic * syllableGate));
    const stepped = Math.round(rawHeight * 12) / 12;
    bars.push(Number(Math.max(0.08, Math.min(1, stepped)).toFixed(3)));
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
      totalLines: 0,
      activeSpeaker: 'driver',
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

  const allNormalized = (input.lines ?? [])
    .map((line, index) => normalizeRadioLine(line, index))
    .filter((line): line is TeamRadioMessageLine => line !== null);

  const visibleLines = allNormalized.filter(
    (line) => (line.delaySec ?? 0) <= safeElapsed + 1e-6,
  );
  const activeSpeaker: TeamRadioSpeaker =
    visibleLines.length > 0
      ? visibleLines[visibleLines.length - 1].speaker
      : (allNormalized[0]?.speaker ?? 'driver');

  return {
    active,
    driverName: (input.driverName || 'PILOTO').trim().toUpperCase().slice(0, 16),
    driverNumber: String(input.driverNumber ?? '').trim().slice(0, 3),
    teamId: team.id,
    teamColor,
    radioTextColor: team.radioTextColor,
    label: (input.label || 'RADIO').trim().toUpperCase().slice(0, 12),
    lines: visibleLines,
    totalLines: allNormalized.length,
    activeSpeaker,
    progress01,
    remainingSec,
    bars: active
      ? computeRadioWaveformBars(safeElapsed, RADIO_WAVEFORM_BARS, input.audioLevel)
      : new Array(RADIO_WAVEFORM_BARS).fill(0.08),
  };
}

/**
 * Pure helper to append a live message (e.g. an incoming Race Engineer reply)
 * to an active transmission or open a new transmission if none is currently visible.
 */
export function appendTeamRadioMessage(
  currentInput: TeamRadioInput | null,
  currentElapsedSec: number,
  reply: TeamRadioAppendInput,
  fallbackContext?: {
    driverName: string;
    driverNumber: number | string;
    teamId: F1TeamId;
    teamColor?: string;
  },
): {
  nextInput: TeamRadioInput;
  nextElapsedSec: number;
  appendedLine: TeamRadioMessageLine | null;
  openedFresh: boolean;
} {
  const cleanText = String(reply.text ?? '').trim().toUpperCase();
  const speakerLabel = reply.speakerLabel?.trim().toUpperCase();
  const extendSec = Math.max(1.5, reply.extendDurationSec ?? 5.5);

  if (!cleanText) {
    const base: TeamRadioInput = currentInput ?? {
      driverName: reply.driverName ?? fallbackContext?.driverName ?? 'VERSTAPPEN',
      driverNumber: reply.driverNumber ?? fallbackContext?.driverNumber ?? 1,
      teamId: reply.teamId ?? fallbackContext?.teamId ?? 'redbull',
      teamColor: reply.teamColor ?? fallbackContext?.teamColor,
      label: reply.label ?? 'RADIO',
      durationSec: extendSec,
      lines: [],
    };
    return {
      nextInput: base,
      nextElapsedSec: currentInput ? Math.max(0, currentElapsedSec) : 0,
      appendedLine: null,
      openedFresh: false,
    };
  }

  const normalizedLine: TeamRadioMessageLine = {
    speaker: reply.speaker === 'engineer' ? 'engineer' : 'driver',
    text: cleanText,
    delaySec: 0,
    ...(speakerLabel ? {speakerLabel} : {}),
  };

  if (!currentInput) {
    const freshInput: TeamRadioInput = {
      driverName: reply.driverName ?? fallbackContext?.driverName ?? 'VERSTAPPEN',
      driverNumber: reply.driverNumber ?? fallbackContext?.driverNumber ?? 1,
      teamId: reply.teamId ?? fallbackContext?.teamId ?? 'redbull',
      teamColor: reply.teamColor ?? fallbackContext?.teamColor,
      label: reply.label ?? 'RADIO',
      durationSec: extendSec,
      lines: [normalizedLine],
    };
    return {
      nextInput: freshInput,
      nextElapsedSec: 0,
      appendedLine: normalizedLine,
      openedFresh: true,
    };
  }

  const safeElapsed = Math.max(0, Number.isFinite(currentElapsedSec) ? currentElapsedSec : 0);
  const existingLines = (currentInput.lines ?? [])
    .map((line, index) => normalizeRadioLine(line, index))
    .filter((line): line is TeamRadioMessageLine => line !== null);

  // Keep only the last 3 lines + new reply (max 4 lines) so broadcast card never overflows screen
  const trimmedExisting = existingLines.slice(-3);
  const stampedReply: TeamRadioMessageLine = {
    ...normalizedLine,
    delaySec: Number(safeElapsed.toFixed(3)),
  };

  const prevDuration = Math.max(1.5, currentInput.durationSec ?? 7.5);
  const nextDuration = Math.max(prevDuration, safeElapsed + extendSec);

  return {
    nextInput: {
      ...currentInput,
      durationSec: nextDuration,
      lines: [...trimmedExisting, stampedReply],
    },
    nextElapsedSec: safeElapsed,
    appendedLine: stampedReply,
    openedFresh: false,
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
    durationSec: 10.0,
    lines: [
      {
        speaker: 'driver',
        text: '"THIS IS SO INCREDIBLY FRUSTRATING. WE\'VE LOST ALL COMPETITIVENESS. YOU JUST HAVE TO LISTEN TO ME."',
        delaySec: 0,
      },
      {
        speaker: 'driver',
        text: '"NOW IT\'S JUST UNDRIVEABLE. IT\'S A MIRACLE IF WE FINISH ON THE PODIUM."',
        delaySec: 0,
      },
      {
        speaker: 'engineer',
        text: '"COPY CHARLES, WE ARE CHECKING THE BALANCE. STAY ON PLAN B."',
        delaySec: 3.4,
      },
    ],
  },
  {
    driverName: 'VERSTAPPEN',
    driverNumber: 1,
    teamId: 'redbull',
    durationSec: 9.5,
    lines: [
      {
        speaker: 'engineer',
        text: '"YOU\'VE GOT NORRIS... NOT OPENING A LAP BEHIND YOU"',
        delaySec: 0,
      },
      {
        speaker: 'engineer',
        text: '"OR MAYBE HE IS... COMING THROUGH"',
        delaySec: 0,
      },
      {
        speaker: 'driver',
        text: '"YEAH, I SEE HIM. JUST FOCUS ON OUR GAP AHEAD."',
        delaySec: 3.0,
      },
    ],
  },
  {
    driverName: 'RUSSELL',
    driverNumber: 63,
    teamId: 'mercedes',
    durationSec: 8.5,
    lines: [
      {
        speaker: 'driver',
        text: '"REARS ARE STARTING TO OVERHEAT IN TURN 11. HOW IS THE GAP TO PIASTRI?"',
        delaySec: 0,
      },
      {
        speaker: 'engineer',
        text: '"GEORGE, GAP IS 0.8 BEHIND. DRS ENABLED NEXT ZONE, BATTERY FULL."',
        delaySec: 2.6,
      },
    ],
  },
  {
    driverName: 'COLAPINTO',
    driverNumber: 43,
    teamId: 'alpine',
    durationSec: 8.5,
    lines: [
      {
        speaker: 'driver',
        text: '"THE CAR FEELS MEGA ON THESE MEDIUMS! CAN WE EXTEND TWO MORE LAPS?"',
        delaySec: 0,
      },
      {
        speaker: 'engineer',
        text: '"COPY FRANCO, GREAT PACE IN SECTOR TWO. STAY OUT, TARGET PLUS TWO."',
        delaySec: 2.6,
      },
    ],
  },
  {
    driverName: 'PIASTRI',
    driverNumber: 81,
    teamId: 'mclaren',
    durationSec: 8.5,
    lines: [
      {
        speaker: 'engineer',
        text: '"PUSH NOW, OSCAR. YOU ARE 0.2 UP IN SECTOR TWO."',
        delaySec: 0,
      },
      {
        speaker: 'driver',
        text: '"COPY, TRACK EVOLUTION IS HUGE RIGHT NOW."',
        delaySec: 2.4,
      },
    ],
  },
];

/**
 * Sample live Race Engineer replies used by the Studio "Resp. Ingeniero" button
 * to demonstrate real-time incoming engineer replies on any active driver.
 */
export const SAMPLE_ENGINEER_REPLIES: readonly string[] = [
  '"COPY, BOX THIS LAP FOR SOFTS. TARGET PLUS TWO ON THE DASH."',
  '"UNDERSTOOD, WE ARE CHECKING. STAY OUT, PACE IS STRONG IN SECTOR TWO."',
  '"GAP TO CAR BEHIND IS 0.7 SECONDS. USE OVERTAKE ON THE MAIN STRAIGHT."',
  '"AFFIRM, MODE PUSH AVAILABLE NEXT LAP. KEEP TYRE TEMPS UNDER CONTROL."',
  '"COPY THAT, CLEAR TRACK AHEAD. PUSH NOW FOR THE UNDERCUT."',
];
