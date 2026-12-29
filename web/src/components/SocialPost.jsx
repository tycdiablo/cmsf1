import { useState } from 'react';
import { img, forgetImgs } from '../lib/img';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useQuery, must } from '../lib/useQuery';
import { fmtStamp, teamVars } from '../lib/format';
import { ErrorBox, Loading, LogoPlate } from './ui';

function Comments({ post, session, isAdmin, onChanged }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const q = useQuery(`social-comments:${post.id}`, async () =>
    supabase.from('social_comments').select('id, post_id, user_id, author_name, team_id, body, created_at').eq('post_id', post.id).order('created_at').limit(200).then(must), [post.id]);

  const submit = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.from('social_comments').insert({ post_id: post.id, body: text.trim() });
    setBusy(false);
    if (error) { setMsg(error.message); return; }
    setText(''); q.reload(); onChanged();
  };
  const remove = async (id) => {
    setBusy(true); setMsg(null);
    const { error } = await supabase.from('social_comments').delete().eq('id', id);
    setBusy(false);
    if (error) { setMsg(error.message); return; }
    q.reload(); onChanged();
  };

  return (
    <div className="social-comments">
      <ErrorBox error={q.error} />
      {msg && <div className="msg err" role="status">{msg}</div>}
      {q.loading && !q.data ? <Loading rows={2} /> : !(q.data ?? []).length ? <p className="faint">Todavía no hay comentarios. Podés arrancar la conversación.</p> : (
        <ul>
          {(q.data ?? []).map((c) => (
            <li key={c.id}>
              <div><strong>{c.author_name}</strong><span className="faint"> · {fmtStamp(c.created_at)}</span><p>{c.body}</p></div>
              {(isAdmin || c.user_id === session?.user?.id) && <button type="button" className="social-text-btn" disabled={busy} onClick={() => remove(c.id)}>Borrar</button>}
            </li>
          ))}
        </ul>
      )}
      {session ? (
        <form onSubmit={submit} className="social-comment-form">
          <label className="sr-only" htmlFor={`comment-${post.id}`}>Escribir un comentario</label>
          <input id={`comment-${post.id}`} required maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Escribí un comentario…" />
          <button className="btn small" disabled={busy || !text.trim()}>Comentar</button>
        </form>
      ) : <p className="faint"><Link to="/cuenta">Ingresá</Link> para dejar un comentario.</p>}
    </div>
  );
}

const IMG_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const VID_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];
const kindOfPath = (p) => /\.(mp4|webm|mov)$/i.test(p ?? '') ? 'video' : 'image';
const pathsOf = (post) => (Array.isArray(post.media_paths) && post.media_paths.length ? post.media_paths : post.media_path ? [post.media_path] : []);
const pubUrl = (p) => supabase.storage.from('social-media').getPublicUrl(p).data.publicUrl;

