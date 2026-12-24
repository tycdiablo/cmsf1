import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { fmtStamp, roleLabel } from '../../lib/format';
import { ErrorBox, Loading } from '../../components/ui';
import { useSaver, Field } from './shared';

export default function InvitesAdmin() {
  const base = useBase();
  const list = useQuery('invites', async () => supabase.from('invites').select('*').order('created_at', { ascending: false }).then(must));
  const s = useSaver();
  const [f, setF] = useState({ role: 'jefe', name: '', team: '', driver: '', note: '' });
  const [last, setLast] = useState(null);
  if (!base.data || !list.data) return (base.error || list.error) ? <ErrorBox error={base.error || list.error} /> : <Loading />;
  const b = base.data;

  const create = async (e) => {
    e.preventDefault();
    const code = await s.run(() => supabase.rpc('create_invite', {
      p_role: f.role, p_display_name: f.name, p_team_id: f.team ? Number(f.team) : null,
      p_driver_id: f.role === 'piloto' && f.driver ? Number(f.driver) : null, p_note: f.note || null,
    }), 'Invitación creada.');
    if (code) { setLast({ code, name: f.name }); setF({ ...f, name: '', driver: '', note: '' }); list.reload(); }
  };
  const del = async (code) => { if (confirm('¿Anular esta invitación?') && await s.run(() => supabase.from('invites').delete().eq('code', code), 'Anulada.')) list.reload(); };
  const msgFor = (inv) => `Hola ${inv.name}! Tu código de CM'S F1 es *${inv.code}*. Entrá a ${location.origin}/cuenta: si no tenés cuenta, tocá *Crear cuenta* y ponelo ahí; si ya tenés, ingresá y ponelo en *Soy jefe de equipo*. Es de un solo uso: no lo compartas.`;
  const copy = (t) => navigator.clipboard?.writeText(t).then(() => s.setMsg({ t: 'Copiado.' }));

  return (
    <div className="grid side">
      <div className="grid">
        {s.msg}
        {last && (
          <div className="panel pad">
            <p style={{ margin: 0 }}>Código para <strong>{last.name}</strong>:</p>
            <p className="code" style={{ fontSize: '1.6rem', display: 'inline-block', margin: '8px 0' }}>{last.code}</p>
            <div className="btn-row">
              <button className="btn small" onClick={() => copy(msgFor(last))}>Copiar mensaje</button>
              <a className="btn small dark" href={`https://wa.me/?text=${encodeURIComponent(msgFor(last))}`} target="_blank" rel="noreferrer">Mandar por WhatsApp</a>
            </div>
          </div>
        )}
        <div className="list-admin">
          {list.data.map((i) => (
            <div key={i.code}>
              <span>
                <strong>{i.display_name}</strong> <span className="tag">{roleLabel[i.role]}</span> {b.team[i.team_id] ? <span className="muted">{b.team[i.team_id].name}</span> : i.role === 'jefe' && !i.used_at && <span className="muted">equipo a elegir</span>}
                <span className="faint" style={{ display: 'block', fontSize: '0.85rem' }}>
                  {i.used_at ? `Usada el ${fmtStamp(i.used_at)}` : new Date(i.expires_at) < new Date() ? 'Vencida' : <>Código <span className="code">{i.code}</span> · vence {fmtStamp(i.expires_at)}</>}
                </span>
              </span>
              {!i.used_at && <span className="btn-row"><button className="btn small dark" onClick={() => copy(msgFor({ code: i.code, name: i.display_name }))}>Copiar</button><button className="btn small ghost" onClick={() => del(i.code)}>Anular</button></span>}
            </div>
          ))}
        </div>
      </div>
      <form className="panel pad form" onSubmit={create}>
        <h2 className="h3">Nueva invitación</h2>
        <p className="muted" style={{ margin: 0 }}>Un código de un solo uso que define rol y equipo (o deja que el jefe elija su equipo entre los que no tienen jefe). Sirve para crear la cuenta o, si ya la tiene, en Mi cuenta → Soy jefe de equipo. Vence a los 30 días.</p>
        <Field id="ir" label="Rol">
          <select id="ir" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
            <option value="jefe">Jefe de equipo</option>
            <option value="piloto">Piloto</option>
          </select>
        </Field>
        <Field id="in" label="Nombre visible"><input id="in" required minLength={2} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field id="it" label="Equipo">
          <select id="it" value={f.team} onChange={(e) => setF({ ...f, team: e.target.value })}>
            <option value="">{f.role === 'jefe' ? 'Lo elige el jefe al canjear el código' : 'Elegir…'}</option>
            {b.teams.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        {f.role === 'piloto' && (
          <Field id="id" label="Ficha del piloto" hint="Primero cargalo en Pilotos.">
            <select id="id" required value={f.driver} onChange={(e) => setF({ ...f, driver: e.target.value })}>
              <option value="">Elegir…</option>
              {b.drivers.filter((d) => d.active).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
        )}
        <Field id="ino" label="Nota interna (opcional)"><input id="ino" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <button className="btn" disabled={s.busy}>Generar código</button>
        <p className="faint" style={{ fontSize: '0.85rem', margin: 0 }}>Las invitaciones de admin no se generan desde la web: sólo existen las dos iniciales.</p>
      </form>
    </div>
  );
}
