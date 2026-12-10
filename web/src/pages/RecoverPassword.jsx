import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { PageHead } from '../components/ui';

/** ¿Llegó desde el enlace del mail? (hash type=recovery o ?code= de PKCE). */
const fromMail = () => /type=recovery/.test(window.location.hash) || new URLSearchParams(window.location.search).has('code');
const REDIRECT = () => `${window.location.origin}/recuperar`;

/**
 * Recuperar la contraseña, en una sola página:
 *  1) sin sesión: se pide el mail y se manda el enlace;
 *  2) volviendo del mail (o con la sesión abierta): se elige la contraseña nueva.
 * Si el enlace tarda en abrir la sesión, se reintenta solo y se puede canjear el código a mano.
 */
export default function RecoverPassword() {
  const { session } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [sent, setSent] = useState(false);
  const [checking, setChecking] = useState(fromMail() && !session);
  const triedCode = useRef(false);

  // El enlace del mail puede tardar un instante en convertirse en sesión: se espera y se reintenta.
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') setChecking(false);
    });
    let alive = true;
    let tries = 0;
    const poll = async () => {
      if (!alive || session) { setChecking(false); return; }
      const code = new URLSearchParams(window.location.search).get('code');
      if (code && !triedCode.current) {
        triedCode.current = true;
        const { error } = await supabase.auth.exchangeCodeForSession(code);
        if (!error) { if (alive) setChecking(false); return; }
      }
      const { data: s } = await supabase.auth.getSession();
      if (!alive) return;
      if (s.session) { setChecking(false); return; }
      tries += 1;
      if (tries < 12) setTimeout(poll, 700);
      else { setChecking(false); if (fromMail()) setMsg({ err: true, t: 'El enlace ya venció o no es válido. Pedí uno nuevo abajo.' }); }
    };
    if (fromMail()) poll();
    // Error embebido en el hash por un enlace vencido (#error=...&error_description=...)
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    if (hash.get('error_description')) setMsg({ err: true, t: decodeURIComponent(hash.get('error_description').replace(/\+/g, ' ')) });
    return () => { alive = false; data.subscription.unsubscribe(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!session]);

  const send = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: REDIRECT() });
    setBusy(false);
    if (error) { setMsg({ err: true, t: error.message }); return; }
    setSent(true);
    setMsg({ ok: true, t: 'Si ese mail tiene una cuenta, te llega un enlace en unos minutos. Revisá también la carpeta de spam y que el remitente no quede bloqueado.' });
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
    window.history.replaceState(null, '', '/recuperar');
    setTimeout(() => nav('/cuenta'), 2500);
  };

  const canSet = !!session;
  return (
    <>
      <PageHead title="Recuperar contraseña" />
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <div className="panel pad" style={{ maxWidth: 520 }}>
          {done ? (
            <div className="msg ok" role="status">Listo: tu contraseña nueva ya está guardada. Te llevamos a tu cuenta…</div>
          ) : canSet ? (
            <form className="form" onSubmit={save}>
              <h2 className="h3" style={{ marginTop: 0 }}>Elegí tu contraseña nueva</h2>
              <p className="muted">Al menos 8 caracteres. Al guardar, ya podés entrar con la nueva.</p>
              <div className="field"><label htmlFor="rc1">Contraseña nueva</label><input id="rc1" type="password" required minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></div>
              <div className="field"><label htmlFor="rc2">Repetila</label><input id="rc2" type="password" required minLength={8} value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" /></div>
              {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
              <button className="btn" disabled={busy}>{busy ? 'Guardando…' : 'Guardar contraseña'}</button>
            </form>
          ) : checking ? (
            <p className="muted" role="status">Verificando el enlace de tu correo…</p>
          ) : (
            <form className="form" onSubmit={send}>
              <h2 className="h3" style={{ marginTop: 0 }}>¿Olvidaste tu contraseña?</h2>
              <p className="muted">Poné el mail con el que te registraste y te mandamos un enlace para elegir una nueva. Solo tenés que tocar el enlace y escribir la contraseña dos veces.</p>
              <div className="field"><label htmlFor="rce">Email</label><input id="rce" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="tu@mail.com" /></div>
              {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
              <div className="btn-row">
                <button className="btn" disabled={busy}>{busy ? 'Enviando…' : sent ? 'Enviar de nuevo' : 'Enviar enlace'}</button>
                <Link className="btn ghost small" to="/cuenta">Volver a ingresar</Link>
              </div>
              <p className="faint" style={{ fontSize: '0.88rem', marginBottom: 0 }}>¿No te llega el correo? Puede tardar unos minutos o caer en spam. Si sigue sin llegar, pedile a un admin que te restablezca la contraseña desde el panel: te pasa una temporal y entrás con esa.</p>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
