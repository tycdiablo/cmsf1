import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { useBase } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { fmtDateTime } from '../../lib/format';
import { EXPEDIENTE_STATUS, fileSize, openExpediente } from '../../lib/expedientes';
import { Empty, ErrorBox, Loading } from '../../components/ui';

const EMPTY = { reference: '', title: '', category: 'General', summary: '', body: '', season_id: '', team_id: '', driver_id: '', race_id: '', status: 'publicado', file: null };
const MAX_FILE = 20 * 1024 * 1024;

export default function ExpedientesAdmin() {
  const { me } = useAuth();
  const base = useBase();
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const q = useQuery('expedientes:admin', async () => {
    const [docs, races] = await Promise.all([
      supabase.from('expedientes').select('*').order('created_at', { ascending: false }).then(must),
      supabase.from('races').select('id, name, round, season_id').order('season_id', { ascending: false }).order('round', { ascending: false }).then(must),
    ]);
    return { docs, races };
  });

  if (!base.data || !q.data) return (base.error || q.error) ? <ErrorBox error={base.error || q.error} /> : <Loading rows={4} />;
  const set = (key, value) => setEdit((old) => ({ ...old, [key]: value }));

  const save = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg(null);
    let uploaded = null;
    try {
      const values = {
        title: edit.title.trim(), category: edit.category.trim() || 'General', summary: edit.summary.trim() || null, body: edit.body.trim() || null,
        season_id: edit.season_id ? Number(edit.season_id) : null, team_id: edit.team_id ? Number(edit.team_id) : null,
        driver_id: edit.driver_id ? Number(edit.driver_id) : null, race_id: edit.race_id ? Number(edit.race_id) : null,
        status: edit.status,
      };
      if (edit.reference.trim()) values.reference = edit.reference.trim();
      if (edit.id) {
        const { error } = await supabase.from('expedientes').update(values).eq('id', edit.id);
        if (error) throw error;
      } else {
        if (!edit.file) throw new Error('Elegí el documento que querés cargar.');
        if (edit.file.size > MAX_FILE) throw new Error('El archivo supera el límite de 20 MB.');
        const cleanName = edit.file.name.replace(/[^a-z0-9._-]+/gi, '-').slice(-100);
        const path = `docs/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${cleanName}`;
        const up = await supabase.storage.from('expedientes').upload(path, edit.file, { contentType: edit.file.type || 'application/octet-stream', upsert: false });
        if (up.error) throw up.error;
        uploaded = path;
        const { error } = await supabase.from('expedientes').insert({
          ...values, reference: values.reference ?? undefined, file_path: path, file_name: edit.file.name,
          file_size: edit.file.size, mime_type: edit.file.type || null, created_by: me.id,
        });
        if (error) throw error;
      }
      setMsg({ t: edit.id ? 'Expediente actualizado.' : edit.status === 'publicado' ? 'Expediente cargado y publicado.' : 'Expediente cargado como borrador.' });
      setEdit(null);
      q.reload();
    } catch (error) {
      if (uploaded) await supabase.storage.from('expedientes').remove([uploaded]);
      setMsg({ err: true, t: error.message });
    } finally { setBusy(false); }
  };

  const open = async (doc) => {
    try { await openExpediente(doc); } catch (error) { setMsg({ err: true, t: `No se pudo abrir: ${error.message}` }); }
  };

  return (
    <section>
      <div className="section-head"><div><h2 className="h2" style={{ marginTop: 0 }}>Expedientes</h2><p className="muted">Subí resoluciones, informes y documentos. Lo publicado lo puede abrir cualquier visitante; lo archivado deja de mostrarse pero no se borra.</p></div>{!edit && <button className="btn" onClick={() => { setEdit({ ...EMPTY }); setMsg(null); }}>Nuevo expediente</button>}</div>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      <ErrorBox error={q.error || base.error} />
      {edit && (
        <form className="panel pad form" onSubmit={save} style={{ margin: '16px 0' }}>
          <h3 className="h3" style={{ marginTop: 0 }}>{edit.id ? `Editar ${edit.reference}` : 'Cargar un expediente'}</h3>
          <div className="form-row">
            <div className="field"><label htmlFor="ex-ref">Número o referencia</label><input id="ex-ref" maxLength={60} value={edit.reference} onChange={(e) => set('reference', e.target.value)} placeholder={edit.id ? 'Obligatorio' : 'Se genera solo si lo dejás vacío'} required={!!edit.id} /></div>
            <div className="field"><label htmlFor="ex-cat">Categoría</label><input id="ex-cat" required maxLength={60} value={edit.category} onChange={(e) => set('category', e.target.value)} placeholder="Resolución, informe, apelación…" /></div>
            <div className="field"><label htmlFor="ex-status">Estado</label><select id="ex-status" value={edit.status} onChange={(e) => set('status', e.target.value)}>{Object.entries(EXPEDIENTE_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          </div>
          <div className="field"><label htmlFor="ex-title">Título</label><input id="ex-title" required minLength={3} maxLength={180} value={edit.title} onChange={(e) => set('title', e.target.value)} /></div>
          <div className="field"><label htmlFor="ex-summary">Resumen</label><textarea id="ex-summary" rows={3} maxLength={1200} value={edit.summary ?? ''} onChange={(e) => set('summary', e.target.value)} placeholder="Lo esencial, visible en el listado público." /></div>
          <div className="field"><label htmlFor="ex-body">Texto completo (opcional)</label><textarea id="ex-body" rows={8} maxLength={20000} value={edit.body ?? ''} onChange={(e) => set('body', e.target.value)} placeholder="También podés dejar el contenido solamente en el documento adjunto." /></div>
          <div className="form-row">
            <div className="field"><label htmlFor="ex-season">Temporada relacionada</label><select id="ex-season" value={edit.season_id ?? ''} onChange={(e) => set('season_id', e.target.value)}><option value="">Ninguna</option>{base.data.seasons.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
            <div className="field"><label htmlFor="ex-team">Equipo relacionado</label><select id="ex-team" value={edit.team_id ?? ''} onChange={(e) => set('team_id', e.target.value)}><option value="">Ninguno</option>{base.data.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
            <div className="field"><label htmlFor="ex-driver">Piloto relacionado</label><select id="ex-driver" value={edit.driver_id ?? ''} onChange={(e) => set('driver_id', e.target.value)}><option value="">Ninguno</option>{base.data.drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>
            <div className="field"><label htmlFor="ex-race">Carrera relacionada</label><select id="ex-race" value={edit.race_id ?? ''} onChange={(e) => set('race_id', e.target.value)}><option value="">Ninguna</option>{q.data.races.map((r) => <option key={r.id} value={r.id}>{base.data.season[r.season_id]?.name ?? `Temporada ${r.season_id}`} · F{r.round} · {r.name}</option>)}</select></div>
          </div>
          {!edit.id ? <div className="field"><label htmlFor="ex-file">Documento (PDF, imagen, Word o texto; hasta 20 MB)</label><input id="ex-file" type="file" required accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.txt" onChange={(e) => set('file', e.target.files?.[0] ?? null)} /><span className="hint">El archivo queda privado y se abre con un enlace firmado de dos minutos.</span></div> : <p className="faint" style={{ margin: 0 }}>Archivo: {edit.file_name} {edit.file_size ? `(${fileSize(edit.file_size)})` : ''}. Para conservar el historial, el archivo original no se reemplaza desde esta pantalla.</p>}
          <div className="btn-row"><button className="btn" disabled={busy}>{busy ? 'Guardando…' : edit.id ? 'Guardar cambios' : 'Cargar expediente'}</button><button type="button" className="btn ghost" disabled={busy} onClick={() => setEdit(null)}>Cancelar</button></div>
        </form>
      )}
      {!q.data.docs.length ? <Empty title="Todavía no hay expedientes">Usá «Nuevo expediente» para cargar el primero.</Empty> : (
        <div className="list-admin" style={{ marginTop: 16 }}>
          {q.data.docs.map((d) => (
            <div key={d.id}>
              <span style={{ minWidth: 0 }}><span className="code">{d.reference}</span> <strong>{d.title}</strong> <span className={'tag ' + (d.status === 'archivado' ? 'red' : d.status === 'publicado' ? 'ok' : '')}>{EXPEDIENTE_STATUS[d.status]}</span><span className="faint" style={{ display: 'block', fontSize: '0.85rem' }}>{d.category} · {fmtDateTime(d.created_at)} · {d.created_by_name ?? 'Admin'} · {d.file_name}</span></span>
              <span className="btn-row"><button className="btn small ghost" onClick={() => open(d)}>Ver archivo</button><button className="btn small dark" onClick={() => { setEdit({ ...d, season_id: d.season_id ?? '', team_id: d.team_id ?? '', driver_id: d.driver_id ?? '', race_id: d.race_id ?? '', summary: d.summary ?? '', body: d.body ?? '', file: null }); setMsg(null); }}>Editar</button></span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
