import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { PageHead } from '../components/ui';

/** ¿Llegó desde el enlace del mail? (Supabase manda type=recovery en el hash o un ?code= que canjea solo.) */
const fromMail = () => /type=recovery/.test(window.location.hash) || new URLSearchParams(window.location.search).has('code');

/**
 * Restablecer la contraseña:
 *  1) sin sesión: se pide el mail y se manda un enlace;
 *  2) con el enlace del mail (o con la sesión abierta): se elige la contraseña nueva.
 */
export default function ResetPassword() {
  const { session } = useAuth();
  const nav = useNavigate();
  const [recovery, setRecovery] = useState(fromMail());
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => { if (event === 'PASSWORD_RECOVERY') setRecovery(true); });
    return () => data.subscription.unsubscribe();
  }, []);

  const send = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/restablecer` });
    setBusy(false);
    setMsg(error ? { err: true, t: error.message } : { t: 'Si ese mail tiene una cuenta, te llega un enlace en unos minutos. Revisá también la carpeta de spam.' });
  };

  const save = async (e) => {
    e.preventDefault();
    if (pw.length < 8) { setMsg({ err: true, t: 'La contraseña tiene que tener al menos 8 caracteres.' }); return; }
    if (pw !== pw2) { setMsg({ err: true, t: 'Las dos contraseñas no coinciden.' }); return; }
    setBusy(true); setMsg(null);
    const { error } = await supabase.auth.updateUser({ password: pw });
    setBusy(false);
    if (error) { setMsg({ err: true, t: /same|different/i.test(error.message) ? 'Tiene que ser distinta de la anterior.' : error.message }); return; }
    setDone(true);
    window.history.replaceState(null, '', '/restablecer');
    setTimeout(() => nav('/cuenta'), 2500);
  };

  const canSet = !!session; // con el enlace del mail Supabase ya abre la sesión; con la sesión abierta también se puede cambiar
  return (
    <>
      <PageHead title="Restablecer contraseña" />
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <div className="panel pad" style={{ maxWidth: 520 }}>
          {done ? (
            <div className="msg ok" role="status">Listo: tu contraseña nueva ya está guardada. Te llevamos a tu cuenta…</div>
          ) : canSet ? (
            <form className="form" onSubmit={save}>
              <p className="muted" style={{ marginTop: 0 }}>Elegí tu contraseña nueva (al menos 8 caracteres).</p>
              <div className="field"><label htmlFor="rp1">Contraseña nueva</label><input id="rp1" type="password" required minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></div>
              <div className="field"><label htmlFor="rp2">Repetila</label><input id="rp2" type="password" required minLength={8} value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" /></div>
              {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
              <button className="btn" disabled={busy}>{busy ? 'Guardando…' : 'Guardar contraseña'}</button>
            </form>
          ) : recovery ? (
            <p className="muted" style={{ margin: 0 }}>Verificando el enlace…</p>
          ) : (
            <form className="form" onSubmit={send}>
              <p className="muted" style={{ marginTop: 0 }}>Poné el mail con el que te registraste y te mandamos un enlace para elegir una contraseña nueva.</p>
              <div className="field"><label htmlFor="rpe">Email</label><input id="rpe" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></div>
              {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
              <div className="btn-row">
                <button className="btn" disabled={busy}>{busy ? 'Enviando…' : 'Enviar enlace'}</button>
                <Link className="btn ghost small" to="/cuenta">Volver a ingresar</Link>
              </div>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
