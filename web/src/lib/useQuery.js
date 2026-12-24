import { useCallback, useEffect, useRef, useState } from 'react';

// Cache simple en memoria para no repetir lecturas al navegar.
const cache = new Map();
const flying = new Map(); // pedidos en curso: si dos componentes montan la misma clave, se pide una sola vez

export function invalidate(prefix) {
  for (const k of cache.keys()) if (!prefix || k.startsWith(prefix)) cache.delete(k);
}

/**
 * useQuery('clave', async () => data, [deps])
 * La función debe devolver datos o tirar error.
 */
export function useQuery(key, fn, deps = []) {
  const fresh = () => (key && cache.has(key) ? { key, data: cache.get(key), error: null, loading: false } : { key, data: null, error: null, loading: !!key });
  const [raw, setState] = useState(fresh);
  // Al cambiar de clave (otro equipo, otra sesión) no se muestran los datos de la anterior mientras llegan los nuevos
  const state = raw.key === key ? raw : fresh();
  const seq = useRef(0); // sólo vale la respuesta del último pedido de este componente
  const fnRef = useRef(fn);
  fnRef.current = fn;

  const tries = useRef(0), timer = useRef(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; clearTimeout(timer.current); }; }, []);

  const run = useCallback(async (mount = false) => {
    clearTimeout(timer.current);
    const mine = ++seq.current;
    if (!key) return;
    const old = () => mine !== seq.current || !alive.current;
    setState((s) => (s.key === key ? { ...s, loading: !cache.has(key) } : fresh()));
    try {
      let p = mount === true ? flying.get(key) : null;
      if (!p) {
        p = Promise.resolve(fnRef.current());
        flying.set(key, p);
        const done = () => { if (flying.get(key) === p) flying.delete(key); };
        p.then(done, done);
      }
      const data = await p;
      cache.set(key, data);
      if (old()) return;
      tries.current = 0;
      setState({ key, data, error: null, loading: false });
    } catch (error) {
      if (old()) return;
      // Si ya había datos en pantalla se quedan (antes una sola consulta fallida tiraba abajo toda la página en vivo)
      setState((s) => (cache.has(key) ? { key, data: cache.get(key), error: null, loading: false }
        : s.key === key && s.data != null ? { ...s, loading: false } : { key, data: null, error, loading: false }));
      // Falla de la base o de la conexión (no un permiso): reintenta sola, cada vez más espaciado
      if (alive.current && tries.current < 5 && isTransient(error)) {
        tries.current += 1;
        timer.current = setTimeout(() => run(), Math.min(30000, 2000 * 2 ** tries.current) * (0.7 + Math.random() * 0.6));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ...deps]);

  useEffect(() => { tries.current = 0; run(true); }, [run]);

  // refresh: vuelve a pedir sin vaciar la caché (no muestra "cargando")
  return { data: state.data, error: state.error, loading: state.loading, reload: () => { cache.delete(key); return run(); }, refresh: () => run() };
}

/** Base saturada, tiempo agotado o sin conexión: vale la pena reintentar. */
const isTransient = (e) => (e instanceof TypeError && !/fetch|network|load failed/i.test(e.message) ? false : !e?.code) || ['57014', '53300', '08006', 'PGRST000', 'PGRST001', 'PGRST002', 'PGRST003'].includes(e.code);

/** Lanza el error de Supabase si lo hay y devuelve data. */
export function must({ data, error }) {
  if (error) throw error;
  return data;
}
