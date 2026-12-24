import { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import { supabase } from './supabase';

const AuthCtx = createContext({ session: null, me: null, loading: true });

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [me, setMe] = useState(null);
  const [loading, setLoading] = useState(true);

  // Supabase avisa «sesión iniciada» cada vez que se vuelve a la pestaña: no hace falta volver a pedir quién soy si es la misma persona
  const got = useRef({ uid: null, at: 0, p: null });
  const loadMe = useCallback((s, force = false) => {
    const g = got.current, uid = s?.user?.id ?? null;
    if (!force && uid && g.uid === uid && g.p && Date.now() - g.at < 300000) return g.p;
    const p = fetchMe(s).then((ok) => { if (!ok && got.current.p === p) got.current = { uid: null, at: 0, p: null }; });
    got.current = { uid, at: Date.now(), p };
    return p;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const fetchMe = async (s) => {
    if (!s) { setMe(null); return true; }
    let { data, error } = await supabase.rpc('me');
    for (let i = 0; error && i < 3; i++) { await new Promise((r) => setTimeout(r, 1500 * 2 ** i)); ({ data, error } = await supabase.rpc('me')); }
    if (error) return false; // la base no contestó: no se lo saca de su cuenta
    if (got.current.uid !== s.user.id) return true; // mientras tanto cambió de cuenta
    const m = data?.[0] ?? null;
    // Permisos que le prestó el jefe a este piloto (si los tiene)
    if (m?.role === 'piloto') m.deleg = await supabase.rpc('my_delegation').then((r) => r.data ?? null, () => null);
    setMe(m);
    return true;
  };

  useEffect(() => {
    let alive = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!alive) return;
      setSession(data.session);
      await loadMe(data.session);
    }).catch(() => {}).finally(() => { if (alive) setLoading(false); }); // si falla, la página igual abre (sin sesión)
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      setTimeout(() => loadMe(s), 0);
    });
    return () => { alive = false; sub.subscription.unsubscribe(); };
  }, [loadMe]);

  return (
    <AuthCtx.Provider value={{ session, me, loading, isAdmin: me?.role === 'admin', refreshMe: () => loadMe(session, true) }}>
      {children}
    </AuthCtx.Provider>
  );
}

export const useAuth = () => useContext(AuthCtx);
