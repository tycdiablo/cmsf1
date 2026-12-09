import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useBase } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { paragraphs, teamVars } from '../lib/format';
import { Empty, ErrorBox, Loading, LogoPlate, PageHead } from '../components/ui';
import SocialPost from '../components/SocialPost';
import NotFound from './NotFound';

const MAX_MEDIA = 50 * 1024 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'];

function Composer({ me, teams, fixedTeam, onPosted }) {
  const [teamId, setTeamId] = useState(fixedTeam?.id ?? me.team_id ?? '');
  const [body, setBody] = useState('');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const formRef = useRef(null);
  const canChoose = me.role === 'admin' && !fixedTeam;
  const team = teams.find((t) => t.id === Number(teamId));

  useEffect(() => { setTeamId(fixedTeam?.id ?? me.team_id ?? ''); }, [fixedTeam?.id, me.team_id]);
  useEffect(() => {
    if (!file) { setPreview(null); return undefined; }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const submit = async (e) => {
    e.preventDefault();
    setMsg(null);
    if (!teamId) { setMsg({ err: true, t: 'Elegí el equipo que publica.' }); return; }
    if (!body.trim() && !file) { setMsg({ err: true, t: 'Escribí algo o elegí una foto/video.' }); return; }
    if (file && ![...IMAGE_TYPES, ...VIDEO_TYPES].includes(file.type)) { setMsg({ err: true, t: 'Formato no admitido. Usá PNG, JPG, WebP, GIF, MP4, WebM o MOV.' }); return; }
    if (file?.size > MAX_MEDIA) { setMsg({ err: true, t: 'El archivo supera el límite de 50 MB.' }); return; }
    setBusy(true);
    let uploaded = null;
    try {
      let media = {};
      if (file) {
        const ext = file.name.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '');
        const path = `${teamId}/${Date.now()}-${Math.random().toString(36).slice(2, 9)}.${ext}`;
        const { error } = await supabase.storage.from('social-media').upload(path, file, { contentType: file.type, upsert: false });
        if (error) throw error;
        uploaded = path;
        media = { media_path: path, media_kind: IMAGE_TYPES.includes(file.type) ? 'image' : 'video' };
      }
      const { error } = await supabase.from('social_posts').insert({ team_id: Number(teamId), body: body.trim() || null, ...media });
      if (error) throw error;
      setBody(''); setFile(null); formRef.current?.reset();
      setMsg({ t: 'Posteo publicado en la comunidad.' });
      onPosted();
    } catch (error) {
      if (uploaded) await supabase.storage.from('social-media').remove([uploaded]);
      setMsg({ err: true, t: error.message });
    } finally { setBusy(false); }
  };

  return (
    <form className="panel pad form social-composer" onSubmit={submit} ref={formRef}>
      <div className="social-composer-title">{team && <LogoPlate team={team} small />}<div><h2 className="h3" style={{ margin: 0 }}>Publicar como {team?.name ?? 'equipo'}</h2><p className="faint" style={{ margin: 0 }}>Texto, una foto o un video de hasta 50 MB.</p></div></div>
      {canChoose && <div className="field"><label htmlFor="social-team">Equipo que publica</label><select id="social-team" required value={teamId} onChange={(e) => setTeamId(e.target.value)}><option value="">Elegí un equipo…</option>{teams.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>}
      <div className="field"><label htmlFor="social-body">¿Qué está pasando en el equipo?</label><textarea id="social-body" rows={3} maxLength={3000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Contá novedades, festejos, la previa o lo que quieras compartir…" /></div>
      <div className="field"><label htmlFor="social-file">Foto o video (opcional)</label><input id="social-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
      {preview && <div className="social-preview">{file?.type.startsWith('video/') ? <video src={preview} controls preload="metadata" /> : <img src={preview} alt="Vista previa del archivo a publicar" />}</div>}
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      <div><button className="btn" disabled={busy || (!body.trim() && !file)}>{busy ? 'Publicando…' : 'Publicar'}</button></div>
    </form>
  );
}

export default function Community() {
  const { slug } = useParams();
  const { session, me, loading: authLoading } = useAuth();
  const base = useBase();
  const profileTeam = base.data?.teams.find((t) => t.slug === slug) ?? null;
  const [tab, setTab] = useState('feed');
  const canPost = !!session && (me?.role === 'admin' || (me?.role === 'jefe' && me?.team_id));
  const showComposer = canPost && (!slug || me?.role === 'admin' || me?.team_id === profileTeam?.id);

  const q = useQuery(!authLoading && (!slug || profileTeam) ? `social:${tab}:${slug ?? 'all'}:${session?.user?.id ?? 'anon'}` : null, async () => {
    let ids = null;
    if (tab === 'saved' && !slug) {
      if (!session) return { posts: [], likes: [], favorites: [] };
      const saved = await supabase.from('social_favorites').select('post_id').eq('user_id', session.user.id).order('created_at', { ascending: false }).limit(100).then(must);
      ids = saved.map((x) => x.post_id);
    }
    let request = supabase.from('social_posts').select('*');
    if (profileTeam) request = request.eq('team_id', profileTeam.id).order('created_at', { ascending: false }).limit(80);
    else if (ids) request = ids.length ? request.in('id', ids).order('created_at', { ascending: false }) : null;
    else request = request.order('created_at', { ascending: false }).limit(60);
    const posts = request ? await request.then(must) : [];
    const postIds = posts.map((p) => p.id);
    let likes = [], favorites = [];
    if (session && postIds.length) {
      [likes, favorites] = await Promise.all([
        supabase.from('social_post_likes').select('post_id').eq('user_id', session.user.id).in('post_id', postIds).then(must),
        supabase.from('social_favorites').select('post_id').eq('user_id', session.user.id).in('post_id', postIds).then(must),
      ]);
    }
    return { posts, likes, favorites };
  }, [tab, slug, profileTeam?.id, session?.user?.id, authLoading]);

  if (base.error) return <div className="wrap section"><ErrorBox error={base.error} /></div>;
  if (!base.data || authLoading) return <div className="wrap section"><Loading rows={6} /></div>;
  if (slug && !profileTeam) return <NotFound />;

  const liked = new Set((q.data?.likes ?? []).map((x) => x.post_id));
  const favorites = new Set((q.data?.favorites ?? []).map((x) => x.post_id));
  const posts = q.data?.posts ?? [];
  const activeTeams = base.data.teams.filter((t) => t.active);

  return (
    <>
      {profileTeam ? (
        <header className="team-hero" style={teamVars(profileTeam)}><div className="wrap"><div><p className="kicker" style={{ color: '#a3a3b5' }}><Link to="/comunidad">Comunidad</Link> · Perfil del equipo</p><h1 className="h1">{profileTeam.name}</h1><p style={{ color: '#c9c9d6', marginBottom: 0 }}>{profileTeam.base ?? 'CM\'S F1'} · {posts.length} posteo{posts.length === 1 ? '' : 's'}</p></div><LogoPlate team={profileTeam} /></div></header>
      ) : <PageHead title="Comunidad"><p className="lede">La voz de los equipos, adentro de CM’S F1. Novedades, fotos, videos y charla con la comunidad.</p></PageHead>}
      <div className="wrap section" style={{ paddingTop: 20 }}>
        {profileTeam?.history && <div className="prose social-profile-bio">{paragraphs(profileTeam.history).slice(0, 2).map((p, i) => <p key={i}>{p}</p>)}</div>}
        <div className="social-layout">
          <main>
            {showComposer && <Composer me={me} teams={base.data.teams} fixedTeam={profileTeam} onPosted={q.reload} />}
            {!session && <div className="msg ok social-login"><Link to="/cuenta">Ingresá a tu cuenta</Link> para dar me gusta, comentar y guardar posteos.</div>}
            {!slug && (
              <div className="section-head" style={{ marginTop: 18 }}>
                <div className="seg" role="tablist" aria-label="Posteos"><button role="tab" aria-selected={tab === 'feed'} className={tab === 'feed' ? 'on' : ''} onClick={() => setTab('feed')}>Últimos posteos</button><button role="tab" aria-selected={tab === 'saved'} className={tab === 'saved' ? 'on' : ''} onClick={() => setTab('saved')}>Guardados</button></div>
                <button className="btn small ghost" onClick={q.reload}>Actualizar</button>
              </div>
            )}
            <ErrorBox error={q.error} />
            {q.loading && !q.data ? <Loading rows={6} /> : !posts.length ? (
              <Empty title={tab === 'saved' && !slug ? 'No tenés posteos guardados' : profileTeam ? 'El equipo todavía no publicó' : 'La comunidad todavía no tiene posteos'}>{tab === 'saved' && !slug ? 'Tocá la estrella en cualquier posteo para encontrarlo acá.' : showComposer ? 'Escribí el primero desde el formulario de arriba.' : 'Cuando los equipos publiquen, los vas a ver acá.'}</Empty>
            ) : (
              <div className="social-feed">
                {posts.map((post) => <SocialPost key={post.id} post={post} team={base.data.team[post.team_id]} session={session} me={me} liked={liked.has(post.id)} saved={favorites.has(post.id)} onChanged={q.reload} />)}
              </div>
            )}
          </main>
          <aside className="social-teams panel pad">
            <h2 className="h3" style={{ marginTop: 0 }}>Equipos</h2>
            <p className="faint">Entrá al perfil para ver todos sus posteos.</p>
            <nav aria-label="Perfiles de equipos">
              {activeTeams.map((team) => <Link key={team.id} to={`/comunidad/equipos/${team.slug}`} className={profileTeam?.id === team.id ? 'on' : ''} style={teamVars(team)}><LogoPlate team={team} small /><span>{team.name}</span></Link>)}
            </nav>
          </aside>
        </div>
      </div>
    </>
  );
}
