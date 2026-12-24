import { supabase } from './supabase';

export const EXPEDIENTE_STATUS = { borrador: 'Borrador', publicado: 'Publicado', archivado: 'Archivado' };

/** URL privada de corta duración. La policy de Storage verifica que el expediente esté publicado o sea admin. */
export async function openExpediente(expediente) {
  // La pestaña se abre con el toque y después se le pone la dirección: si se espera primero, el iPhone la bloquea
  const tab = window.open('', '_blank');
  if (tab) tab.opener = null;
  const { data, error } = await supabase.storage.from('expedientes').createSignedUrl(expediente.file_path, 120).catch((e) => ({ error: e }));
  if (error) { tab?.close(); throw error; }
  if (tab) tab.location.replace(data.signedUrl); else window.location.assign(data.signedUrl);
}

export function fileSize(bytes) {
  const n = Number(bytes ?? 0);
  if (!n) return '';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toLocaleString('es-AR', { maximumFractionDigits: 1 })} MB`;
}
