import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { useBase } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { slugify, fmtStamp } from '../../lib/format';
import { Loading } from '../../components/ui';
import { useSaver, Field, ImageInput, clean } from './shared';

const EMPTY = { title: '', dek: '', body: '', image_url: null, team_id: '', status: 'borrador', publish_at: '' };
const STATUS = { borrador: 'Borrador', pendiente: 'Pendiente (IA)', publicada: 'Publicada', descartada: 'Descartada' };

export default function NewsAdmin() {
  const { me } = useAuth();
  const base = useBase();
  const list = useQuery('news:admin', async () => supabase.from('news').select('*').order('created_at', { ascending: false }).then(must));
  const [edit, setEdit] = useState(null);
  const s = useSaver();
  if (!base.data || !list.data) return <Loading />;
  const b = base.data;
  const set = (k) => (e) => setEdit({ ...edit, [k]: e.target ? e.target.value : e });

  const save = async (e) => {
    e.preventDefault();
    const row = clean({
      title: edit.title.trim(), dek: edit.dek, body: edit.body, image_url: edit.image_url,
      team_id: edit.team_id ? Number(edit.team_id) : null, status: edit.status,
      publish_at: edit.publish_at ? new Date(edit.publish_at).toISOString() : null,
    });
    const ok = edit.id
      ? await s.run(() => supabase.from('news').update(row).eq('id', edit.id))
      : await s.run(() => supabase.from('news').insert({ ...row, slug: `${slugify(row.title).slice(0, 60)}-${Date.now().toString(36)}`, author_id: me.id, author_name: me.display_name }));
    if (ok) { setEdit(null); list.reload(); }
  };
  const quick = async (n, status) => { if (await s.run(() => supabase.from('news').update({ status }).eq('id', n.id))) list.reload(); };
  const toLocal = (iso) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

  const queue = list.data.filter((n) => n.status === 'pendiente');
  return (
    <div className="grid">
      {s.msg}
      {edit ? (
        <form className="panel pad form" onSubmit={save}>
          <h2 className="h3">{edit.id ? 'Editar noticia' : 'Nueva noticia'}</h2>
          <Field id="nt" label="Título"><input id="nt" required value={edit.title} onChange={set('title')} /></Field>
          <Field id="nd" label="Bajada"><input id="nd" value={edit.dek ?? ''} onChange={set('dek')} /></Field>
          <Field id="nb" label="Cuerpo" hint="Separá los párrafos con una línea en blanco."><textarea id="nb" rows={12} value={edit.body} onChange={set('body')} /></Field>
          <ImageInput id="ni" label="Imagen (opcional)" value={edit.image_url} onChange={set('image_url')} folder="news" />
          <div className="form-row">
            <Field id="nteam" label="Equipo relacionado">
              <select id="nteam" value={edit.team_id ?? ''} onChange={set('team_id')}>
                <option value="">Ninguno</option>
                {b.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
            <Field id="ns" label="Estado">
              <select id="ns" value={edit.status} onChange={set('status')}>
                {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            <Field id="np" label="Publicar el (opcional)" hint="Si es futura, se ve recién a esa hora."><input id="np" type="datetime-local" value={edit.publish_at ?? ''} onChange={set('publish_at')} /></Field>
          </div>
          <div className="btn-row"><button className="btn" disabled={s.busy}>Guardar</button><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Cancelar</button></div>
        </form>
      ) : <div><button className="btn" onClick={() => setEdit({ ...EMPTY })}>Nueva noticia</button></div>}

      {queue.length > 0 && (
        <section>
          <h2 className="h3">Cola de la IA <span className="badge">{queue.length}</span></h2>
          <p className="muted">Nada de esto se publica sin que lo apruebes. Revisalo, editalo si hace falta y publicalo.</p>
        </section>
      )}
      <div className="list-admin">
        {list.data.map((n) => (
          <div key={n.id}>
            <span style={{ minWidth: 0 }}>
              <strong>{n.title}</strong> <span className="tag">{STATUS[n.status]}</span> {n.ai_generated && <span className="tag red">IA</span>}
              <span className="faint" style={{ display: 'block', fontSize: '0.85rem' }}>{fmtStamp(n.created_at)}{n.author_name ? ` · ${n.author_name}` : ''}</span>
            </span>
            <span className="btn-row">
              <button className="btn small dark" onClick={() => setEdit({ ...n, team_id: n.team_id ?? '', publish_at: toLocal(n.publish_at) })}>Editar</button>
              {n.status !== 'publicada' && n.status !== 'descartada' && <button className="btn small" onClick={() => quick(n, 'publicada')}>Publicar</button>}
              {n.status === 'publicada' && <button className="btn small ghost" onClick={() => quick(n, 'borrador')}>Despublicar</button>}
              {n.status === 'pendiente' && <button className="btn small ghost" onClick={() => quick(n, 'descartada')}>Descartar</button>}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
