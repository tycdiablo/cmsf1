// Copia permanente de las imágenes públicas de Supabase Storage (/foto/<bucket>/<ruta>). Supabase entrega cada original UNA vez:
// queda en Netlify Blobs, que no se vacía al publicar (la caché del CDN de imágenes sí). La usa img() en src/lib/img.js.
import { getStore } from '@netlify/blobs';

const BASE = 'https://ksbhhczhjxorextqynjc.supabase.co/storage/v1/object/public/';
const BUCKETS = /^(media|social-media|merch)\/[\w./-]+\.(png|jpe?g|webp|avif)$/i;
const MAX = 20e6;
const headers = (type) => ({ 'content-type': type || 'application/octet-stream', 'cache-control': 'public, max-age=31536000, immutable', 'netlify-cdn-cache-control': 'public, durable, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' });
const no = (status, text) => new Response(text, { status, headers: { 'cache-control': 'no-store' } });

export default async (req) => {
  const key = decodeURIComponent(new URL(req.url).pathname.replace(/^\/foto\//, ''));
  if (!BUCKETS.test(key) || key.includes('..')) return no(404, 'No existe');
  const store = getStore('fotos');
  // Al borrar una imagen en la página se avisa acá. Sólo se borra la copia si el original ya no está, así que no importa quién lo pida
  if (req.method === 'DELETE') {
    const r = await fetch(`${BASE}${key}?t=${Date.now()}`, { method: 'HEAD' });
    if (r.status !== 400 && r.status !== 404) return no(409, 'El original sigue publicado');
    await store.delete(key); return no(200, 'Listo');
  }
  // Si la copia falla se sigue con el original: la imagen se tiene que ver igual
  const hit = await store.getWithMetadata(key, { type: 'stream' }).catch((e) => { console.error('blobs', e); return null; });
  if (hit) return new Response(hit.data, { headers: { ...headers(hit.metadata?.type), 'x-foto': 'copia' } });
  const r = await fetch(BASE + key, { signal: AbortSignal.timeout(20000) }).catch(() => null);
  const type = r?.headers.get('content-type') ?? '';
  if (!r?.ok || !type.startsWith('image/')) return no(r && [400, 404].includes(r.status) ? 404 : 502, 'No se pudo traer la imagen');
  const body = await r.arrayBuffer();
  if (body.byteLength > MAX) return no(413, 'Muy pesada');
  await store.set(key, body, { metadata: { type } }).catch((e) => console.error('blobs', e));
  return new Response(new Blob([body]).stream(), { headers: { ...headers(type), 'x-foto': 'original' } });
};

export const config = { path: '/foto/*', method: ['GET', 'DELETE'] };
