import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useBase } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtDateTime, paragraphs, teamVars } from '../lib/format';
import { fileSize, openExpediente } from '../lib/expedientes';
import { Empty, ErrorBox, Loading, PageHead, Stripe } from '../components/ui';

export default function Expedientes() {
  const base = useBase();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('todas');
  const [opening, setOpening] = useState(null);
  const [msg, setMsg] = useState(null);
  const q = useQuery('expedientes:public', async () => {
    const docs = await supabase.from('expedientes').select('*').eq('status', 'publicado').order('created_at', { ascending: false }).then(must);
    const raceIds = [...new Set(docs.map((d) => d.race_id).filter(Boolean))];
    const races = raceIds.length ? await supabase.from('races').select('id, name, round').in('id', raceIds).then(must) : [];
    return { docs, races: Object.fromEntries(races.map((r) => [r.id, r])) };
  });
  const categories = useMemo(() => [...new Set((q.data?.docs ?? []).map((d) => d.category))].sort((a, b) => a.localeCompare(b, 'es')), [q.data]);

  const open = async (doc) => {
    setOpening(doc.id); setMsg(null);
    try { await openExpediente(doc); } catch (error) { setMsg(`No se pudo abrir el documento: ${error.message}`); }
    setOpening(null);
  };

  const docs = (q.data?.docs ?? []).filter((d) => {
    if (category !== 'todas' && d.category !== category) return false;
    const text = `${d.reference} ${d.title} ${d.summary ?? ''} ${d.body ?? ''}`.toLocaleLowerCase('es');
    return text.includes(search.trim().toLocaleLowerCase('es'));
  });

  return (
    <>
      <PageHead title="Expedientes"><p className="lede">Documentos oficiales cargados por los administradores: resoluciones, informes, antecedentes y comunicados.</p></PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <ErrorBox error={base.error || q.error} />
        {msg && <div className="msg err" role="alert">{msg}</div>}
        <div className="panel pad expediente-filters">
          <div className="form-row">
            <div className="field"><label htmlFor="exp-search">Buscar</label><input id="exp-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Número, título o contenido…" /></div>
            <div className="field"><label htmlFor="exp-category">Categoría</label><select id="exp-category" value={category} onChange={(e) => setCategory(e.target.value)}><option value="todas">Todas</option>{categories.map((c) => <option key={c} value={c}>{c}</option>)}</select></div>
          </div>
        </div>
        {!q.data || !base.data ? (q.error ? null : <div style={{ marginTop: 16 }}><Loading rows={6} /></div>) : !docs.length ? (
          <div style={{ marginTop: 16 }}><Empty title={q.data.docs.length ? 'No hay expedientes con esos filtros' : 'Todavía no hay expedientes publicados'}>{q.data.docs.length ? 'Probá con otra categoría o borrá la búsqueda.' : 'Cuando un admin publique el primero, va a aparecer acá.'}</Empty></div>
        ) : (
          <div className="expediente-list">
            <div className="section-head" style={{ marginTop: 24 }}><h2 className="h2">Documentos <span className="faint">({docs.length})</span></h2></div>
            {docs.map((d) => {
              const team = base.data.team[d.team_id];
              const driver = base.data.driver[d.driver_id];
              const race = q.data.races[d.race_id];
              return (
                <article key={d.id} className="panel pad expediente-card" style={teamVars(team)}>
                  <div className="expediente-head">
                    <div><p className="kicker" style={{ margin: 0 }}><span className="code">{d.reference}</span> <span className="tag">{d.category}</span></p><h2 className="h3">{d.title}</h2></div>
                    <span className="faint expediente-date">{fmtDateTime(d.created_at)}</span>
                  </div>
                  {(team || driver || race) && <p className="expediente-related">{team && <Link to={`/equipos/${team.slug}`}><Stripe team={team} />{team.name}</Link>}{driver && <Link to={`/pilotos/${driver.slug}`}>{driver.name}</Link>}{race && <Link to={`/carreras/${race.id}`}>F{race.round} · {race.name}</Link>}</p>}
                  {d.summary && <p className="expediente-summary">{d.summary}</p>}
                  {d.body && <details className="expediente-body"><summary>Leer el texto del expediente</summary><div className="prose">{paragraphs(d.body).map((p, i) => <p key={i}>{p}</p>)}</div></details>}
                  <div className="expediente-foot"><span className="faint">{d.file_name}{d.file_size ? ` · ${fileSize(d.file_size)}` : ''} · Cargó {d.created_by_name ?? 'Administración'}</span><button className="btn small" disabled={opening !== null} onClick={() => open(d)}>{opening === d.id ? 'Abriendo…' : 'Ver documento'}</button></div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
