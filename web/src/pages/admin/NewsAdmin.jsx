import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { useBase } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { slugify, fmtStamp } from '../../lib/format';
import { ErrorBox, Loading } from '../../components/ui';
import { img, isAiImage } from '../../lib/img';
import { useSaver, Field, clean } from './shared';
import { ImagesInput, TopicGenerator } from './NewsExtras';

const KINDS = {
  cronica: 'Crónica de la carrera', figura: 'Figura de la fecha', estrategia: 'Análisis de estrategia',
  previa: 'Previa del próximo GP', auge: 'Equipo en auge / en baja', silly: 'Silly season',
};
const NEEDS_RACE = ['cronica', 'figura', 'estrategia', 'previa'];

async function generate(body) {
  const { data, error } = await supabase.functions.invoke('generate-news', { body });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error ?? msg; } catch { /* */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

/** Pide una nota a la IA con datos reales. Queda en la cola, nunca se publica sola. */
function Generator({ base, onDone }) {
  const [kind, setKind] = useState('cronica');
  const [raceId, setRaceId] = useState('');
  const [teamId, setTeamId] = useState('');
  const s = useSaver();
  const season = base.current;
  const races = useQuery(season ? `races:${season.id}` : null, async () =>
    supabase.from('races').select('id, round, name, status').eq('season_id', season.id).order('round').then(must), [season?.id]);
  const options = (races.data ?? []).filter((r) => (kind === 'previa' ? r.status === 'programada' : r.status === 'terminada'));
  const go = async (e) => {
    e.preventDefault();
    const r = await s.run(() => generate({ kind, season_id: season.id, race_id: raceId ? Number(raceId) : undefined, team_id: teamId ? Number(teamId) : undefined }),
      'Listo: la nota quedó en la cola para revisar.');
    if (r) onDone();
  };
  return (
    <form className="panel pad form" onSubmit={go}>
      <h2 className="h3">Generar nota con IA</h2>
      <p className="muted" style={{ marginTop: 0 }}>Se escribe con datos reales de {season?.name ?? 'la temporada actual'} (resultados, transmisión, estrategias, campeonato). Queda pendiente hasta que la apruebes.</p>
      <div className="form-row">
        <Field id="gk" label="Tipo">
          <select id="gk" value={kind} onChange={(e) => { setKind(e.target.value); setRaceId(''); }}>
            {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        {NEEDS_RACE.includes(kind) && (
          <Field id="gr" label="Carrera" hint={kind === 'previa' ? 'Por defecto, la próxima.' : 'Por defecto, la última corrida.'}>
            <select id="gr" value={raceId} onChange={(e) => setRaceId(e.target.value)}>
              <option value="">Automática</option>
              {options.map((r) => <option key={r.id} value={r.id}>F{r.round} · {r.name}</option>)}
            </select>
          </Field>
        )}
        {(kind === 'auge' || kind === 'silly') && (
          <Field id="gt" label="Equipo (opcional)">
            <select id="gt" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              <option value="">Ninguno en particular</option>
              {base.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
        )}
      </div>
      <div className="btn-row"><button className="btn" disabled={s.busy}>{s.busy ? 'Redactando… (puede tardar un minuto)' : 'Generar'}</button></div>
      {s.msg}
    </form>
  );
}

const EMPTY = { title: '', dek: '', body: '', image_url: null, images: [], featured: false, team_id: '', status: 'borrador', publish_at: '' };
const STATUS = { borrador: 'Borrador', pendiente: 'Pendiente de revisión', publicada: 'Publicada', descartada: 'Descartada' };

export default function NewsAdmin() {
  const { me } = useAuth();
  const base = useBase();
  const list = useQuery('news:admin', async () => supabase.from('news').select('*').order('created_at', { ascending: false }).then(must));
  const [edit, setEdit] = useState(null);
  const [photoFor, setPhotoFor] = useState(null);
  const s = useSaver();
  if (!base.data || !list.data) return (base.error || list.error) ? <ErrorBox error={base.error || list.error} /> : <Loading />;
  const b = base.data;
  const set = (k) => (e) => setEdit({ ...edit, [k]: e.target ? e.target.value : e });

  // Pide (o cambia) la foto: el auto del equipo protagonista en el circuito de la nota
  const photo = async (n) => {
    if (n.image_url && !isAiImage(n.image_url) && !/\/liveries\//.test(n.image_url) && !window.confirm('Esta nota ya tiene una foto cargada. ¿La cambio por una hecha con IA?')) return;
    setPhotoFor(n.id);
    let r = null;
    await s.run(async () => { r = await generate({ photo_for: n.id }); }, 'Foto generada con IA.');
    setPhotoFor(null);
    if (r && !r.image_ai) s.setMsg({ err: true, t: `No salió la foto con IA: ${r.image_error}.${n.image_url ? ' Quedó la que tenía.' : r.image_url ? ' Mientras tanto quedó la foto del auto.' : ''}` });
    if (r) list.reload();
  };

  const save = async (e) => {
    e.preventDefault();
    const row = clean({
      title: edit.title.trim(), dek: edit.dek, body: edit.body, image_url: (edit.images ?? [])[0] ?? edit.image_url, images: edit.images ?? [], featured: !!edit.featured,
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
          <ImagesInput value={edit.images?.length ? edit.images : (edit.image_url ? [edit.image_url] : [])} onChange={(v) => setEdit({ ...edit, images: v, image_url: v[0] ?? null })} query={edit.title} />
          <label className="check"><input type="checkbox" checked={!!edit.featured} onChange={(e) => setEdit({ ...edit, featured: e.target.checked })} /> Noticia destacada (la grande de Inicio y Noticias; reemplaza a la anterior)</label>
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
      ) : (
        <>
          <div><button className="btn" onClick={() => setEdit({ ...EMPTY })}>Nueva noticia</button></div>
          <Generator base={b} onDone={list.reload} />
          <TopicGenerator base={b} onDone={list.reload} />
        </>
      )}

      {queue.length > 0 && (
        <section>
          <h2 className="h3">Cola de la IA <span className="badge">{queue.length}</span></h2>
          <p className="muted">Nada de esto se publica sin que lo apruebes. Revisalo, editalo si hace falta y publicalo.</p>
        </section>
      )}
      <div className="list-admin">
        {list.data.map((n) => (
          <div key={n.id}>
            {n.image_url && <img src={img(n.image_url, 240)} alt="" loading="lazy" style={{ width: 120, aspectRatio: '16 / 9', objectFit: 'cover', borderRadius: 6 }} />}
            <span style={{ minWidth: 0, flex: 1 }}>
              <strong>{n.title}</strong> <span className="tag">{STATUS[n.status]}</span> {n.featured && <span className="tag red">Destacada</span>} {n.ai_generated && <span className="tag red">IA</span>} {n.kind && n.kind !== 'manual' && <span className="tag">{KINDS[n.kind]}</span>}
              <span className="faint" style={{ display: 'block', fontSize: '0.85rem' }}>{fmtStamp(n.created_at)}{n.author_name ? ` · ${n.author_name}` : ''}{n.reviewed_by_name ? ` · revisó ${n.reviewed_by_name}` : ''}</span>
            </span>
            <span className="btn-row">
              <a className="btn small ghost" href={`/noticias/${n.slug}`} target="_blank" rel="noreferrer">Ver</a>
              <button className="btn small dark" onClick={() => setEdit({ ...n, team_id: n.team_id ?? '', publish_at: toLocal(n.publish_at) })}>Editar</button>
              {n.status !== 'descartada' && <button className="btn small ghost" disabled={s.busy} onClick={() => photo(n)}>{photoFor === n.id ? 'Generando foto…' : n.image_url ? 'Otra foto IA' : 'Foto IA'}</button>}
              {n.status === 'publicada' && !n.featured && <button className="btn small ghost" onClick={async () => { if (await s.run(() => supabase.from('news').update({ featured: true }).eq('id', n.id), 'Quedó como destacada.')) list.reload(); }}>Destacar</button>}
              {n.featured && <button className="btn small ghost" onClick={async () => { if (await s.run(() => supabase.from('news').update({ featured: false }).eq('id', n.id), 'Ya no es destacada.')) list.reload(); }}>Quitar destacada</button>}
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
