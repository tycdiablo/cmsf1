import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { supabase } from './supabase';

const AuthCtx = createContext({ session: null, me: null, loading: true });

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [me, setMe] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadMe = useCallback(async (s) => {
    if (!s) { setMe(null); return; }
    const { data } = await supabase.rpc('me');
    const m = data?.[0] ?? null;
    // Permisos que le prestó el jefe a este piloto (si los tiene)
    if (m?.role === 'piloto') m.deleg = await supabase.rpc('my_delegation').then((r) => r.data ?? null, () => null);
    setMe(m);
  }, []);

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      await loadMe(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s);
      setTimeout(() => loadMe(s), 0);
    });
    return () => sub.subscription.unsubscribe();
  }, [loadMe]);

  return (
    <AuthCtx.Provider value={{ session, me, loading, isAdmin: me?.role === 'admin', refreshMe: () => loadMe(session) }}>
      {children}
    </AuthCtx.Provider>
  );
}

export const useAuth = () => useContext(AuthCtx);
