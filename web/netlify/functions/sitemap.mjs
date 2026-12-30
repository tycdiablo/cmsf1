// /sitemap.xml para los buscadores: páginas fijas + noticias, pilotos, equipos y carreras que ya son públicos.
// Queda guardado 6 horas en el CDN, así que casi no le pide nada a Supabase (4 consultas chicas por vez).
import { GUIDES } from '../../src/content/guides.js';

const SITE = 'https://cms-f1.netlify.app';
const API = 'https://ksbhhczhjxorextqynjc.supabase.co/rest/v1/';
const KEY = 'sb_publishable_RgHF1O1bF8y4jCyQ1-Yvng_pUOAS5P_'; // publicable: es la misma que usa la página
const PAGES = ['', 'calendario', 'clasificacion', 'equipos', 'pilotos', 'noticias', 'vivo', 'dashboard', 'historia', 'reglamento', 'comunidad', 'tienda', 'prode',
  'mercado', 'prensa', 'simulador', 'motores', 'sanciones', 'incidentes', 'comparar', 'resistencia', 'resistencia/24-horas-de-daytona', 'resistencia/24-horas-de-le-mans', 'resistencia/24-horas-de-nurburgring', 'expedientes', 'herramientas', 'transparencia', 'telemetria'];
const get = async (q) => {
  const r = await fetch(API + q, { headers: { apikey: KEY }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`${r.status} ${q}`);
  return r.json();
};
const esc = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export default async () => {
  const urls = [...PAGES.map((p) => [p]), ...GUIDES.map((g) => [`guias/${g.slug}`])];
  let ok = true;
  try {
    const [news, drivers, teams, races] = await Promise.all([
      get('news?select=slug,updated_at&status=eq.publicada&order=id.desc&limit=1000'),
      get('drivers?select=slug&order=id'),
      get('teams?select=slug&merged_into=is.null&order=id'),
      get('races?select=id,seasons!inner(hidden)&seasons.hidden=eq.false&order=id.desc&limit=1000'),
    ]);
    urls.push(...news.map((n) => [`noticias/${n.slug}`, n.updated_at]), ...drivers.map((d) => [`pilotos/${d.slug}`]),
      ...teams.map((t) => [`equipos/${t.slug}`]), ...races.map((r) => [`carreras/${r.id}`]));
  } catch (e) { console.error('sitemap', e); ok = false; } // si la base no contesta, van al menos las páginas fijas
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([p, d]) =>
    `<url><loc>${esc(`${SITE}/${p}`)}</loc>${d ? `<lastmod>${d.slice(0, 10)}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`;
  return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=0, must-revalidate',
    'netlify-cdn-cache-control': ok ? 'public, durable, max-age=21600' : 'no-store' } });
};

export const config = { path: '/sitemap.xml' };