export default function SocialPost({ post, team, session, me, liked, saved, onChanged }) {
  const navigate = useNavigate();
  const [comments, setComments] = useState(false);
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const [idx, setIdx] = useState(0);
  const [editing, setEditing] = useState(false);
  const [ebody, setEbody] = useState('');
  const [keep, setKeep] = useState([]);
  const [efiles, setEfiles] = useState([]);
  const isAdmin = me?.role === 'admin';
  // Editar sólo el dueño (jefe de su equipo); un admin-jefe edita los de su equipo, y cualquier
  // admin edita los de la cuenta oficial. Borrar también lo puede hacer un admin (moderación).
  const canEdit = (me?.role === 'jefe' && me?.team_id === post.team_id)
    || (isAdmin && (me?.team_id === post.team_id || team?.slug === 'cmsf1'));
  const canDelete = isAdmin || (me?.role === 'jefe' && me?.team_id === post.team_id);
  const paths = pathsOf(post);
  const cur = Math.min(idx, Math.max(0, paths.length - 1));

  const toggle = async (what) => {
    if (!session) { navigate('/cuenta'); return; }
    setBusy(what); setMsg(null);
    const table = what === 'like' ? 'social_post_likes' : 'social_favorites';
    const active = what === 'like' ? liked : saved;
    const { error } = active
      ? await supabase.from(table).delete().eq('post_id', post.id).eq('user_id', session.user.id)
      : await supabase.from(table).insert({ post_id: post.id, user_id: session.user.id });
    setBusy(null);
    if (error) { setMsg(error.message); return; }
    onChanged();
  };

  const remove = async () => {
    if (!confirm('¿Borrar este posteo? También se borran sus comentarios, me gusta y favoritos.')) return;
    setBusy('delete'); setMsg(null);
    const { error } = await supabase.from('social_posts').delete().eq('id', post.id);
    if (error) { setBusy(null); setMsg(error.message); return; }
    const all = pathsOf(post);
    if (all.length) { await supabase.storage.from('social-media').remove(all); forgetImgs('social-media', all); }
    onChanged();
  };

  const openEdit = () => {
    setEbody(post.body ?? '');
    setKeep(pathsOf(post));
    setEfiles([]);
    setEditing(true);
    setMsg(null);
  };
  const saveEdit = async () => {
    setBusy('edit'); setMsg(null);
    const uploaded = [];
    try {
      if (efiles.length + keep.length > 10) throw new Error('Máximo 10 archivos por posteo.');
      for (const file of efiles) {
        if (![...IMG_TYPES, ...VID_TYPES].includes(file.type)) throw new Error('Formato no admitido. Usá PNG, JPG, WebP, GIF, MP4, WebM o MOV.');
        if (file.size > 50 * 1024 * 1024) throw new Error('Cada archivo puede pesar hasta 50 MB.');
        const ext = file.name.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '');
        const path = `${post.team_id}/${Date.now()}-${Math.random().toString(36).slice(2, 9)}.${ext}`;
        const { error } = await supabase.storage.from('social-media').upload(path, file, { cacheControl: '31536000', contentType: file.type, upsert: false });
        if (error) throw error;
        uploaded.push(path);
      }
      const finalPaths = [...keep, ...uploaded];
      const body = ebody.trim() || null;
      if (!body && !finalPaths.length) throw new Error('Dejá un texto o al menos un archivo.');
      const { error } = await supabase.from('social_posts').update({
        body, media_path: finalPaths[0] ?? null, media_kind: finalPaths[0] ? kindOfPath(finalPaths[0]) : null,
        media_paths: finalPaths.length ? finalPaths : null,
      }).eq('id', post.id);
      if (error) throw error;
      const removed = pathsOf(post).filter((p) => !finalPaths.includes(p));
      if (removed.length) { await supabase.storage.from('social-media').remove(removed); forgetImgs('social-media', removed); }
      setEditing(false);
      onChanged();
    } catch (e) {
      if (uploaded.length) await supabase.storage.from('social-media').remove(uploaded);
      setMsg(e.message);
    } finally { setBusy(null); }
  };

  return (
    <article className="panel social-post" style={teamVars(team)}>
      <header className="social-post-head">
        <Link to={`/comunidad/equipos/${team?.slug ?? ''}`} className="social-author">
          <LogoPlate team={team} small />
          <span><strong>{team?.name ?? post.author_name}</strong><small>Publicó {post.author_name} · {fmtStamp(post.created_at)}</small></span>
        </Link>
        {(canEdit || canDelete) && (
          <span>
            {canEdit && <button type="button" className="social-text-btn" disabled={busy !== null} onClick={openEdit}>Editar</button>}
            {canDelete && <button type="button" className="social-text-btn" disabled={busy !== null} onClick={remove}>Borrar</button>}
          </span>
        )}
      </header>
      {editing ? (
        <div className="social-edit" style={{ padding: '0 16px 14px' }}>
          <div className="field">
            <label htmlFor={`edit-${post.id}`}>Texto del posteo</label>
            <textarea id={`edit-${post.id}`} rows={3} maxLength={3000} value={ebody} onChange={(e) => setEbody(e.target.value)} />
          </div>
          {keep.length > 0 && (
            <div className="social-edit-thumbs" aria-label="Archivos actuales">
              {keep.map((p) => (
                <figure key={p}>
                  {kindOfPath(p) === 'video' ? <video src={pubUrl(p)} muted preload="metadata" /> : <img src={img(pubUrl(p), 480)} alt="" loading="lazy" />}
                  <button type="button" className="social-edit-x" onClick={() => setKeep(keep.filter((x) => x !== p))} aria-label="Quitar archivo">×</button>
                </figure>
              ))}
            </div>
          )}
          <div className="field">
            <label htmlFor={`efile-${post.id}`}>Agregar fotos o videos (hasta 10 en total)</label>
            <input id={`efile-${post.id}`} type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime" onChange={(e) => setEfiles([...e.target.files ?? []])} />
            {efiles.length > 0 && <span className="hint">{efiles.length} archivo{efiles.length === 1 ? '' : 's'} nuevo{efiles.length === 1 ? '' : 's'} para agregar.</span>}
          </div>
          <div className="btn-row">
            <button type="button" className="btn small" disabled={busy !== null} onClick={saveEdit}>{busy === 'edit' ? 'Guardando…' : 'Guardar cambios'}</button>
            <button type="button" className="btn small ghost" disabled={busy !== null} onClick={() => setEditing(false)}>Cancelar</button>
          </div>
        </div>
      ) : (
        <>
          {post.body && <p className="social-post-body">{post.body}</p>}
          {paths.length > 0 && (
            <div className="social-post-media social-carousel">
              {kindOfPath(paths[cur]) === 'video'
                ? <video key={paths[cur]} src={pubUrl(paths[cur])} controls playsInline preload="metadata" aria-label={`Video de ${team?.name ?? 'equipo'}`} />
                : <img key={paths[cur]} src={img(pubUrl(paths[cur]), 1400)} alt={post.body ? `Imagen del posteo: ${post.body.slice(0, 140)}` : `Imagen publicada por ${team?.name ?? 'equipo'}`} loading="lazy" />}
              {paths.length > 1 && (
                <>
                  <button type="button" className="social-car-btn prev" onClick={() => setIdx((cur - 1 + paths.length) % paths.length)} aria-label="Foto anterior">‹</button>
                  <button type="button" className="social-car-btn next" onClick={() => setIdx((cur + 1) % paths.length)} aria-label="Foto siguiente">›</button>
                  <span className="social-car-count">{cur + 1}/{paths.length}</span>
                  <span className="social-car-dots">
                    {paths.map((p, i) => <button key={p + i} type="button" className={i === cur ? 'on' : ''} onClick={() => setIdx(i)} aria-label={`Ir a la imagen ${i + 1}`} />)}
                  </span>
                </>
              )}
            </div>
          )}
        </>
      )}
      {msg && <div className="msg err" role="status" style={{ margin: '0 16px 8px' }}>{msg}</div>}
      <div className="social-post-actions">
        <button type="button" className={liked ? 'active like' : ''} aria-pressed={!!liked} disabled={busy !== null} onClick={() => toggle('like')} aria-label={`${liked ? 'Quitar me gusta' : 'Me gusta'} (${post.like_count})`}><span aria-hidden="true">{liked ? '♥' : '♡'}</span> {post.like_count} <span className="social-action-label">Me gusta</span></button>
        <button type="button" className={comments ? 'active' : ''} aria-expanded={comments} onClick={() => setComments(!comments)}><span aria-hidden="true">💬</span> {post.comment_count} <span className="social-action-label">Comentarios</span></button>
        <button type="button" className={saved ? 'active' : ''} aria-pressed={!!saved} disabled={busy !== null} onClick={() => toggle('favorite')}><span aria-hidden="true">{saved ? '★' : '☆'}</span> <span className="social-action-label">{saved ? 'Guardado' : 'Guardar'}</span></button>
      </div>
      {comments && <Comments post={post} session={session} me={me} isAdmin={isAdmin} onChanged={onChanged} />}
    </article>
  );
}
