// Imágenes de Supabase Storage servidas por el CDN de imágenes de Netlify (achicadas, en WebP/AVIF y guardadas en
// la caché de Netlify). Antes la página bajaba los originales de Supabase (logos de 300 KB–2 MB para verlos a 24 px,
// noticias de hasta 4 MB) y se pasaba de la cuota de transferencia del plan gratis. En desarrollo usa el original.
import LIVIANAS from './livianas.json';

const SB = import.meta.env.VITE_SUPABASE_URL?.replace(/\/+$/, '');
const PREFIX = SB ? `${SB}/storage/v1/object/public/` : null;

/** url de la imagen con un ancho máximo en px (sin ancho: mismo tamaño, sólo cambia el formato) */
export function img(url, w) {
  if (!url || typeof url !== 'string' || !PREFIX || !url.startsWith(PREFIX) || import.meta.env.DEV) return url;
  if (/\.(gif|svg)(\?|$)/i.test(url)) return url; // animados y vectores, tal cual
  const light = LIVIANAS[url.slice(PREFIX.length)]; // copia achicada en el repo (scripts/imagenes-livianas.py): ni toca Supabase
  const p = new URLSearchParams({ url: light ? `/liviana/${light}` : url });
  if (w) p.set('w', String(w));
  p.set('q', '80');
  return `/.netlify/images?${p}`;
}

/** Fotos de noticias hechas con IA (las guarda generate-news en media/news-auto/) */
export const isAiImage = (url) => typeof url === 'string' && url.includes('/media/news-auto/');
