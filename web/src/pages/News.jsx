import { Link } from 'react-router-dom';
import { useBase, sortNews, newsDate } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtDate, teamVars } from '../lib/format';
import { Loading, ErrorBox, Empty, PageHead } from '../components/ui';
import NewsImage from '../components/NewsImage';

export default function News() {
  const base = useBase();
  const q = useQuery('news:list', async () =>
    supabase.from('news').select('id, slug, title, dek, image_url, team_id, published_at, created_at, sim_id, featured, ai_generated').eq('status', 'publicada').order('featured', { ascending: false }).order('created_at', { ascending: false }).limit(80).then(must).then((r) => sortNews(r).slice(0, 60)));
  const b = base.data;
  return (
    <>
      <PageHead title="Noticias" />
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <ErrorBox error={q.error} />
        {!q.data || !b ? <Loading rows={6} /> : !q.data.length ? (
          <Empty title="Todavía no hay noticias">Las publican los admins. Las que se redactan con IA pasan siempre por su revisión.</Empty>
        ) : (
          <div className="grid side">
            <Link to={`/noticias/${q.data[0].slug}`} className="news-lead reveal" style={teamVars(b.team[q.data[0].team_id])}>
              <div className="img"><NewsImage news={q.data[0]} team={b.team[q.data[0].team_id]} /></div>
              <div className="txt"><h2>{q.data[0].title}</h2>{q.data[0].dek && <p className="muted">{q.data[0].dek}</p>}<div className="news-meta">{fmtDate(newsDate(q.data[0]))}</div></div>
            </Link>
            <div>
              {q.data.slice(1).map((n) => (
                <Link key={n.id} to={`/noticias/${n.slug}`} className="news-item reveal">
                  <div className="img"><NewsImage news={n} team={b.team[n.team_id]} /></div>
                  <div>
                    <h3 className="h3">{n.title}</h3>
                    {n.dek && <p className="muted" style={{ margin: 0 }}>{n.dek}</p>}
                    <div className="news-meta">{fmtDate(newsDate(n))}{b.team[n.team_id] ? ` · ${b.team[n.team_id].name}` : ''}</div>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        )}
      </div>
    </>
  );
}
