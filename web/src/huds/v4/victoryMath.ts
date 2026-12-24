import {escapeAttr, F1_TEAMS, safeColor, type F1TeamId} from '../f1TeamLogos';

export interface VictoryCardInput {
  /** Driver first name (e.g. 'Max', 'Carlos', 'Lando') */
  firstName: string;
  /** Driver surname (e.g. 'VERSTAPPEN', 'SAINZ', 'NORRIS') */
  lastName: string;
  /** 3-letter broadcast driver code (e.g. 'VER', 'SAI') */
  driverCode?: string;
  /** Permanent car number (e.g. 1, 55, 4) */
  driverNumber?: number | string;
  /** Team identifier for emblem & accent ribbon */
  teamId: F1TeamId;
  /** Optional driver portrait / cutout photo URL or data URI */
  driverPhotoUrl?: string | null;
  /** Optional 2-letter country code for national flag (e.g. 'NL', 'ES', 'GB', 'MC', 'AR') */
  countryCode?: string;
  /** Optional custom country flag image URL */
  countryFlagUrl?: string | null;
  /** Headline label (default: 'RACE WINNER') */
  headline?: string;
  /** Optional circuit / Grand Prix subtitle (e.g. 'ABU DHABI GRAND PRIX') */
  grandPrixName?: string;
  /** Optional race lap count summary (e.g. 'LAP 58/58') */
  lapSummary?: string;
  /** Optional winning margin / gap text (e.g. '+4.812s') */
  winningMargin?: string;
  /** Auto-hide duration in seconds (default: 9.5s; pass `Infinity` or <=0 to keep open manually) */
  durationSec?: number;
}

export interface NormalizedVictoryCard {
  firstName: string;
  lastName: string;
  fullNameUpper: string;
  initials: string;
  driverCode: string;
  driverNumber: string;
  teamId: F1TeamId;
  teamName: string;
  teamColor: string;
  driverPhotoUrl: string | null;
  countryCode: string;
  countryFlagUrl: string | null;
  headline: string;
  grandPrixName: string;
  lapSummary: string;
  winningMargin: string;
  durationSec: number;
}

export function formatGrandPrixName(raw?: string | null): string {
  // Nombre del GP tal cual lo carga la liga ("GP de Malasia")
  return (raw ?? '').trim().toUpperCase() || "CM'S F1";
}

export function normalizeVictoryInput(input: VictoryCardInput): NormalizedVictoryCard {
  const team = F1_TEAMS[input.teamId] ?? F1_TEAMS.redbull;
  const firstName = (input.firstName || '').trim();
  const lastName = (input.lastName || 'WINNER').trim().toUpperCase();
  const firstUpper = firstName.toUpperCase();
  const fullNameUpper = firstUpper ? `${firstUpper} ${lastName}` : lastName;
  const initials = `${firstUpper.charAt(0) || ''}${lastName.charAt(0) || 'F1'}`.slice(0, 2);
  const photo =
    typeof input.driverPhotoUrl === 'string' && input.driverPhotoUrl.trim().length > 0
      ? input.driverPhotoUrl.trim()
      : null;
  const flagUrl =
    typeof input.countryFlagUrl === 'string' && input.countryFlagUrl.trim().length > 0
      ? input.countryFlagUrl.trim()
      : null;

  return {
    firstName: firstUpper,
    lastName,
    fullNameUpper,
    initials,
    driverCode: (input.driverCode || lastName.slice(0, 3)).trim().toUpperCase().slice(0, 3),
    driverNumber: input.driverNumber !== undefined ? String(input.driverNumber).trim() : '',
    teamId: team.id,
    teamName: team.name,
    teamColor: team.color,
    driverPhotoUrl: photo,
    countryCode: (input.countryCode || '').trim().toUpperCase().slice(0, 2),
    countryFlagUrl: flagUrl,
    headline: (input.headline || 'GANADOR').trim().toUpperCase(),
    grandPrixName: (input.grandPrixName || '').trim().toUpperCase(),
    lapSummary: (input.lapSummary || '').trim().toUpperCase(),
    winningMargin: (input.winningMargin || '').trim(),
    durationSec:
      input.durationSec !== undefined && Number.isFinite(input.durationSec)
        ? input.durationSec <= 0
          ? Number.POSITIVE_INFINITY
          : Math.max(2.0, input.durationSec)
        : 9.5,
  };
}

/**
 * Renders crisp inline SVG national flags for official F1 broadcast winner & DHL fastest lap banners.
 */
