/**
 * Authentic inline vector SVG marks for the official F1 Broadcast graphic
 * package and all 12 Formula 1 teams (including Audi & Cadillac), plus a
 * runtime custom logo override API so external integrators can swap the main
 * brand logo or any team crest with a single function call.
 */

// CM'S F1: los equipos son los de la liga (se registran desde la base con registerHudTeams). No se incluyen los
// escudos ni los colores de las escuderías reales.
export type F1TeamId = string;

export interface F1TeamMeta {
  id: F1TeamId;
  name: string;
  color: string;
  radioTextColor: string;
}

const DEFAULT_TEAM: F1TeamMeta = {id: 'liga', name: "CM'S F1", color: '#e10600', radioTextColor: '#ff7a73'};
const teamRegistry: Record<string, F1TeamMeta> = {};
/** Equipo por id; si no está registrado devuelve el genérico de la liga (también para F1_TEAMS.redbull, etc.). */
export const F1_TEAMS: Record<string, F1TeamMeta> = new Proxy(teamRegistry, {
  get: (t, k) => (typeof k === 'string' && Object.prototype.hasOwnProperty.call(t, k) ? t[k] : typeof k === 'string' ? DEFAULT_TEAM : undefined),
});

const lighten = (hex: string, k = 0.35): string => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * k));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
};

/** Registra los equipos de la liga (id, nombre, color y logo opcional como URL). */
export function registerHudTeams(list: {id: string; name: string; color?: string | null; logo?: string | null}[]): void {
  const logos: Record<string, string | null> = {};
  for (const t of list) {
    const color = t.color && /^#?[0-9a-f]{6}$/i.test(t.color) ? (t.color.startsWith('#') ? t.color : '#' + t.color) : DEFAULT_TEAM.color;
    teamRegistry[t.id] = {id: t.id, name: t.name, color, radioTextColor: lighten(color)};
    logos[t.id] = t.logo || null;
  }
  setCustomHudLogos({teamLogos: logos});
}

/**
 * Custom logo override configuration.
 * Every value can be EITHER:
 * - An image URL (`https://...`, `/assets/...`, `data:image/...`), OR
 * - Raw inline `<svg ...>...</svg>` markup.
 */
export interface HudLogoConfig {
  /** Replaces the main F1 + FIA Championship lockup in the Leaderboard header */
  brandLogo?: string | null;
  /** Optional override for the secondary broadcast watermark */
  f1TvLogo?: string | null;
  /** Optional per-team logo overrides keyed by `F1TeamId` */
  teamLogos?: Partial<Record<F1TeamId, string | null>>;
}

type LogoChangeListener = () => void;

let customLogoConfig: HudLogoConfig = {};
const logoListeners = new Set<LogoChangeListener>();

/**
 * Updates custom logo overrides at runtime and immediately notifies all mounted HUDs.
 */
export function setCustomHudLogos(config: HudLogoConfig): void {
  const nextTeamLogos: Partial<Record<F1TeamId, string | null>> = {
    ...(customLogoConfig.teamLogos ?? {}),
    ...(config.teamLogos ?? {}),
  };
  customLogoConfig = {
    brandLogo: config.brandLogo !== undefined ? config.brandLogo : customLogoConfig.brandLogo,
    f1TvLogo: config.f1TvLogo !== undefined ? config.f1TvLogo : customLogoConfig.f1TvLogo,
    teamLogos: nextTeamLogos,
  };
  for (const listener of logoListeners) {
    try {
      listener();
    } catch {
      // keep notifying other mounted HUDs
    }
  }
}

export function resetCustomHudLogos(): void {
  customLogoConfig = {};
  for (const listener of logoListeners) {
    try {
      listener();
    } catch {
      // ignore
    }
  }
}

export function getCustomHudLogos(): Readonly<HudLogoConfig> {
  return {
    brandLogo: customLogoConfig.brandLogo,
    f1TvLogo: customLogoConfig.f1TvLogo,
    teamLogos: {...(customLogoConfig.teamLogos ?? {})},
  };
}

