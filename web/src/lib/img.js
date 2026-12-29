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
  // El resto sale de la copia permanente en Netlify (netlify/functions/foto.mjs): Supabase entrega cada original una sola vez
  const own = /^(media|social-media|merch)\/[\w./-]+\.(png|jpe?g|webp|avif)$/i.test(url.slice(PREFIX.length));
  const p = new URLSearchParams({ url: light ? `/liviana/${light}` : own ? `/foto/${url.slice(PREFIX.length)}` : url });
  if (w) p.set('w', String(w));
  p.set('q', '80');
  return `/.netlify/images?${p}`;
}

/** Al borrar archivos de un bucket, borra también su copia en Netlify (sólo la borra si el original ya no está) */
export const forgetImgs = (bucket, paths) => { if (!import.meta.env.DEV) for (const p of paths) fetch(`/foto/${bucket}/${p}`, { method: 'DELETE' }).catch(() => {}); };

/** Fotos de noticias hechas con IA (las guarda generate-news en media/news-auto/) */
export const isAiImage = (url) => typeof url === 'string' && url.includes('/media/news-auto/');
