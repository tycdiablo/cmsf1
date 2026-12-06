import { useCallback, useEffect, useRef, useState } from 'react';

// Cache simple en memoria para no repetir lecturas al navegar.
const cache = new Map();

export function invalidate(prefix) {
  for (const k of cache.keys()) if (!prefix || k.startsWith(prefix)) cache.delete(k);
}

/**
 * useQuery('clave', async () => data, [deps])
 * La función debe devolver datos o tirar error.
 */
export function useQuery(key, fn, deps = []) {
  const [state, setState] = useState(() =>
    key && cache.has(key) ? { data: cache.get(key), error: null, loading: false } : { data: null, error: null, loading: !!key });
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const run = useCallback(async () => {
    if (!key) return;
    setState((s) => ({ ...s, loading: !cache.has(key) }));
    try {
      const data = await fnRef.current();
      cache.set(key, data);
      setState({ data, error: null, loading: false });
    } catch (error) {
      setState({ data: null, error, loading: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ...deps]);

  useEffect(() => { run(); }, [run]);

  // refresh: vuelve a pedir sin vaciar la caché (no muestra "cargando")
  return { ...state, reload: () => { cache.delete(key); return run(); }, refresh: run };
}

/** Lanza el error de Supabase si lo hay y devuelve data. */
export function must({ data, error }) {
  if (error) throw error;
  return data;
}
