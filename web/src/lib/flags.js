// Bandera (emoji) de un país a partir de su nombre en español. Si no se reconoce, no se muestra nada.
const ISO = {
  'argentina': 'AR', 'australia': 'AU', 'austria': 'AT', 'azerbaiyán': 'AZ', 'bahréin': 'BH', 'baréin': 'BH', 'bélgica': 'BE',
  'brasil': 'BR', 'canadá': 'CA', 'china': 'CN', 'españa': 'ES', 'estados unidos': 'US', 'eeuu': 'US', 'ee. uu.': 'US', 'usa': 'US',
  'francia': 'FR', 'alemania': 'DE', 'hungría': 'HU', 'italia': 'IT', 'japón': 'JP', 'qatar': 'QA', 'catar': 'QA',
  'arabia saudita': 'SA', 'arabia saudí': 'SA', 'méxico': 'MX', 'mónaco': 'MC', 'países bajos': 'NL', 'holanda': 'NL',
  'portugal': 'PT', 'reino unido': 'GB', 'gran bretaña': 'GB', 'inglaterra': 'GB', 'singapur': 'SG', 'turquía': 'TR',
  'emiratos árabes unidos': 'AE', 'abu dabi': 'AE', 'abu dhabi': 'AE', 'uruguay': 'UY', 'chile': 'CL', 'rusia': 'RU',
  'sudáfrica': 'ZA', 'corea del sur': 'KR', 'malasia': 'MY', 'india': 'IN', 'suiza': 'CH', 'finlandia': 'FI', 'suecia': 'SE',
};
const norm = (s) => s.trim().toLowerCase();
export function flagOf(country) {
  if (!country) return '';
  const raw = norm(country);
  const code = ISO[raw] ?? (/^[a-z]{2}$/.test(raw) ? raw.toUpperCase() : null);
  if (!code) return '';
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}
