import NewsImage from '../components/NewsImage';
import { img, isAiImage } from '../lib/img';
import { Link, useParams } from 'react-router-dom';
import { useBase, newsDate } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtDate, paragraphs, safeUrl, teamVars } from '../lib/format';
import { Loading, ErrorBox } from '../components/ui';
import NotFound from './NotFound';

export default function NewsDetail() {
  const { slug } = useParams();
  const base = useBase();
  const q = useQuery(`news:${slug}`, async () => supabase.from('news').select('*').eq('slug', slug).maybeSingle().then(must), [slug]);
  if (q.error) return <div className="wrap section"><ErrorBox error={q.error} /></div>;
  if (!q.data && q.loading) return <div className="wrap section"><Loading rows={6} /></div>;
  if (!q.data) return <NotFound />;
  const n = q.data;
  const team = base.data?.team[n.team_id];
  return (
    <article className="wrap section article">
      <p className="news-meta">
        <Link to="/noticias">Noticias</Link> · {fmtDate(newsDate(n), { year: 'numeric' })}
        {team && <> · <Link to={`/equipos/${team.slug}`}>{team.name}</Link></>}
        {n.status !== 'publicada' && <span className="tag red" style={{ marginLeft: 8 }}>{n.status}</span>}
      </p>
      <h1 className="h1" style={{ fontSize: 'clamp(1.8rem,5vw,3rem)' }}>{n.title}</h1>
      {n.dek && <p className="lede" style={{ fontSize: '1.25rem' }}>{n.dek}</p>}
      <div className="news-hero-img"><NewsImage news={n} team={team} /></div>
      {isAiImage(n.image_url) && <p className="ai-note">Imagen ilustrativa generada con IA.</p>}
      <div className="body prose">{paragraphs(n.body).map((p, i) => <p key={i}>{p}</p>)}</div>
      {(n.images ?? []).filter((u) => u !== n.image_url).length > 0 && (
        <div className="news-gallery" aria-label="Más imágenes de la nota">
          {n.images.filter((u) => u !== n.image_url && safeUrl(u)).map((u) => <a key={u} href={u} target="_blank" rel="noreferrer"><img src={img(u, 1200)} alt="" loading="lazy" /></a>)}
        </div>
      )}
      {n.ai_generated && <p className="ai-note">Redactada con IA y revisada por los admins antes de publicarse.</p>}
      {n.author_name && !n.ai_generated && <p className="faint">Por {n.author_name}</p>}
    </article>
  );
}
