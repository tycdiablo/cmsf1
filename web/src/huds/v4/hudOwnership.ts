/**
 * Imperceptible 1% Full-HUD Chromatic Studios Triquetra Watermark
 * for Standalone F1 Broadcast HUDs.
 *
 * Renders the interlocking Chromatic Studios triquetra emblem stretched across
 * the full bounding box of every HUD at 1% opacity (`opacity: 0.01`) on a
 * strictly transparent background (`pointer-events: none`), with zero visible
 * UI controls or toggles.
 *
 * ZERO external dependencies (no Three.js, XR Blocks, or DOM frameworks).
 */

export const OWNER_WATERMARK_VERSION = 'CHROMATIC-STUDIOS-1PCT';
export const OWNER_WATERMARK_OPACITY = 0.01;

let watermarkGradientUid = 0;
let ownershipRevealed = false;
const mountedWatermarkBadges = new Set<HTMLElement>();

function syncBadgeRevealState(badge: HTMLElement): void {
  badge.style.opacity = ownershipRevealed ? '1' : String(OWNER_WATERMARK_OPACITY);
  badge.style.zIndex = ownershipRevealed ? '9999' : '';
  badge.classList.toggle('is-revealed', ownershipRevealed);
}

/** Returns true when all Chromatic Studios watermarks are temporarily revealed at 100% opacity. */
export function isHudOwnershipRevealed(): boolean {
  return ownershipRevealed;
}

/** Temporarily forces all Chromatic Studios HUD watermarks to 100% opacity (`opacity: 1`) or back to 1%. */
export function setHudOwnershipRevealed(revealed: boolean): boolean {
  ownershipRevealed = Boolean(revealed);
  for (const badge of mountedWatermarkBadges) {
    syncBadgeRevealState(badge);
  }
  if (typeof document !== 'undefined' && document.body) {
    document.body.dataset.ownershipRevealed = ownershipRevealed ? 'on' : 'off';
  }
  return ownershipRevealed;
}

/** Toggles all Chromatic Studios HUD watermarks between 1% imperceptible and 100% opaque inspection mode. */
export function toggleHudOwnershipRevealed(): boolean {
  return setHudOwnershipRevealed(!ownershipRevealed);
}

/**
 * Deterministic 32-bit FNV-1a hex signature for a HUD component ID.
 */
export function computeOwnershipHexSignature(hudId: string): string {
  const input = `${OWNER_WATERMARK_VERSION}::${hudId.trim().toLowerCase()}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

/**
 * Builds the transparent-background Chromatic Studios interlocking triquetra SVG
 * stretched cleanly across the entire HUD element (`width: 100%; height: 100%`).
 */
export function buildChromaticWatermarkSvgHtml(uid: number): string {
  const gradLeft = `cs-wm-l-${uid}`;
  const gradTop = `cs-wm-t-${uid}`;
  const gradRight = `cs-wm-r-${uid}`;

  return `<svg class="f1-hud-own-svg" viewBox="0 0 120 82" width="100%" height="100%" preserveAspectRatio="none" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="${gradLeft}" x1="12" y1="68" x2="72" y2="28" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#2ea8ff" />
        <stop offset="55%" stop-color="#6e5cf6" />
        <stop offset="100%" stop-color="#c038c4" />
      </linearGradient>
      <linearGradient id="${gradTop}" x1="40" y1="12" x2="78" y2="72" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#28b0ff" />
        <stop offset="52%" stop-color="#7c5dfa" />
        <stop offset="100%" stop-color="#69d2c8" />
      </linearGradient>
      <linearGradient id="${gradRight}" x1="48" y1="26" x2="108" y2="68" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#9e43e8" />
        <stop offset="52%" stop-color="#dd8458" />
        <stop offset="100%" stop-color="#f7da59" />
      </linearGradient>
    </defs>
    <path d="M16 69 C17 44 33 25 56 22 L54 31 C38 35 28 48 26 61 L50 61 C61 56 69 44 72 30 L80 34 C76 53 65 66 49 69 Z" fill="url(#${gradLeft})" />
    <path d="M62 11 C44 14 35 28 37 47 C39 59 50 68 68 69 L72 61 C56 59 47 52 46 41 C45 29 51 20 64 19 Z" fill="url(#${gradTop})" />
    <path d="M51 24 C67 19 86 24 97 38 C104 47 107 58 106 69 L71 69 L75 61 L96 61 C96 52 92 43 85 37 C76 29 63 27 52 32 Z" fill="url(#${gradRight})" />
  </svg>`;
}

/**
 * Attaches the 1% opacity transparent Chromatic Studios triquetra watermark
 * spanning 100% of `hostEl`'s width and height.
 * Returns a cleanup callback to invoke inside the HUD's `dispose()`.
 */
export function attachHudOwnershipWatermark(hostEl: HTMLElement, hudId: string): () => void {
  if (typeof document === 'undefined') return () => {};

  const sig = computeOwnershipHexSignature(hudId);
  hostEl.dataset.f1HudSig = sig;

  const badge = document.createElement('div');
  badge.className = 'f1-hud-own-mark';
  badge.setAttribute('aria-hidden', 'true');
  badge.dataset.hudId = hudId.trim().toLowerCase();
  badge.dataset.hudSig = sig;
  badge.innerHTML = buildChromaticWatermarkSvgHtml(++watermarkGradientUid);

  mountedWatermarkBadges.add(badge);
  syncBadgeRevealState(badge);
  hostEl.appendChild(badge);
  return () => {
    mountedWatermarkBadges.delete(badge);
    badge.remove();
  };
}

/** Backward-compatible alias for HUD components calling `attachHudOwnershipPixels`. */
export const attachHudOwnershipPixels = attachHudOwnershipWatermark;
