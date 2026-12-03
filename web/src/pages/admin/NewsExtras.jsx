import { useState } from 'react';
import { ai } from '../../lib/ai';
import { useSaver, Field, upload } from './shared';

/** Varias imágenes por noticia: subir, pegar un enlace o buscar fotos de stock. La primera es la portada. */
export function ImagesInput({ value, onChange, query }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [q, setQ] = useState(query ?? '');
  const [found, setFound] = useState(null);
  const list = value ?? [];
  const add = (u) => { if (u && !list.includes(u)) onChange([...list, u]); };
  const move = (i) => { const a = [...list]; [a[0], a[i]] = [a[i], a[0]]; onChange(a); };

  const search = async () => {
    setBusy(true); setErr(null);
    try { setFound((await ai({ kind: 'stock_images', query: q })).images); } catch (e) { setErr(e.message); }
    setBusy(false);
  };

  return (
    <div className="field">
      <span className="lbl">Imágenes (la primera es la portada)</span>
      <div className="gallery" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))' }}>
        {list.map((u, i) => (
          <div key={u} style={{ position: 'relative' }}>
            <img src={u} alt="" style={{ aspectRatio: '4/3', objectFit: 'cover' }} />
            <span style={{ position: 'absolute', top: 4, right: 4, display: 'flex', gap: 4 }}>
              {i > 0 && <button type="button" className="btn small dark" onClick={() => move(i)}>Portada</button>}
              <button type="button" className="btn small dark" onClick={() => onChange(list.filter((x) => x !== u))} aria-label="Quitar imagen">×</button>
            </span>
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <label className="btn small dark" style={{ cursor: 'pointer' }}>
          {busy ? 'Subiendo…' : 'Subir imágenes'}
          <input type="file" accept="image/*" multiple className="sr-only" onChange={async (e) => {
            const files = [...e.target.files]; e.target.value = '';
            setBusy(true); setErr(null);
            try { const urls = []; for (const f of files) urls.push(await upload(f, 'news')); onChange([...list, ...urls.filter((u) => !list.includes(u))]); } catch (x) { setErr(x.message); }
            setBusy(false);
          }} />
        </label>
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://… enlace a una imagen" style={{ flex: 1, minWidth: 180 }} aria-label="Enlace a una imagen" />
        <button type="button" className="btn small" onClick={() => { add(url.trim()); setUrl(''); }} disabled={!url.trim()}>Agregar enlace</button>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar foto de stock (ej. formula 1 car rain)" style={{ flex: 1, minWidth: 180 }} aria-label="Buscar foto de stock" />
        <button type="button" className="btn small dark" onClick={search} disabled={busy || !q.trim()}>Buscar con IA / stock</button>
      </div>
      {err && <span className="hint" style={{ color: 'var(--red-ink)' }}>{err}</span>}
      {found && (
        <div className="gallery" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', marginTop: 6 }}>
          {!found.length && <span className="muted">Sin resultados.</span>}
          {found.map((f) => (
            <button type="button" key={f.url} onClick={() => add(f.url)} title={f.credit ?? ''} aria-label={`Agregar foto de ${f.credit ?? 'stock'}`}>
              <img src={f.thumb ?? f.url} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Pide una nota sobre un tema libre con la información que pasan los admins (opcionalmente con fotos de stock). */
export function TopicGenerator({ base, onDone }) {
  const [f, setF] = useState({ topic: '', info: '', team_id: '', stock: true });
  const s = useSaver();
  const go = async (e) => {
    e.preventDefault();
    const r = await s.run(() => ai({ kind: 'news_topic', topic: f.topic, info: f.info, team_id: f.team_id ? Number(f.team_id) : undefined, stock: f.stock }).then((data) => ({ data })),
      'Listo: la nota quedó en la cola para revisar.');
    if (r) { setF({ ...f, topic: '', info: '' }); onDone(); }
  };
  return (
    <form className="panel pad form" onSubmit={go}>
      <h2 className="h3">Nota sobre un tema, con tu información</h2>
      <p className="muted" style={{ marginTop: 0 }}>Contale a la IA de qué tiene que ser la nota y pasale los datos. Escribe sólo con lo que le des y con los datos de la página. Queda pendiente hasta que la apruebes.</p>
      <Field id="tt" label="Tema"><input id="tt" required minLength={4} value={f.topic} onChange={(e) => setF({ ...f, topic: e.target.value })} placeholder="Ej.: Inferno Diablo presenta su propio motor" /></Field>
      <Field id="ti" label="Información" hint="Datos, citas, números, lo que quieras que aparezca."><textarea id="ti" rows={6} required value={f.info} onChange={(e) => setF({ ...f, info: e.target.value })} /></Field>
      <div className="form-row">
        <Field id="tte" label="Equipo relacionado (opcional)">
          <select id="tte" value={f.team_id} onChange={(e) => setF({ ...f, team_id: e.target.value })}>
            <option value="">Ninguno</option>
            {base.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <label className="check" style={{ alignSelf: 'end' }}><input type="checkbox" checked={f.stock} onChange={(e) => setF({ ...f, stock: e.target.checked })} /> Buscar fotos de stock</label>
      </div>
      <div className="btn-row"><button className="btn" disabled={s.busy}>{s.busy ? 'Redactando…' : 'Generar nota'}</button></div>
      {s.msg}
    </form>
  );
}
