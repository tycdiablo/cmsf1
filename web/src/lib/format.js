export const TZ = 'America/Argentina/Buenos_Aires';

export function fmtDate(iso, opts = {}) {
  if (!iso) return 'A confirmar';
  return new Intl.DateTimeFormat('es-AR', { timeZone: TZ, day: 'numeric', month: 'short', ...opts }).format(new Date(iso));
}
export function fmtDateTime(iso) {
  if (!iso) return 'A confirmar';
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(iso)) + ' (ARG)';
}
export function fmtStamp(iso) {
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(iso));
}
export function fmtPts(n) {
  const v = Number(n ?? 0);
  return Number.isInteger(v) ? String(v) : v.toFixed(1).replace('.', ',');
}
/** Enlace cargado por un usuario: sólo http(s) (nada de «javascript:»). Devuelve null si no sirve. */
export const safeUrl = (u) => (/^https?:\/\//i.test(String(u ?? '').trim()) ? String(u).trim() : null);
export function slugify(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}
/** ¿El color es claro? Para elegir tinta y bordes. */
export function isLight(hex) {
  if (!hex) return false;
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62;
}
export const teamVars = (t) => (t ? { '--team': t.color_primary, '--team2': t.color_secondary } : {});
export const statusLabel = { programada: 'Programada', en_vivo: 'En vivo', terminada: 'Terminada', cancelada: 'Cancelada' };
export const roleLabel = { fan: 'Fan', piloto: 'Piloto', jefe: 'Jefe de equipo', admin: 'Admin' };
export function paragraphs(text) {
  return (text ?? '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
}

export const money = (n) => `$ ${(Number(n) / 1e6).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} M`;
