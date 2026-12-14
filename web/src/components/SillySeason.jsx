import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useBase } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { Loading, Stripe } from './ui';

export const MOVE_KIND = {
  compra: ['💰', 'Compra'],
  prestamo: ['🔁', 'Préstamo'],
  libre: ['✍️', 'Fichaje (piloto libre)'],
  fin_prestamo: ['↩️', 'Vuelve de préstamo'],
  renovacion: ['📝', 'Renovación'],
  retiro: ['👋', 'Retiro'],
  otro: ['📌', 'Otro movimiento'],
};
const fmtDay = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const empty = { driver: '', driver_name: '', kind: 'compra', from: '', to: '', amount: '', loan_until: '', notes: '', happened_on: new Date().toISOString().slice(0, 10), status: 'confirmado', published: true };

/**
 * Silly season: compras, préstamos y demás movimientos de pilotos. Los carga un admin; todos los ven.
 * No mueve plata ni cambia el equipo del piloto (eso sigue siendo un cobro aparte y Admin → Pilotos).
 */
export default function SillySeason() {
  const { me } = useAuth();
  const isAdmin = me?.role === 'admin';
  const base = useBase();
  const q = useQuery('driver-moves', async () => supabase.from('driver_moves').select('*').order('happened_on', { ascending: false }).order('id', { ascending: false }).limit(200).then(must), []);
  const [form, setForm] = useState(null); // null | { ...campos, id? }
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  if (!base.data) return <Loading rows={2} />;
  const b = base.data;
  const team = (id) => (id ? b.team[id] : null);
  const teams = b.teams.filter((t) => t.active && !t.merged_into).sort((x, y) => x.name.localeCompare(y.name, 'es'));
  const drivers = [...b.drivers].sort((x, y) => x.name.localeCompare(y.name, 'es'));
  if (q.error) return <p className="muted">Todavía no está cargada la tabla de movimientos.</p>;
  const rows = q.data ?? [];

  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const d = form.driver ? b.driver[Number(form.driver)] : null;
    const data = {
      season_id: b.current?.id ?? null, driver_id: d?.id ?? null, driver_name: (d?.name ?? form.driver_name).trim(), kind: form.kind,
      from_team_id: form.from ? Number(form.from) : null, to_team_id: form.to ? Number(form.to) : null,
      amount_m: form.amount === '' ? null : Number(String(form.amount).replace(',', '.')),
      loan_until: form.kind === 'prestamo' ? form.loan_until.trim() || null : null, notes: form.notes.trim() || null,
      happened_on: form.happened_on, status: form.status, published: form.published,
    };
    const { error } = form.id ? await supabase.from('driver_moves').update(data).eq('id', form.id) : await supabase.from('driver_moves').insert(data);
    setBusy(false);
    if (error) { setMsg({ err: true, t: error.message }); return; }
    setMsg({ t: form.id ? 'Movimiento actualizado.' : 'Movimiento cargado. Si cambia de equipo, pasalo en Admin → Pilotos; si hay plata, hacé el cobro aparte.' });
    setForm(null); q.reload();
  };
  const annul = async (r) => {
    if (!confirm(`¿Anular el movimiento de ${r.driver_name}? Queda en el registro como anulado (sólo lo ven los admins).`)) return;
    const { error } = await supabase.from('driver_moves').update({ status: 'anulado' }).eq('id', r.id);
    setMsg(error ? { err: true, t: error.message } : { t: 'Movimiento anulado.' });
    if (!error) q.reload();
  };
  const set = (k, v) => setForm({ ...form, [k]: v });

  return (
    <section className="silly" style={{ marginTop: 28 }}>
      <h2 className="h2">Silly season</h2>
      <p className="muted" style={{ marginTop: 0 }}>Compras, préstamos y fichajes de pilotos entre equipos.</p>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      {isAdmin && !form && <p><button type="button" className="btn" onClick={() => setForm({ ...empty })}>Registrar un movimiento</button></p>}
      {isAdmin && form && (
        <form className="panel pad form" onSubmit={save} style={{ marginBottom: 16 }}>
          <h3 className="h4" style={{ marginTop: 0 }}>{form.id ? 'Editar movimiento' : 'Registrar un movimiento'}</h3>
          <div className="form-row">
            <div className="field"><label htmlFor="mv-d">Piloto</label>
              <select id="mv-d" value={form.driver} onChange={(e) => { const d = b.driver[Number(e.target.value)]; setForm({ ...form, driver: e.target.value, from: form.from || (d?.team_id ? String(d.team_id) : '') }); }}>
                <option value="">Otro (escribir el nombre)</option>
                {drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select></div>
            {!form.driver && <div className="field"><label htmlFor="mv-n">Nombre</label><input id="mv-n" required minLength={2} maxLength={80} value={form.driver_name} onChange={(e) => set('driver_name', e.target.value)} /></div>}
            <div className="field"><label htmlFor="mv-k">Tipo</label>
              <select id="mv-k" value={form.kind} onChange={(e) => set('kind', e.target.value)}>{Object.entries(MOVE_KIND).map(([k, [i, l]]) => <option key={k} value={k}>{i} {l}</option>)}</select></div>
          </div>
          <div className="form-row">
            <div className="field"><label htmlFor="mv-f">De</label><select id="mv-f" value={form.from} onChange={(e) => set('from', e.target.value)}><option value="">— (sin equipo)</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
            <div className="field"><label htmlFor="mv-t">A</label><select id="mv-t" value={form.to} onChange={(e) => set('to', e.target.value)}><option value="">— (sin equipo)</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
            <div className="field"><label htmlFor="mv-a">Monto (millones, opcional)</label><input id="mv-a" inputMode="decimal" value={form.amount} onChange={(e) => set('amount', e.target.value)} placeholder="Ej.: 4,5" /></div>
            {form.kind === 'prestamo' && <div className="field"><label htmlFor="mv-l">Préstamo hasta</label><input id="mv-l" maxLength={80} value={form.loan_until} onChange={(e) => set('loan_until', e.target.value)} placeholder="Ej.: fin de la Temporada 4" /></div>}
          </div>
          <div className="form-row">
            <div className="field"><label htmlFor="mv-h">Fecha</label><input id="mv-h" type="date" required value={form.happened_on} onChange={(e) => set('happened_on', e.target.value)} /></div>
            <div className="field"><label htmlFor="mv-s">Estado</label><select id="mv-s" value={form.status} onChange={(e) => set('status', e.target.value)}><option value="confirmado">Confirmado</option><option value="rumor">Rumor</option></select></div>
            <label className="check" style={{ alignSelf: 'end' }}><input type="checkbox" checked={form.published} onChange={(e) => set('published', e.target.checked)} /> Publicado</label>
          </div>
          <div className="field"><label htmlFor="mv-x">Detalle (opcional)</label><textarea id="mv-x" rows={2} maxLength={1000} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Ej.: cláusula de recompra, sueldo a cargo del equipo de origen…" /></div>
          <div className="btn-row"><button className="btn" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button><button type="button" className="btn ghost" onClick={() => setForm(null)}>Cancelar</button></div>
          <p className="faint" style={{ fontSize: '0.8rem', margin: '8px 0 0' }}>Esto sólo lo registra. El cambio de equipo se hace en Admin → Pilotos y la plata con un cobro aparte.</p>
        </form>
      )}
      {q.loading ? <Loading rows={2} /> : !rows.length ? <p className="muted">Todavía no hay movimientos.</p> : (
        <ol className="silly-list">
          {rows.map((r) => {
            const [icon, label] = MOVE_KIND[r.kind] ?? MOVE_KIND.otro;
            const from = team(r.from_team_id), to = team(r.to_team_id);
            return (
              <li key={r.id} className={'panel pad' + (r.status === 'anulado' ? ' muted' : '')}>
                <div className="silly-head">
                  <span className="silly-kind">{icon} {label}</span>
                  {r.status === 'rumor' && <span className="tag">Rumor</span>}
                  {r.status === 'anulado' && <span className="tag red">Anulado</span>}
                  {!r.published && <span className="tag">Sin publicar</span>}
                  <small className="faint">{fmtDay(r.happened_on)}</small>
                </div>
                <p className="silly-main"><strong>{r.driver_name}</strong>{(from || to) && <> · {from ? <><Stripe team={from} /> {from.name}</> : 'Sin equipo'} → {to ? <><Stripe team={to} /> {to.name}</> : 'Sin equipo'}</>}
                  {r.amount_m != null && <> · <b>$ {Number(r.amount_m).toLocaleString('es-AR')} M</b></>}
                  {r.loan_until && <> · hasta {r.loan_until}</>}</p>
                {r.notes && <p className="faint" style={{ margin: '4px 0 0' }}>{r.notes}</p>}
                {isAdmin && r.status !== 'anulado' && (
                  <div className="btn-row" style={{ marginTop: 6 }}>
                    <button type="button" className="btn small ghost" onClick={() => setForm({ id: r.id, driver: r.driver_id ? String(r.driver_id) : '', driver_name: r.driver_name, kind: r.kind, from: r.from_team_id ? String(r.from_team_id) : '', to: r.to_team_id ? String(r.to_team_id) : '', amount: r.amount_m ?? '', loan_until: r.loan_until ?? '', notes: r.notes ?? '', happened_on: r.happened_on, status: r.status, published: r.published })}>Editar</button>
                    <button type="button" className="btn small ghost" onClick={() => annul(r)}>Anular</button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
