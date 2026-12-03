import { Link, useParams } from 'react-router-dom';
import { useBase } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtDate, paragraphs, teamVars } from '../lib/format';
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
        <Link to="/noticias">Noticias</Link> · {fmtDate(n.published_at, { year: 'numeric' })}
        {team && <> · <Link to={`/equipos/${team.slug}`}>{team.name}</Link></>}
        {n.status !== 'publicada' && <span className="tag red" style={{ marginLeft: 8 }}>{n.status}</span>}
      </p>
      <h1 className="display h2" style={{ fontSize: 'clamp(2rem,6vw,3.4rem)' }}>{n.title}</h1>
      {n.dek && <p className="lede" style={{ fontSize: '1.25rem' }}>{n.dek}</p>}
      {n.image_url ? <img src={n.image_url} alt="" style={{ margin: '20px 0', width: '100%' }} />
        : <div style={{ ...teamVars(team), aspectRatio: '16/6', margin: '20px 0' }}><div className="ph-img" /></div>}
      <div className="body prose">{paragraphs(n.body).map((p, i) => <p key={i}>{p}</p>)}</div>
      {n.ai_generated && <p className="ai-note">Redactada con IA y revisada por los admins antes de publicarse.</p>}
      {n.author_name && !n.ai_generated && <p className="faint">Por {n.author_name}</p>}
    </article>
  );
}
