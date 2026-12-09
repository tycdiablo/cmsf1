import { useState } from 'react';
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

export default function SocialPost({ post, team, session, me, liked, saved, onChanged }) {
  const navigate = useNavigate();
  const [comments, setComments] = useState(false);
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const isAdmin = me?.role === 'admin';
  const canManage = isAdmin || (me?.role === 'jefe' && me?.team_id === post.team_id);
  const mediaUrl = post.media_path ? supabase.storage.from('social-media').getPublicUrl(post.media_path).data.publicUrl : null;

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
    if (post.media_path) await supabase.storage.from('social-media').remove([post.media_path]);
    onChanged();
  };

  return (
    <article className="panel social-post" style={teamVars(team)}>
      <header className="social-post-head">
        <Link to={`/comunidad/equipos/${team?.slug ?? ''}`} className="social-author">
          <LogoPlate team={team} small />
          <span><strong>{team?.name ?? post.author_name}</strong><small>Publicó {post.author_name} · {fmtStamp(post.created_at)}</small></span>
        </Link>
        {canManage && <button type="button" className="social-text-btn" disabled={busy !== null} onClick={remove}>Borrar</button>}
      </header>
      {post.body && <p className="social-post-body">{post.body}</p>}
      {mediaUrl && (
        <div className="social-post-media">
          {post.media_kind === 'video'
            ? <video src={mediaUrl} controls playsInline preload="metadata" aria-label={`Video de ${team?.name ?? 'equipo'}`} />
            : <img src={mediaUrl} alt={post.body ? `Imagen del posteo: ${post.body.slice(0, 140)}` : `Imagen publicada por ${team?.name ?? 'equipo'}`} loading="lazy" />}
        </div>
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
