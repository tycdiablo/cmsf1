import AnimPrefs from '../components/AnimPrefs';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useBase } from '../lib/data';
import { roleLabel } from '../lib/format';
import { PageHead, Loading } from '../components/ui';
import { MOOD } from './Market';
import { FlairEditor } from '../components/DriverFlair';

/** El piloto carga cómo está en su equipo; se ve en el mercado de pilotos. */
function MyMood({ driverId }) {
  const [mood, setMood] = useState(null);
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    supabase.from('driver_mood').select('*').eq('driver_id', driverId).maybeSingle().then(({ data }) => { if (data) { setMood(data.mood); setNote(data.note ?? ''); } });
  }, [driverId]);
  const save = async (e) => {
    e.preventDefault();
    const { error } = await supabase.rpc('set_my_mood', { p_mood: mood, p_note: note });
    setMsg(error ? { err: true, t: error.message } : { t: 'Listo: se ve en el mercado de pilotos.' });
  };
  return (
    <form className="panel pad form" onSubmit={save}>
      <h3 className="h4" style={{ marginTop: 0 }}>Mi felicidad en el equipo</h3>
      <p className="muted" style={{ marginTop: 0 }}>Es opcional y público: aparece en <Link to="/mercado">el mercado de pilotos</Link>.</p>
      <div className="mood-pick" role="radiogroup" aria-label="Cómo estás">
        {Object.entries(MOOD).map(([k, [e, l]]) => (
          <button key={k} type="button" role="radio" aria-checked={mood === Number(k)} className={mood === Number(k) ? 'on' : ''} onClick={() => setMood(Number(k))} title={l}>
            <span aria-hidden="true">{e}</span><small>{l}</small>
          </button>
        ))}
      </div>
      <div className="field"><label htmlFor="mood-n">Un comentario (opcional)</label><input id="mood-n" maxLength={280} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <button className="btn small" disabled={!mood}>Guardar</button>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status" style={{ marginTop: 12 }}>{msg.t}</div>}
    </form>
  );
}

/** Revisa un código de invitación y, si es de jefe sin equipo, deja elegir el equipo. */
function useInvite(code) {
  const [info, setInfo] = useState(null);
  const check = async () => {
    const c = code.trim();
    if (c.length < 8) { setInfo(null); return null; }
    const { data } = await supabase.rpc('invite_info', { p_code: c });
    const i = data?.[0] ?? null;
    setInfo(i);
    return i;
  };
  return { info, check, reset: () => setInfo(null) };
}

