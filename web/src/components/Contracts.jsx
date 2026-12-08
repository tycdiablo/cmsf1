import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useQuery, must } from '../lib/useQuery';
import { useBase, teamIn } from '../lib/data';
import { fmtDateTime } from '../lib/format';
import { Loading, Stripe } from './ui';

const STATUS = { pendiente: ['Pendiente', ''], aprobado: ['Aprobado', 'ok'], rechazado: ['Rechazado', 'red'] };
const fmtDay = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

async function openFile(path) {
  const { data, error } = await supabase.storage.from('contracts').createSignedUrl(path, 120);
  if (error) { alert(`No se pudo abrir el archivo: ${error.message}`); return; }
  window.open(data.signedUrl, '_blank', 'noopener');
}

/**
 * Contratos de pilotos.
 * mode="team": el jefe sube los contratos de su equipo y ve en qué estado están.
 * mode="admin": los admins ven los de todos los equipos y los aprueban o rechazan.
 */
export default function Contracts({ mode = 'team', teamId, season }) {
  const base = useBase();
  const admin = mode === 'admin';
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('pendiente');
  const [form, setForm] = useState({ driver: '', title: '', starts: '', ends: '', notes: '', file: null });
  const q = useQuery(`contracts:${mode}:${teamId ?? 'all'}`, async () => {
    let r = supabase.from('driver_contracts').select('*').order('created_at', { ascending: false });
    if (!admin) r = r.eq('team_id', teamId);
    return r.then(must);
  }, [mode, teamId]);
  const entries = useQuery(!admin && season ? `contracts-entries:${season.id}:${teamId}` : null, async () =>
    supabase.from('season_entries').select('driver_id').eq('season_id', season.id).eq('team_id', teamId).then(must), [season?.id, teamId]);

  if (!base.data || q.loading) return <Loading rows={3} />;
  const b = base.data;
  const rows = (q.data ?? []).filter((c) => !admin || filter === 'todos' || c.status === filter);
  const set = (k, v) => setForm({ ...form, [k]: v });

  const upload = async (e) => {
    e.preventDefault();
    if (!form.file) { setMsg({ err: true, t: 'Elegí el archivo del contrato.' }); return; }
    if (form.file.size > 10 * 1024 * 1024) { setMsg({ err: true, t: 'El archivo pesa más de 10 MB.' }); return; }
    setBusy(true); setMsg(null);
    const clean = form.file.name.replace(/[^a-z0-9._-]+/gi, '-').slice(-80);
    const path = `${teamId}/${Date.now()}-${clean}`;
    const up = await supabase.storage.from('contracts').upload(path, form.file, { contentType: form.file.type || undefined });
    if (up.error) { setBusy(false); setMsg({ err: true, t: `No se pudo subir el archivo: ${up.error.message}` }); return; }
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase.from('driver_contracts').insert({
      season_id: season?.id ?? null, team_id: teamId, driver_id: form.driver ? Number(form.driver) : null,
      title: form.title.trim() || `Contrato de ${b.driver[Number(form.driver)]?.name ?? 'piloto'}`,
      notes: form.notes.trim() || null, starts_on: form.starts || null, ends_on: form.ends || null,
      file_path: path, file_name: form.file.name, uploaded_by: u?.user?.id,
    });
    setBusy(false);
    if (error) { await supabase.storage.from('contracts').remove([path]); setMsg({ err: true, t: error.message }); return; }
    setMsg({ t: 'Contrato subido. Los admins lo van a revisar.' });
    setForm({ driver: '', title: '', starts: '', ends: '', notes: '', file: null });
    e.target.reset();
    q.reload();
  };

  const review = async (c, status) => {
    const note = status === 'rechazado' ? prompt('¿Por qué se rechaza? (lo ve el jefe del equipo)') : null;
    if (status === 'rechazado' && note === null) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('review_contract', { p_id: c.id, p_status: status, p_note: note });
    setBusy(false);
    setMsg(error ? { err: true, t: error.message } : { t: status === 'aprobado' ? 'Contrato aprobado.' : status === 'rechazado' ? 'Contrato rechazado.' : 'Vuelve a pendiente.' });
    if (!error) q.reload();
  };

  const remove = async (c) => {
    if (!confirm(`¿Borrar "${c.title}"? Se borra también el archivo.`)) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.from('driver_contracts').delete().eq('id', c.id);
    if (!error) await supabase.storage.from('contracts').remove([c.file_path]);
    setBusy(false);
    setMsg(error ? { err: true, t: error.message } : { t: 'Contrato borrado.' });
    if (!error) q.reload();
  };

  return (
    <div className="contracts">
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}

      {!admin && (
        <form className="panel pad contract-form" onSubmit={upload}>
          <h3 className="h4">Subir un contrato</h3>
          <div className="form-row">
            <div className="field"><label htmlFor="ct-d">Piloto</label>
              <select id="ct-d" value={form.driver} onChange={(e) => set('driver', e.target.value)}>
                <option value="">Elegí un piloto…</option>
                {(entries.data ?? []).map((x) => <option key={x.driver_id} value={x.driver_id}>{b.driver[x.driver_id]?.name}</option>)}
                <option value="">Otro (reserva, ingeniero…)</option>
              </select></div>
            <div className="field"><label htmlFor="ct-t">Título</label><input id="ct-t" maxLength={120} placeholder="Ej.: Contrato 2027 de Chat GPT" value={form.title} onChange={(e) => set('title', e.target.value)} /></div>
          </div>
          <div className="form-row">
            <div className="field"><label htmlFor="ct-s">Desde</label><input id="ct-s" type="date" value={form.starts} onChange={(e) => set('starts', e.target.value)} /></div>
            <div className="field"><label htmlFor="ct-e">Hasta</label><input id="ct-e" type="date" value={form.ends} onChange={(e) => set('ends', e.target.value)} /></div>
          </div>
          <div className="field"><label htmlFor="ct-n">Notas para los admins (opcional)</label><textarea id="ct-n" rows={2} maxLength={2000} value={form.notes} onChange={(e) => set('notes', e.target.value)} /></div>
          <div className="field"><label htmlFor="ct-f">Archivo (PDF, imagen o Word, hasta 10 MB)</label>
            <input id="ct-f" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx" onChange={(e) => set('file', e.target.files?.[0] ?? null)} /></div>
          <button className="btn" disabled={busy}>{busy ? 'Subiendo…' : 'Subir contrato'}</button>
          <p className="faint" style={{ fontSize: '0.82rem', margin: '8px 0 0' }}>Sólo lo ven vos y los admins. Mientras esté pendiente lo podés borrar y volver a subir.</p>
        </form>
      )}

      {admin && (
        <div className="seg" role="group" aria-label="Filtrar contratos" style={{ margin: '0 0 12px' }}>
          {[['pendiente', 'Pendientes'], ['aprobado', 'Aprobados'], ['rechazado', 'Rechazados'], ['todos', 'Todos']].map(([k, l]) => (
            <button key={k} type="button" className={filter === k ? 'on' : ''} aria-pressed={filter === k} onClick={() => setFilter(k)}>
              {l}{k !== 'todos' ? ` (${(q.data ?? []).filter((c) => c.status === k).length})` : ''}
            </button>
          ))}
        </div>
      )}

      {!rows.length ? <p className="muted">{admin ? 'No hay contratos acá.' : 'Todavía no subiste contratos.'}</p> : (
        <ul className="contract-list">
          {rows.map((c) => {
            const team = teamIn(b.team[c.team_id], b.season[c.season_id]?.number) ?? b.team[c.team_id];
            const [label, cls] = STATUS[c.status] ?? STATUS.pendiente;
            return (
              <li key={c.id} className="panel pad">
                <div className="contract-head">
                  <div>
                    <strong>{c.title}</strong>
                    <div className="faint" style={{ fontSize: '0.85rem' }}>
                      {admin && <><Stripe team={team} /> {team?.name} · </>}
                      {c.driver_id ? b.driver[c.driver_id]?.name : 'Sin piloto'}
                      {(c.starts_on || c.ends_on) && <> · {fmtDay(c.starts_on) || '…'} → {fmtDay(c.ends_on) || '…'}</>}
                    </div>
                  </div>
                  <span className={'tag ' + cls}>{label}</span>
                </div>
                {c.notes && <p style={{ margin: '6px 0 0', fontSize: '0.9rem' }}>{c.notes}</p>}
                <p className="faint" style={{ margin: '6px 0 0', fontSize: '0.8rem' }}>
                  Subido por {c.uploaded_by_name ?? '—'} el {fmtDateTime(c.created_at)}
                  {c.reviewed_at && <> · {label} por {c.reviewed_by_name} el {fmtDateTime(c.reviewed_at)}</>}
                </p>
                {c.review_note && <p className="msg err" style={{ margin: '6px 0 0' }}>Motivo: {c.review_note}</p>}
                <div className="btn-row" style={{ marginTop: 8 }}>
                  <button type="button" className="btn small ghost" onClick={() => openFile(c.file_path)}>Ver archivo{c.file_name ? ` (${c.file_name})` : ''}</button>
                  {admin && c.status !== 'aprobado' && <button type="button" className="btn small" disabled={busy} onClick={() => review(c, 'aprobado')}>Aprobar</button>}
                  {admin && c.status !== 'rechazado' && <button type="button" className="btn small ghost" disabled={busy} onClick={() => review(c, 'rechazado')}>Rechazar</button>}
                  {admin && c.status !== 'pendiente' && <button type="button" className="btn small ghost" disabled={busy} onClick={() => review(c, 'pendiente')}>Volver a pendiente</button>}
                  {(admin || c.status === 'pendiente') && <button type="button" className="btn small ghost" disabled={busy} onClick={() => remove(c)}>Borrar</button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
