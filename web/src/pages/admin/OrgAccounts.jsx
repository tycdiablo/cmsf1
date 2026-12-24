import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { fmtDateTime } from '../../lib/format';
import { Empty, ErrorBox, Loading, Stripe } from '../../components/ui';

const ROLE_LABEL = { admin: 'Admin', jefe: 'Jefe de equipo', piloto: 'Piloto', fan: 'Miembro' };

/** Cuentas de la organización: las crea un admin (vía Edge Function) y entrega la contraseña temporal. */
export default function OrgAccounts() {
  const base = useBase();
  const [form, setForm] = useState({ name: '', email: '', role: 'fan', team_id: '', driver_id: '' });
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(null);
  const [msg, setMsg] = useState(null);
  const [copied, setCopied] = useState(false);
  const q = useQuery('org-accounts', async () =>
    supabase.from('profiles').select('*').order('created_at', { ascending: false }).limit(40).then(must));
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const create = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null); setCreated(null); setCopied(false);
    const { data, error } = await supabase.functions.invoke('admin-users', {
      body: {
        email: form.email.trim(), display_name: form.name.trim(), role: form.role,
        team_id: form.role === 'jefe' && form.team_id ? Number(form.team_id) : null,
        driver_id: form.role === 'piloto' && form.driver_id ? Number(form.driver_id) : null,
      },
    });
    setBusy(false);
    if (error) {
      let detail = error.message;
      try { detail = (await error.context?.json())?.error ?? detail; } catch { /* sin detalle */ }
      setMsg({ err: true, t: `No se pudo crear la cuenta: ${detail}` });
      return;
    }
    setCreated(data);
    setForm({ name: '', email: '', role: 'fan', team_id: '', driver_id: '' });
    q.reload();
  };

  const copy = async () => {
    try { await navigator.clipboard.writeText(created.reset ? created.password : `${created.email} / ${created.password}`); setCopied(true); } catch { /* sin portapapeles */ }
  };

  const resetPw = async (p) => {
    if (!confirm(`¿Cambiarle la contraseña a ${p.display_name}? La actual deja de funcionar en el momento.`)) return;
    setBusy(true); setMsg(null); setCreated(null); setCopied(false);
    const { data, error } = await supabase.functions.invoke('admin-users', { body: { action: 'set_password', user_id: p.id } });
    setBusy(false);
    if (error) {
      let detail = error.message;
      try { detail = (await error.context?.json())?.error ?? detail; } catch { /* sin detalle */ }
      setMsg({ err: true, t: `No se pudo restablecer la contraseña de ${p.display_name}: ${detail}` });
      return;
    }
    setCreated({ ...data, email: p.display_name, reset: true }); // el mail es privado: se muestra el nombre y se copia sólo la contraseña
  };

  return (
    <section>
      <div className="section-head"><div><h2 className="h2" style={{ marginTop: 0 }}>Cuentas de la organización</h2>
        <p className="muted">Creá cuentas para admins, jefes o miembros de la organización. La contraseña temporal se muestra una sola vez: copiala y entregásela a la persona por un canal privado.</p></div></div>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      <ErrorBox error={q.error || base.error} />
      <form className="panel pad form" onSubmit={create} style={{ marginBottom: 16 }}>
        <div className="form-row">
          <div className="field"><label htmlFor="oa-name">Nombre visible</label><input id="oa-name" required maxLength={80} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Ej.: Prensa CM'S F1" /></div>
          <div className="field"><label htmlFor="oa-email">Email</label><input id="oa-email" required type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="cuenta@mail.com" /></div>
          <div className="field"><label htmlFor="oa-role">Rol</label>
            <select id="oa-role" value={form.role} onChange={(e) => set('role', e.target.value)}>
              <option value="fan">Miembro</option>
              <option value="jefe">Jefe de equipo</option>
              <option value="piloto">Piloto</option>
              <option value="admin">Admin</option>
            </select>
          </div>
          {form.role === 'piloto' && base.data && (
            <div className="field"><label htmlFor="oa-driver">Piloto</label>
              <select id="oa-driver" required value={form.driver_id} onChange={(e) => set('driver_id', e.target.value)}>
                <option value="">Elegí un piloto…</option>
                {base.data.drivers.filter((d) => d.team_id).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
          )}
          {form.role === 'jefe' && base.data && (
            <div className="field"><label htmlFor="oa-team">Equipo</label>
              <select id="oa-team" required value={form.team_id} onChange={(e) => set('team_id', e.target.value)}>
                <option value="">Elegí un equipo…</option>
                {base.data.teams.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
          )}
        </div>
        <div><button className="btn" disabled={busy}>{busy ? 'Creando…' : 'Crear cuenta'}</button></div>
      </form>
      {created && (
        <div className="msg ok" role="status" style={{ marginBottom: 16 }}>
          Entregá estos datos por privado (cuenta creada o contraseña restablecida) y que la persona cambie la contraseña al entrar:
          <div style={{ marginTop: 6 }}><span className="code">{created.email}</span> · <span className="code">{created.password}</span>{' '}
            <button type="button" className="btn small ghost" onClick={copy}>{copied ? '¡Copiado!' : 'Copiar'}</button></div>
        </div>
      )}
      <h3 className="h3">Cuentas existentes</h3>
      {!q.data || !base.data ? <Loading rows={4} /> : !q.data.length ? (
        <Empty title="Todavía no hay cuentas">Las cuentas creadas van a aparecer acá.</Empty>
      ) : (
        <div className="list-admin">
          {q.data.map((p) => (
            <div key={p.id}>
              <span><strong>{p.display_name}</strong> <span className="tag">{ROLE_LABEL[p.role] ?? p.role}</span>
                {p.team_id && base.data.team[p.team_id] && <span className="faint"> · <Stripe team={base.data.team[p.team_id]} />{base.data.team[p.team_id].name}</span>}
                <span className="faint" style={{ display: 'block', fontSize: '0.85rem' }}>Creada {fmtDateTime(p.created_at)}</span></span>
              <button type="button" className="btn small ghost" disabled={busy} onClick={() => resetPw(p)}>Restablecer contraseña</button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