export function subscribeHudLogos(listener: LogoChangeListener): () => void {
  logoListeners.add(listener);
  return () => {
    logoListeners.delete(listener);
  };
}

/** Texto que va adentro de un innerHTML o de un atributo: nunca como código. */
export function escapeAttr(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/** Un color sólo si es un #hex válido (lo que llega de afuera puede ser cualquier cosa). */
export function safeColor(val: unknown, fallback = '#e10600'): string {
  const v = String(val ?? '').trim();
  return /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) ? v : fallback;
}

function renderCustomLogoAsset(
  source: string,
  alt: string,
  maxWidthPx: number,
  maxHeightPx: number,
  className = 'f1-custom-logo-img',
): string | null {
  const trimmed = source.trim();
  if (!trimmed) return null;
  if (/^<svg[\s>]/i.test(trimmed)) {
    // Como imagen (no pegado en la página): así el navegador no ejecuta nada de lo que traiga adentro
    return `<img src="data:image/svg+xml,${encodeURIComponent(trimmed).replace(/'/g, '%27')}" alt="${escapeAttr(alt)}" class="${className}" style="max-width:${maxWidthPx}px;max-height:${maxHeightPx}px;width:auto;height:auto;object-fit:contain;display:block;" />`;
  }
  if (/^(https?:\/\/|\/|\.\/|data:image\/)/i.test(trimmed)) {
    return `<img src="${escapeAttr(trimmed)}" alt="${escapeAttr(alt)}" referrerpolicy="no-referrer" class="${className}" style="max-width:${maxWidthPx}px;max-height:${maxHeightPx}px;width:auto;height:auto;object-fit:contain;display:block;" />`;
  }
  return null;
}

/** Logo de la liga para el encabezado de la torre (reemplaza la marca de la F1 y la FIA). */
export function getF1OfficialLogoSvg(width = 96, height = 24): string {
  return `<img src="/logo-cmsf1.webp" alt="CM'S F1" style="max-width:${width}px;max-height:${height}px;width:auto;height:auto;display:block;object-fit:contain" />`;
}

export function getF1OfficialHeaderLogoSvg(width = 148, height = 44): string {
  return getF1OfficialLogoSvg(width, height);
}

/**
 * Renders the brand header logo for the Leaderboard (supports custom user/league override).
 * - `variant = 'race'`: clean prominent centered white F1 ribbon (exact 2025 F1 TV Race tower).
 * - `variant = 'lockup'`: full F1 + FIA Formula 1 World Championship™ lockup (Qualifying / FP).
 */
export function renderBrandHeaderLogoHtml(
  width = 148,
  height = 44,
  variant: 'lockup' | 'race' = 'lockup',
): string {
  if (customLogoConfig.brandLogo) {
    const custom = renderCustomLogoAsset(
      customLogoConfig.brandLogo,
      'Broadcast Brand Logo',
      width + 24,
      height + 6,
      'f1-lb-custom-brand',
    );
    if (custom) return custom;
  }
  return variant === 'race'
    ? getF1OfficialLogoSvg(width, height)
    : getF1OfficialHeaderLogoSvg(width, height);
}

/**
 * Crisp 3x3 black-and-white Checkered Flag SVG (no emoji).
 */
export function getCheckeredFlagSvg(size = 17): string {
  return `<svg viewBox="0 0 15 15" width="${size}" height="${size}" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="Finished">
    <rect width="15" height="15" fill="#111318"/>
    <rect x="0" y="0" width="5" height="5" fill="#FFFFFF"/>
    <rect x="10" y="0" width="5" height="5" fill="#FFFFFF"/>
    <rect x="5" y="5" width="5" height="5" fill="#FFFFFF"/>
    <rect x="0" y="10" width="5" height="5" fill="#FFFFFF"/>
    <rect x="10" y="10" width="5" height="5" fill="#FFFFFF"/>
  </svg>`;
}

/**
 * Purple fastest-lap stopwatch broadcast icon.
 */
