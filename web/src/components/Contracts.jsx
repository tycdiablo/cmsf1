import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useQuery, must } from '../lib/useQuery';
import { useBase, teamIn } from '../lib/data';
import { fmtDateTime } from '../lib/format';
import { Loading, Stripe } from './ui';

const STATUS = { pendiente: ['Pendiente', ''], aprobado: ['Aprobado', 'ok'], rechazado: ['Rechazado', 'red'] };
const fmtDay = (d) => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

const ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,.gif,.heic,.heif,.doc,.docx,.odt,.rtf,image/*,application/pdf';
const filesOf = (c) => (Array.isArray(c.files) && c.files.length ? c.files : c.file_path ? [{ path: c.file_path, name: c.file_name ?? 'Archivo' }] : []);
const kindIcon = (name = '', type = '') => (/pdf/i.test(type) || /\.pdf$/i.test(name) ? '📄' : /^image\//.test(type) || /\.(png|jpe?g|webp|gif|heic|heif)$/i.test(name) ? '🖼️' : '📝');
// Algunos celulares no dicen el tipo de las fotos HEIC o de los Word: se deduce por la extensión
const MIME = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', odt: 'application/vnd.oasis.opendocument.text', rtf: 'application/rtf' };
const mimeOf = (name) => MIME[name.split('.').pop()?.toLowerCase()] ?? 'application/octet-stream';
const fmtSize = (b) => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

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
  const [form, setForm] = useState({ driver: '', title: '', starts: '', ends: '', notes: '', files: [] });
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

  const MAX_FILES = 15, MAX_MB = 10;
  const addFiles = (list) => {
    const add = [...(list ?? [])];
    const big = add.filter((f) => f.size > MAX_MB * 1024 * 1024);
    if (big.length) setMsg({ err: true, t: `Pesan más de ${MAX_MB} MB: ${big.map((f) => f.name).join(', ')}` }); else setMsg(null);
    const ok = add.filter((f) => f.size <= MAX_MB * 1024 * 1024);
    setForm((x) => ({ ...x, files: [...x.files, ...ok].slice(0, MAX_FILES) }));
  };

  const upload = async (e) => {
    e.preventDefault();
    if (!form.files.length) { setMsg({ err: true, t: 'Elegí al menos un archivo del contrato.' }); return; }
    setBusy(true); setMsg(null);
    const done = [];
    for (const [i, f] of form.files.entries()) {
      const clean = f.name.replace(/[^a-z0-9._-]+/gi, '-').slice(-80);
      const path = `${teamId}/${Date.now()}-${i}-${clean}`;
      const up = await supabase.storage.from('contracts').upload(path, f, { contentType: f.type || mimeOf(f.name) });
      if (up.error) {
        if (done.length) await supabase.storage.from('contracts').remove(done.map((x) => x.path));
        setBusy(false); setMsg({ err: true, t: `No se pudo subir "${f.name}": ${up.error.message}` }); return;
      }
      done.push({ path, name: f.name, type: f.type || null, size: f.size });
    }
    const { data: u } = await supabase.auth.getUser();
    const { error } = await supabase.from('driver_contracts').insert({
      season_id: season?.id ?? null, team_id: teamId, driver_id: form.driver ? Number(form.driver) : null,
      title: form.title.trim() || `Contrato de ${b.driver[Number(form.driver)]?.name ?? 'piloto'}`,
      notes: form.notes.trim() || null, starts_on: form.starts || null, ends_on: form.ends || null,
      file_path: done[0].path, file_name: done[0].name, files: done, uploaded_by: u?.user?.id,
    });
    setBusy(false);
    if (error) { await supabase.storage.from('contracts').remove(done.map((x) => x.path)); setMsg({ err: true, t: error.message }); return; }
    setMsg({ t: `Contrato subido (${done.length} archivo${done.length > 1 ? 's' : ''}). Los admins lo van a revisar.` });
    setForm({ driver: '', title: '', starts: '', ends: '', notes: '', files: [] });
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
    if (!confirm(`¿Borrar "${c.title}"? Se borran también sus archivos.`)) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.from('driver_contracts').delete().eq('id', c.id);
    if (!error) await supabase.storage.from('contracts').remove(filesOf(c).map((f) => f.path));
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
                {(entries.data ?? []).filter((x) => [null, undefined, teamId].includes(b.driver[x.driver_id]?.team_id)).map((x) => <option key={x.driver_id} value={x.driver_id}>{b.driver[x.driver_id]?.name}</option>)}
                <option value="">Otro (reserva, ingeniero…)</option>
              </select></div>
            <div className="field"><label htmlFor="ct-t">Título</label><input id="ct-t" maxLength={120} placeholder="Ej.: Contrato 2027 de Chat GPT" value={form.title} onChange={(e) => set('title', e.target.value)} /></div>
          </div>
          <div className="form-row">
            <div className="field"><label htmlFor="ct-s">Desde</label><input id="ct-s" type="date" value={form.starts} onChange={(e) => set('starts', e.target.value)} /></div>
            <div className="field"><label htmlFor="ct-e">Hasta</label><input id="ct-e" type="date" value={form.ends} onChange={(e) => set('ends', e.target.value)} /></div>
          </div>
          <div className="field"><label htmlFor="ct-n">Notas para los admins (opcional)</label><textarea id="ct-n" rows={2} maxLength={2000} value={form.notes} onChange={(e) => set('notes', e.target.value)} /></div>
          <div className="field"><label htmlFor="ct-f">Archivos (fotos, PDF o Word; hasta {MAX_FILES}, de {MAX_MB} MB cada uno)</label>
            <input id="ct-f" type="file" multiple accept={ACCEPT} onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} disabled={form.files.length >= MAX_FILES} />
            <small className="faint">Podés elegir varios a la vez o ir agregando de a uno (por ejemplo, una foto por hoja).</small></div>
          {form.files.length > 0 && (
            <ul className="contract-files">
              {form.files.map((f, i) => (
                <li key={i}>
                  <span aria-hidden="true">{kindIcon(f.name, f.type)}</span> {f.name} <small className="faint">{fmtSize(f.size)}</small>
                  <button type="button" className="link-btn" onClick={() => setForm((x) => ({ ...x, files: x.files.filter((_, j) => j !== i) }))} aria-label={`Sacar ${f.name}`}>Sacar</button>
                </li>
              ))}
            </ul>
          )}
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
                  {filesOf(c).map((f, i) => (
                    <button key={f.path} type="button" className="btn small ghost" onClick={() => openFile(f.path)} title={f.name}>
                      {kindIcon(f.name, f.type)} {filesOf(c).length > 1 ? `${i + 1}. ` : ''}{f.name?.length > 28 ? f.name.slice(0, 25) + '…' : f.name ?? 'Ver archivo'}
                    </button>
                  ))}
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
