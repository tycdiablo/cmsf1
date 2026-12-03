import { useBase } from '../lib/data';
import { Loading, ErrorBox, PageHead, Empty } from '../components/ui';
import { useAuth } from '../lib/auth';
import { Link } from 'react-router-dom';
import SeasonPicker, { useSeasonParam } from '../components/SeasonPicker';

/** Markdown mínimo: "## título", "- ítem", "**negrita**" y párrafos. Sin HTML crudo. */
function inline(text) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : part);
}

export function RulesText({ text }) {
  const blocks = [];
  let list = null;
  for (const raw of (text ?? '').split('\n')) {
    const line = raw.trim();
    const item = line.match(/^[-*•]\s+(.*)/);
    if (item) { (list ??= []).push(item[1]); continue; }
    if (list) { blocks.push({ t: 'ul', items: list }); list = null; }
    if (!line) continue;
    const h = line.match(/^#{1,3}\s+(.*)/);
    blocks.push(h ? { t: 'h', text: h[1] } : { t: 'p', text: line });
  }
  if (list) blocks.push({ t: 'ul', items: list });
  return (
    <div className="rules">
      {blocks.map((b, i) => b.t === 'h' ? <h2 key={i}>{b.text}</h2>
        : b.t === 'ul' ? <ul key={i}>{b.items.map((x, j) => <li key={j}>{inline(x)}</li>)}</ul>
        : <p key={i}>{inline(b.text)}</p>)}
    </div>
  );
}

export default function Rules() {
  const base = useBase();
  const [sid, setSid] = useSeasonParam(base.data);
  const { isAdmin } = useAuth();
  if (base.error) return <div className="wrap section"><ErrorBox error={base.error} /></div>;
  if (!base.data) return <div className="wrap section"><Loading rows={6} /></div>;
  const season = base.data.season[sid];

  return (
    <>
      <PageHead title="Reglamento">
        <SeasonPicker base={base.data} value={sid} onChange={setSid} />
      </PageHead>
      <div className="wrap section" style={{ paddingTop: 24 }}>
        {season?.rules ? <RulesText text={season.rules} /> : <Empty title="Sin reglamento cargado">Esta temporada no tiene un reglamento escrito en la web.</Empty>}
        {isAdmin && <p style={{ marginTop: 28 }}><Link className="btn ghost small" to="/admin/reglamento">Editar reglamento</Link></p>}
      </div>
    </>
  );
}