export function getFastestLapIconSvg(size = 19): string {
  return `<svg viewBox="0 0 18 18" width="${size}" height="${size}" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="Fastest Lap">
    <rect width="18" height="18" rx="2" fill="#9333ea"/>
    <circle cx="9" cy="10.2" r="4.6" stroke="#FFFFFF" stroke-width="1.5"/>
    <path d="M7.2 3.2 H10.8 M9 3.2 V5.4 M9 10.2 L11.4 7.8" stroke="#FFFFFF" stroke-width="1.5" stroke-linecap="round"/>
  </svg>`;
}

/**
 * Renders a team emblem with automatic custom override support.
 */
export function renderTeamLogoHtml(teamId: F1TeamId, size = 17): string {
  const override = customLogoConfig.teamLogos?.[teamId];
  if (override) {
    const custom = renderCustomLogoAsset(
      override,
      F1_TEAMS[teamId]?.name ?? teamId,
      size + 4,
      size + 4,
      'f1-team-custom-logo',
    );
    if (custom) return custom;
  }
  return getTeamLogoSvg(teamId, size);
}

/** Escudo genérico: iniciales del equipo sobre su color (cuando el equipo no tiene logo cargado). */
export function getTeamLogoSvg(teamId: F1TeamId, size = 17): string {
  const t = F1_TEAMS[teamId];
  const ini = (t.name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase().replace(/[^A-Z0-9ÁÉÍÓÚÑ]/g, '');
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg" aria-label="${escapeAttr(t.name)}">
    <rect width="24" height="24" rx="5" fill="${escapeAttr(t.color)}"/>
    <text x="12" y="16" text-anchor="middle" font-family="F1, sans-serif" font-size="${ini.length > 1 ? 10 : 13}" font-weight="700" fill="#ffffff">${escapeAttr(ini)}</text>
  </svg>`;
}

/**
 * Crossed racing flags icon used inside the official Yellow Flag Sector banner.
 */
export function getCrossedFlagsSvg(width = 24, height = 14, color = '#0a0d12'): string {
  return `<svg viewBox="0 0 32 18" width="${width}" height="${height}" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="Yellow Flags">
    <path d="M13.5 16.5 L19.8 3.2" stroke="${color}" stroke-width="1.7" stroke-linecap="round"/>
    <path d="M18.5 16.5 L12.2 3.2" stroke="${color}" stroke-width="1.7" stroke-linecap="round"/>
    <path d="M12.4 3.6 C9.6 2.5 6.4 4.8 3.2 3.9 L5.2 10.6 C8.4 11.4 11.2 9.4 14.2 10.4 Z" fill="${color}"/>
    <path d="M19.6 3.6 C22.4 2.5 25.6 4.8 28.8 3.9 L26.8 10.6 C23.6 11.4 20.8 9.4 17.8 10.4 Z" fill="${color}"/>
  </svg>`;
}

/**
 * Leaderboard side alert badge (!): yellow for under investigation / noted, red for penalty.
 */
export function getWarningExclamationSvg(
  variant: 'investigation' | 'penalty' = 'investigation',
  size = 18,
): string {
  const bg = variant === 'penalty' ? '#e10600' : '#eab308';
  const fg = variant === 'penalty' ? '#ffffff' : '#090b10';
  return `<svg viewBox="0 0 18 18" width="${size}" height="${size}" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="${variant === 'penalty' ? 'Penalty' : 'Under Investigation'}">
    <rect width="18" height="18" rx="1.5" fill="${bg}"/>
    <rect x="7.8" y="3.2" width="2.4" height="7.6" rx="0.6" fill="${fg}"/>
    <rect x="7.8" y="12.4" width="2.4" height="2.4" rx="0.6" fill="${fg}"/>
  </svg>`;
}

/** Comisarios de la liga (en lugar del escudo de la FIA): el logo de CM'S F1. */
export function renderFiaLogoHtml(width = 48, height = 34): string {
  return `<img src="/logo-cmsf1.webp" alt="Comisarios CM'S F1" width="${width + 8}" height="${height + 4}" style="object-fit:contain;display:block" />`;
}