export function renderCountryFlagHtml(
  countryCode?: string | null,
  customFlagUrl?: string | null,
  width = 34,
  height = 22,
): string {
  if (customFlagUrl && /^(https?:\/\/|\/|\.\/|data:image\/)/i.test(customFlagUrl.trim())) {
    return `<img class="f1-flag-img" src="${escapeAttr(customFlagUrl.trim())}" alt="${escapeAttr((countryCode || 'FLAG').toUpperCase())}" width="${width}" height="${height}" referrerpolicy="no-referrer" />`;
  }
  const code = (countryCode || 'F1').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
  let inner = '';
  switch (code) {
    case 'NL':
      inner = `<rect width="30" height="6.67" y="0" fill="#ae1c28"/><rect width="30" height="6.67" y="6.66" fill="#ffffff"/><rect width="30" height="6.67" y="13.33" fill="#21468b"/>`;
      break;
    case 'MC':
    case 'ID':
      inner = `<rect width="30" height="10" y="0" fill="#ce1126"/><rect width="30" height="10" y="10" fill="#ffffff"/>`;
      break;
    case 'SG':
      inner = `<rect width="30" height="10" y="0" fill="#ef3340"/><rect width="30" height="10" y="10" fill="#ffffff"/><circle cx="6.5" cy="5" r="3" fill="#ffffff"/><circle cx="7.7" cy="5" r="2.5" fill="#ef3340"/>`;
      break;
    case 'AE':
      inner = `<rect width="8" height="20" x="0" y="0" fill="#ff0000"/><rect width="22" height="6.67" x="8" y="0" fill="#00732f"/><rect width="22" height="6.67" x="8" y="6.66" fill="#ffffff"/><rect width="22" height="6.67" x="8" y="13.33" fill="#000000"/>`;
      break;
    case 'ES':
      inner = `<rect width="30" height="5" y="0" fill="#aa151b"/><rect width="30" height="10" y="5" fill="#f1bf00"/><rect width="30" height="5" y="15" fill="#aa151b"/><circle cx="9" cy="10" r="2.4" fill="#aa151b"/>`;
      break;
    case 'FR':
      inner = `<rect width="10" height="20" x="0" fill="#0055a4"/><rect width="10" height="20" x="10" fill="#ffffff"/><rect width="10" height="20" x="20" fill="#ef4135"/>`;
      break;
    case 'IT':
      inner = `<rect width="10" height="20" x="0" fill="#009246"/><rect width="10" height="20" x="10" fill="#ffffff"/><rect width="10" height="20" x="20" fill="#ce2b37"/>`;
      break;
    case 'DE':
      inner = `<rect width="30" height="6.67" y="0" fill="#000000"/><rect width="30" height="6.67" y="6.66" fill="#dd0000"/><rect width="30" height="6.67" y="13.33" fill="#ffce00"/>`;
      break;
    case 'AR':
      inner = `<rect width="30" height="6.67" y="0" fill="#74acdf"/><rect width="30" height="6.67" y="6.66" fill="#ffffff"/><rect width="30" height="6.67" y="13.33" fill="#74acdf"/><circle cx="15" cy="10" r="2.1" fill="#f6b40e"/>`;
      break;
    case 'GB':
    case 'UK':
      inner = `<rect width="30" height="20" fill="#012169"/><path d="M0 0L30 20M30 0L0 20" stroke="#ffffff" stroke-width="3.4"/><path d="M0 0L30 20M30 0L0 20" stroke="#c8102e" stroke-width="1.6"/><path d="M15 0V20M0 10H30" stroke="#ffffff" stroke-width="5.4"/><path d="M15 0V20M0 10H30" stroke="#c8102e" stroke-width="3"/>`;
      break;
    case 'US':
      inner = `<rect width="30" height="20" fill="#ffffff"/><path d="M0 1.4H30M0 4.3H30M0 7.2H30M0 10.1H30M0 13H30M0 15.9H30M0 18.8H30" stroke="#b22234" stroke-width="1.5"/><rect width="13" height="10.8" fill="#3c3b6e"/>`;
      break;
    case 'AU':
      inner = `<rect width="30" height="20" fill="#00008b"/><rect width="13" height="9" fill="#012169"/><path d="M0 0L13 9M13 0L0 9" stroke="#ffffff" stroke-width="1.8"/><path d="M6.5 0V9M0 4.5H13" stroke="#ff0000" stroke-width="1.4"/><circle cx="22" cy="6" r="1.4" fill="#ffffff"/><circle cx="25" cy="11" r="1.2" fill="#ffffff"/><circle cx="21" cy="15" r="1.6" fill="#ffffff"/>`;
      break;
    case 'NZ':
      inner = `<rect width="30" height="20" fill="#00247d"/><rect width="13" height="9" fill="#012169"/><path d="M0 0L13 9M13 0L0 9" stroke="#ffffff" stroke-width="1.6"/><path d="M6.5 0V9M0 4.5H13" stroke="#cc142b" stroke-width="1.3"/><circle cx="22" cy="5.5" r="1.3" fill="#cc142b" stroke="#fff" stroke-width="0.4"/><circle cx="25" cy="10" r="1.2" fill="#cc142b" stroke="#fff" stroke-width="0.4"/><circle cx="21.5" cy="15" r="1.5" fill="#cc142b" stroke="#fff" stroke-width="0.4"/>`;
      break;
    case 'JP':
      inner = `<rect width="30" height="20" fill="#ffffff"/><circle cx="15" cy="10" r="5.5" fill="#bc002d"/>`;
      break;
    case 'CA':
      inner = `<rect width="7.5" height="20" x="0" fill="#ff0000"/><rect width="15" height="20" x="7.5" fill="#ffffff"/><rect width="7.5" height="20" x="22.5" fill="#ff0000"/><polygon points="15,4 16.5,8.5 19.5,8 17.5,11 19,12.5 15.8,12.5 15.8,16 14.2,16 14.2,12.5 11,12.5 12.5,11 10.5,8 13.5,8.5" fill="#ff0000"/>`;
      break;
    case 'BR':
      inner = `<rect width="30" height="20" fill="#009c3b"/><polygon points="15,2.5 27,10 15,17.5 3,10" fill="#ffdf00"/><circle cx="15" cy="10" r="3.8" fill="#002776"/>`;
      break;
    case 'TH':
      inner = `<rect width="30" height="3.4" y="0" fill="#a51931"/><rect width="30" height="3.3" y="3.4" fill="#ffffff"/><rect width="30" height="6.6" y="6.7" fill="#2d2a4a"/><rect width="30" height="3.3" y="13.3" fill="#ffffff"/><rect width="30" height="3.4" y="16.6" fill="#a51931"/>`;
      break;
    case 'MX':
      inner = `<rect width="10" height="20" x="0" fill="#006847"/><rect width="10" height="20" x="10" fill="#ffffff"/><rect width="10" height="20" x="20" fill="#ce1126"/><circle cx="15" cy="10" r="2.2" fill="#7c5628"/>`;
      break;
    case 'FI':
      inner = `<rect width="30" height="20" fill="#ffffff"/><path d="M10 0V20M0 10H30" stroke="#003580" stroke-width="4.5"/>`;
      break;
    case 'AT':
      inner = `<rect width="30" height="6.67" y="0" fill="#ed2939"/><rect width="30" height="6.67" y="6.66" fill="#ffffff"/><rect width="30" height="6.67" y="13.33" fill="#ed2939"/>`;
      break;
    default:
      inner = `<rect width="30" height="20" fill="#0f172a"/><rect width="30" height="4" y="16" fill="#e10600"/><text x="15" y="12" text-anchor="middle" fill="#f8fafc" font-family="'Formula1', sans-serif" font-size="8" font-weight="700">${code}</text>`;
      break;
  }
  return `<svg class="f1-flag-svg" viewBox="0 0 30 20" width="${width}" height="${height}" aria-label="${code} flag">${inner}</svg>`;
}

/**
 * Fallback crisp SVG silhouette shown inside Winner / DHL Fastest Lap photo slots
 * whenever no custom photo URL (`driverPhotoUrl`) is provided.
 */
export function renderDriverSilhouetteFallbackHtml(
  initials: string,
  teamColor: string,
): string {
  const safeInitials = escapeAttr((initials || 'F1').toUpperCase().slice(0, 2));
  const accent = safeColor(teamColor);
  return `<div class="f1-driver-photo-fallback" style="--driver-accent:${accent}">
    <svg viewBox="0 0 80 90" width="100%" height="100%" aria-hidden="true">
      <path d="M40 12c-10 0-17 7.5-17 18.5 0 9.8 6.8 18 17 18s17-8.2 17-18C57 19.5 50 12 40 12z" fill="rgba(226,232,240,0.92)" />
      <path d="M12 88c2-18 13-29 28-29s26 11 28 29H12z" fill="${accent}" />
      <path d="M23 59l17 12 17-12" fill="none" stroke="rgba(255,255,255,0.45)" stroke-width="2" />
    </svg>
    <span class="f1-driver-photo-initials">${safeInitials}</span>
  </div>`;
}
