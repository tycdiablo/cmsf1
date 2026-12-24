import { useEffect, useState } from 'react';
import { img } from '../lib/img';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useBase } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { PageHead, Loading } from '../components/ui';
import MerchViewer, { MERCH_KINDS, MERCH_CREDITS } from '../components/MerchViewer';
import MerchEditor, { merchView } from '../components/MerchEditor';

const money = (n) => (n == null ? null : `$ ${Number(n).toLocaleString('es-AR')}`);

export default function Merch() {
  const { session, me, isAdmin } = useAuth();
  const base = useBase();
  const [teamF, setTeamF] = useState('');
  const [kindF, setKindF] = useState('');
  const [sel, setSel] = useState(null);
  const [editLiga, setEditLiga] = useState(false);
  const q = useQuery('merch-shop', async () => supabase.from('merch_items').select('*').eq('status', 'publicado').order('want_count', { ascending: false }).order('created_at', { ascending: false }).then(must), []);
  const wants = useQuery(session ? `merch-wants:${session.user.id}` : null, async () => supabase.from('merch_wants').select('item_id').eq('user_id', session.user.id).then(must).then((r) => new Set(r.map((x) => x.item_id))), [session?.user?.id]);
  const [busy, setBusy] = useState(false);
  const items = (q.data ?? []).filter((it) => (teamF === '' || String(it.team_id ?? 'liga') === teamF) && (kindF === '' || it.kind === kindF));
  useEffect(() => { if (!sel && items.length) setSel(items[0].id); }, [items.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (base.loading || q.loading) return <div className="wrap section"><Loading /></div>;
  const b = base.data;
  const cur = items.find((x) => x.id === sel) ?? items[0];
  const teamOf = (it) => (it.team_id != null ? b.team[it.team_id] : null);
  const toggleWant = async (it) => {
    if (!session) return;
    setBusy(true);
    const has = wants.data?.has(it.id);
    const r = has ? await supabase.from('merch_wants').delete().eq('item_id', it.id).eq('user_id', session.user.id) : await supabase.from('merch_wants').insert({ item_id: it.id });
    setBusy(false);
    if (!r.error) { wants.reload(); q.reload(); }
  };
  const teamsWith = [...new Set((q.data ?? []).map((x) => String(x.team_id ?? 'liga')))];
  const myTeam = me?.team_id && (me.role === 'jefe' || isAdmin) ? b.team[me.team_id] : null;

  return (
    <>
      <PageHead title="Tienda"><p className="lede">La ropa de los equipos de CM'S F1. Girala, mirala de cerca y marcá «Lo quiero» en lo que te gusta: así se sabe qué es lo más pedido.</p></PageHead>
      <div className="wrap section merch-page">
        <div className="row" style={{ gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
          <label>Equipo{' '}
            <select value={teamF} onChange={(e) => { setTeamF(e.target.value); setSel(null); }}>
              <option value="">Todos</option>
              {teamsWith.map((k) => <option key={k} value={k}>{k === 'liga' ? "CM'S F1 (la liga)" : b.team[k]?.name ?? k}</option>)}
            </select>
          </label>
          <label>Prenda{' '}
            <select value={kindF} onChange={(e) => { setKindF(e.target.value); setSel(null); }}>
              <option value="">Todas</option>
              {Object.entries(MERCH_KINDS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
            </select>
          </label>
          {myTeam && <Link className="btn small ghost" to="/mi-equipo#merch">Armar la ropa de {myTeam.name}</Link>}
          {isAdmin && <button type="button" className="btn small ghost" onClick={() => setEditLiga(!editLiga)}>{editLiga ? 'Cerrar' : "Ropa de la liga (admins)"}</button>}
        </div>
        {editLiga && isAdmin && <section className="panel pad" style={{ marginBottom: 16 }}><h2 className="h3" style={{ marginTop: 0 }}>Ropa de la liga</h2><MerchEditor teamId={null} /></section>}

        {!items.length ? <p className="muted">Todavía no hay productos publicados{teamF || kindF ? ' con ese filtro' : ''}.</p> : (
          <div className="merch-shop">
            {cur && (
              <section className="panel merch-hero" aria-labelledby="merch-cur">
                <MerchViewer item={merchView(cur, teamOf(cur))} height={420} />
                <div className="pad">
                  <h2 id="merch-cur" className="h3" style={{ margin: 0 }}>{cur.name}</h2>
                  <p className="muted" style={{ margin: '4px 0 10px' }}>{MERCH_KINDS[cur.kind]?.label} · {teamOf(cur)?.name ?? "CM'S F1"}{cur.price != null ? ` · ${money(cur.price)}` : ''}</p>
                  {session
                    ? <button type="button" className={'btn small' + (wants.data?.has(cur.id) ? '' : ' ghost')} disabled={busy} aria-pressed={!!wants.data?.has(cur.id)} onClick={() => toggleWant(cur)}>{wants.data?.has(cur.id) ? '♥ Lo quiero' : '♡ Lo quiero'} · {cur.want_count}</button>
                    : <p className="faint">♥ {cur.want_count} · <Link to="/cuenta">Entrá</Link> para marcar «Lo quiero».</p>}
                  <p className="faint" style={{ fontSize: '0.8rem', marginTop: 10 }}>Arrastrá para girarla; con la ruedita o dos dedos, zoom.</p>
                </div>
              </section>
            )}
            <ul className="merch-grid" aria-label="Productos">
              {items.map((it) => {
                const t = teamOf(it);
                return (
                  <li key={it.id}>
                    <button type="button" className={'merch-card' + (cur?.id === it.id ? ' on' : '')} aria-pressed={cur?.id === it.id} onClick={() => setSel(it.id)}>
                      <span className="merch-swatch big" style={{ background: `linear-gradient(135deg, ${it.color1} 62%, ${it.color2} 62%)` }} aria-hidden="true">
                        {t?.logo_url && <img src={img(t.logo_url, 160)} alt="" loading="lazy" />}
                      </span>
                      <span className="merch-card-txt"><strong>{it.name}</strong><small className="faint">{MERCH_KINDS[it.kind]?.label} · {t?.name ?? "CM'S F1"}</small><small>♥ {it.want_count}{it.price != null ? ` · ${money(it.price)}` : ''}</small></span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        <p className="faint" style={{ fontSize: '0.78rem', marginTop: 24 }}>
          Modelos 3D (CC BY 4.0, adaptados): {MERCH_CREDITS.map(([k, t, u], i) => <span key={k}>{i ? ' · ' : ''}{k}: <a href={u} target="_blank" rel="noreferrer">{t}</a></span>)}.
        </p>
      </div>
    </>
  );
}