function InviteHint({ info, team, setTeam, id }) {
  if (!info) return null;
  if (!info.valid) return <div className="msg err" role="status">Ese código no existe, ya se usó o venció.</div>;
  if (info.needs_team) {
    return (
      <div className="field">
        <label htmlFor={id}>¿De qué equipo sos jefe?</label>
        <select id={id} required value={team} onChange={(e) => setTeam(e.target.value)}>
          <option value="">Elegí tu equipo</option>
          {(info.free_teams ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <span className="hint">Sólo aparecen los equipos que todavía no tienen jefe.</span>
      </div>
    );
  }
  return <div className="msg ok" role="status">Código válido: {info.role === 'jefe' ? `jefe de ${info.team_name}` : info.role === 'piloto' ? `piloto${info.team_name ? ` de ${info.team_name}` : ''}` : info.role}.</div>;
}

/** Para cuentas ya creadas: canjear el código de jefe de equipo (o de piloto). */
function SoyJefe() {
  const { refreshMe } = useAuth();
  const [code, setCode] = useState('');
  const [team, setTeam] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const inv = useInvite(code);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const i = inv.info ?? await inv.check();
    if (i?.valid && (!i.needs_team || team)) {
      const { data, error } = await supabase.rpc('redeem_invite', { p_code: code.trim(), p_team: i.needs_team ? Number(team) : null });
      if (error) setMsg({ err: true, t: error.message });
      else { setMsg({ t: data ? `Listo: ya sos jefe de ${data}. Entrá a Mi equipo.` : 'Listo: código canjeado.' }); setCode(''); inv.reset(); refreshMe(); }
    }
    setBusy(false);
  };
  return (
    <form className="panel pad form" onSubmit={submit} aria-labelledby="sj-h">
      <h2 id="sj-h" className="h3" style={{ marginTop: 0 }}>Soy jefe de equipo</h2>
      <p className="muted" style={{ margin: 0 }}>Poné el código que te pasó un admin. Es de un solo uso: una vez canjeado no sirve para nadie más.</p>
      <div className="field">
        <label htmlFor="sj-code">Código de invitación</label>
        <input id="sj-code" required minLength={8} value={code} onChange={(e) => { setCode(e.target.value); inv.reset(); setTeam(''); }} onBlur={inv.check}
          autoCapitalize="characters" style={{ textTransform: 'uppercase', letterSpacing: '0.08em' }} />
      </div>
      <InviteHint info={inv.info} team={team} setTeam={setTeam} id="sj-team" />
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      <div><button className="btn" disabled={busy}>{busy ? 'Verificando…' : 'Canjear código'}</button></div>
    </form>
  );
}

function AuthForms() {
  const [mode, setMode] = useState('login');
  const [f, setF] = useState({ email: '', password: '', name: '', code: '', team: '' });
  const inv = useInvite(f.code);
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
      const i = f.code.trim() ? (inv.info ?? await inv.check()) : null;
      if (i && !i.valid) { setMsg({ err: true, t: 'Ese código no existe, ya se usó o venció. Corregilo o dejalo vacío para crear una cuenta de fan.' }); setBusy(false); return; }
      if (i?.needs_team && !f.team) { setMsg({ err: true, t: 'Elegí de qué equipo sos jefe.' }); setBusy(false); return; }
      const { data, error } = await supabase.auth.signUp({
        email: f.email, password: f.password,
        options: { data: { display_name: f.name.trim(), invite_code: f.code.trim().toUpperCase(), team_id: i?.needs_team ? String(f.team) : '' }, emailRedirectTo: `${location.origin}/cuenta` },
      });
      if (error) setMsg({ err: true, t: error.message });
      else if (!data.session) setMsg({ t: 'Listo. Te mandamos un mail para confirmar la cuenta: abrilo y volvé a ingresar.' });
    } else {
      const { error } = await supabase.auth.resetPasswordForEmail(f.email, { redirectTo: `${location.origin}/recuperar` });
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
            <input id="code" value={f.code} onChange={(e) => { setF({ ...f, code: e.target.value, team: '' }); inv.reset(); }} onBlur={inv.check} autoCapitalize="characters" style={{ textTransform: 'uppercase', letterSpacing: '0.08em' }} />
            <span className="hint">Si sos jefe de equipo o piloto, poné el código que te pasó un admin (es de un solo uso). Sin código, la cuenta queda como fan.</span>
          </div>
        )}
        {mode === 'signup' && <InviteHint info={inv.info} team={f.team} setTeam={(v) => setF({ ...f, team: v })} id="su-team" />}
        {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
        <div className="btn-row">
          <button className="btn" disabled={busy}>{mode === 'login' ? 'Ingresar' : mode === 'signup' ? 'Crear cuenta' : 'Enviar enlace'}</button>
          {mode === 'login' && <Link className="btn ghost small" to="/recuperar">Olvidé la contraseña</Link>}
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
        {me.role === 'fan' && <p className="muted">¿Sos jefe de equipo o piloto? Canjeá el código que te pasó un admin acá abajo.</p>}
        {me.team_id && ['jefe', 'admin'].includes(me.role) && <p><Link to="/mi-equipo">Ir a Mi equipo</Link> para manejar el I+D, el presupuesto y la estrategia.</p>}
        {me.role === 'piloto' && me.driver_id && <p><Link to="/mi-piloto">Ir a Mi piloto</Link> para sugerirle planes y estrategias a tu jefe.</p>}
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
      {me.role === 'piloto' && me.driver_id && <MyMood driverId={me.driver_id} />}
      {me.role === 'piloto' && me.driver_id && base.data?.driver[me.driver_id] && <FlairEditor driver={base.data.driver[me.driver_id]} drivers={base.data.drivers} />}
      {me.role !== 'jefe' && <SoyJefe />}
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
        <section className="panel pad" style={{ marginTop: 24, maxWidth: 640 }} aria-labelledby="anim-h">
          <h2 id="anim-h" className="h3" style={{ marginTop: 0 }}>Animaciones</h2>
          <p className="faint" style={{ marginTop: 0, fontSize: '0.85rem' }}>Prendé o apagá las animaciones de la página, cada parte por separado. Se guarda en este navegador.</p>
          <AnimPrefs />
        </section>
      </div>
    </>
  );
}
