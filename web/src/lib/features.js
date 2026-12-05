// Interruptores de funciones (Panel → Funciones). Si la tabla todavía no existe, todo queda apagado.
import { supabase } from './supabase';
import { useQuery, must } from './useQuery';

export function useFlags() {
  return useQuery('flags', async () => {
    const rows = await supabase.from('feature_flags').select('*').order('label').then(must);
    return Object.fromEntries(rows.map((r) => [r.key, r]));
  });
}

/** ¿Está prendida esta función? (mientras carga, no). */
export function useFlag(key) {
  const q = useFlags();
  return !!q.data?.[key]?.enabled;
}
