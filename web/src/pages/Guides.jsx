import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PageHead } from '../components/ui';
import { GUIDES, waToBlocks } from '../content/guides';

/** Una línea en formato WhatsApp → React (sólo *negrita*). */
function Line({ text }) {
  const parts = text.split(/(\*[^*\n]+\*)/g);
  return parts.map((p, i) => (p.startsWith('*') && p.endsWith('*') && p.length > 2 ? <strong key={i}>{p.slice(1, -1)}</strong> : p));
}

export default function Guides() {
  const { slug } = useParams();
  const g = GUIDES.find((x) => x.slug === slug) ?? GUIDES[0];
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(g.text); setCopied(true); setTimeout(() => setCopied(false), 2500); } catch { /* */ }
  };
  const [first, ...blocks] = waToBlocks(g.text);
  return (
    <>
      <PageHead title="Guías">
        <p className="lede">Qué es CM'S F1, por qué no se puede amañar y cómo se usa la página.</p>
      </PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <nav className="seg" aria-label="Guías" style={{ marginBottom: 20, flexWrap: 'wrap' }}>
          {GUIDES.map((x) => <Link key={x.slug} to={`/guias/${x.slug}`} className={x.slug === g.slug ? 'on' : ''} aria-current={x.slug === g.slug ? 'page' : undefined}>{x.short}</Link>)}
        </nav>
        <article className="prose guide">
          <h2 className="h2">{g.title}</h2>
          {blocks.map((lines, i) => {
            const bullets = lines.every((l) => l.startsWith('• '));
            if (bullets) return <ul key={i}>{lines.map((l, j) => <li key={j}><Line text={l.slice(2)} /></li>)}</ul>;
            const [head, ...rest] = lines;
            const isHead = /^\*[^*]+\*$/.test(head);
            return (
              <div key={i}>
                {isHead ? <h3 className="h3"><Line text={head.slice(1, -1)} /></h3> : <p><Line text={head} /></p>}
                {rest.length > 0 && (rest.every((l) => l.startsWith('• '))
                  ? <ul>{rest.map((l, j) => <li key={j}><Line text={l.slice(2)} /></li>)}</ul>
                  : rest.map((l, j) => <p key={j}><Line text={l} /></p>))}
              </div>
            );
          })}
          <div className="btn-row" style={{ marginTop: 24 }}>
            <button className="btn" onClick={copy}>{copied ? 'Copiado ✓' : 'Copiar para WhatsApp'}</button>
          </div>
        </article>
      </div>
    </>
  );
}
