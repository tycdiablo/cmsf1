import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useBase } from '../lib/data';
import { roleLabel } from '../lib/format';
import { PageHead, Loading } from '../components/ui';

function AuthForms() {
  const [mode, setMode] = useState('login');
  const [f, setF] = useState({ email: '', password: '', name: '', code: '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    if (mode === 'login') {
      const { error } = await supabase.auth.signInWithPassword({ email: f.email, password: f.password });
      if (error) setMsg({ err: true, t: error.message === 'Invalid login credentials' ? 'Email o contraseña incorrectos.' : error.message });
    } else if (mode === 'signup') {
      const { data, error } = await supabase.auth.signUp({
        email: f.email, password: f.password,
        options: { data: { display_name: f.name.trim(), invite_code: f.code.trim().toUpperCase() }, emailRedirectTo: `${location.origin}/cuenta` },
      });
      if (error) setMsg({ err: true, t: error.message });
      else if (!data.session) setMsg({ t: 'Listo. Te mandamos un mail para confirmar la cuenta: abrilo y volvé a ingresar.' });
    } else {
      const { error } = await supabase.auth.resetPasswordForEmail(f.email, { redirectTo: `${location.origin}/cuenta` });
      setMsg(error ? { err: true, t: error.message } : { t: 'Si el mail existe, te llega un enlace para cambiar la contraseña.' });
    }
    setBusy(false);
  };

  return (
    <div className="panel pad" style={{ maxWidth: 520 }}>
      <div className="seg" role="tablist" style={{ marginBottom: 18 }}>
        <button role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'on' : ''} onClick={() => setMode('login')}>Ingresar</button>
        <button role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'on' : ''} onClick={() => setMode('signup')}>Crear cuenta</button>
      </div>
      <form className="form" onSubmit={submit}>
        {mode === 'signup' && (
          <div className="field"><label htmlFor="name">Nombre visible</label><input id="name" required minLength={2} maxLength={40} value={f.name} onChange={set('name')} autoComplete="nickname" /></div>
        )}
        <div className="field"><label htmlFor="email">Email</label><input id="email" type="email" required value={f.email} onChange={set('email')} autoComplete="email" /></div>
        {mode !== 'reset' && (
          <div className="field"><label htmlFor="pw">Contraseña</label><input id="pw" type="password" required minLength={8} value={f.password} onChange={set('password')} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></div>
        )}
        {mode === 'signup' && (
          <div className="field">
            <label htmlFor="code">Código de invitación</label>
            <input id="code" value={f.code} onChange={set('code')} autoCapitalize="characters" style={{ textTransform: 'uppercase', letterSpacing: '0.08em' }} />
            <span className="hint">Te lo pasa un admin y define tu rol (piloto, jefe de equipo). Sin código, la cuenta queda como fan.</span>
          </div>
        )}
        {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
        <div className="btn-row">
          <button className="btn" disabled={busy}>{mode === 'login' ? 'Ingresar' : mode === 'signup' ? 'Crear cuenta' : 'Enviar enlace'}</button>
          {mode === 'login' && <button type="button" className="btn ghost small" onClick={() => setMode('reset')}>Olvidé la contraseña</button>}
        </div>
      </form>
    </div>
  );
}

function Profile() {
  const { me, session, refreshMe } = useAuth();
  const base = useBase();
  const [name, setName] = useState(me?.display_name ?? '');
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState(null);
  const team = base.data?.team[me?.team_id];

  const saveName = async (e) => {
    e.preventDefault();
    const { error } = await supabase.rpc('set_display_name', { p_name: name });
    setMsg(error ? { err: true, t: error.message } : { t: 'Nombre actualizado.' });
    refreshMe();
  };
  const savePw = async (e) => {
    e.preventDefault();
    const { error } = await supabase.auth.updateUser({ password: pw });
    setMsg(error ? { err: true, t: error.message } : { t: 'Contraseña cambiada.' });
    setPw('');
  };

  if (!me) return <Loading />;
  return (
    <div className="grid two">
      <div className="panel pad">
        <h2 className="display h2">{me.display_name}</h2>
        <p className="muted" style={{ fontWeight: 700 }}>{roleLabel[me.role]}{team ? ` · ${team.name}` : ''}</p>
        <p className="faint">{session.user.email}</p>
        {me.role === 'fan' && <p className="muted">Si sos piloto o jefe de equipo, pedile a un admin un código y escribinos: te asignamos el rol.</p>}
        <div className="btn-row">
          {me.role === 'admin' && <Link className="btn" to="/admin">Ir al panel</Link>}
          <button className="btn ghost" onClick={() => supabase.auth.signOut()}>Cerrar sesión</button>
        </div>
      </div>
      <div className="panel pad">
        <form className="form" onSubmit={saveName}>
          <div className="field"><label htmlFor="dn">Nombre visible</label><input id="dn" value={name} onChange={(e) => setName(e.target.value)} minLength={2} maxLength={40} /></div>
          <button className="btn small">Guardar nombre</button>
        </form>
        <hr className="rule" />
        <form className="form" onSubmit={savePw}>
          <div className="field"><label htmlFor="npw">Nueva contraseña</label><input id="npw" type="password" minLength={8} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></div>
          <button className="btn small" disabled={pw.length < 8}>Cambiar contraseña</button>
        </form>
        {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status" style={{ marginTop: 12 }}>{msg.t}</div>}
      </div>
    </div>
  );
}

export default function Account() {
  const { session, loading } = useAuth();
  return (
    <>
      <PageHead title={session ? 'Mi cuenta' : 'Ingresar'} />
      <div className="wrap section" style={{ paddingTop: 16 }}>
        {loading ? <Loading /> : session ? <Profile /> : <AuthForms />}
      </div>
    </>
  );
}
