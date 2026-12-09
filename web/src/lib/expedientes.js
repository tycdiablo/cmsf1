import { supabase } from './supabase';

export const EXPEDIENTE_STATUS = { borrador: 'Borrador', publicado: 'Publicado', archivado: 'Archivado' };

/** URL privada de corta duración. La policy de Storage verifica que el expediente esté publicado o sea admin. */
export async function openExpediente(expediente) {
  const { data, error } = await supabase.storage.from('expedientes').createSignedUrl(expediente.file_path, 120);
  if (error) throw error;
  window.open(data.signedUrl, '_blank', 'noopener,noreferrer');
}

export function fileSize(bytes) {
  const n = Number(bytes ?? 0);
  if (!n) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toLocaleString('es-AR', { maximumFractionDigits: 1 })} MB`;
}
