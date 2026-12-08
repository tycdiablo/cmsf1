import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { fmtDateTime } from '../lib/format';
import { Loading, ErrorBox, PageHead, Stripe } from '../components/ui';

export const MARKET_STATUS = {
  libre: ['Libre', 'Sin equipo: puede firmar con cualquiera.'],
  transferible: ['Transferible', 'Su equipo lo deja ir si llega una buena oferta.'],
  negociando: ['Negociando', 'Hay conversaciones abiertas.'],
  rumor: ['Rumor', 'Se habla, pero no hay nada confirmado.'],
  fichado: ['Fichado', 'Ya firmó con un equipo nuevo.'],
  renovado: ['Renovado', 'Sigue en su equipo.'],
  retirado: ['Se retira', 'Deja la categoría.'],
};
const ORDER = ['negociando', 'transferible', 'libre', 'rumor', 'fichado', 'renovado', 'retirado'];
const money = (n) => (n == null || n === '' ? '—' : `$ ${Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 })} M`);
const empty = { driver_id: '', driver_name: '', current_team_id: '', target_team_id: '', interested_team_ids: [], status: 'rumor', value_m: '', salary_m: '', contract_until: '', notes: '', published: true, sort: 0 };

/** Formulario de los admins para agregar o editar un movimiento del mercado. */
function MarketForm({ b, row, onDone, onCancel }) {
  const [f, setF] = useState(() => (row ? {
    ...empty, ...row,
    driver_id: row.driver_id ?? '', current_team_id: row.current_team_id ?? '', target_team_id: row.target_team_id ?? '',
    value_m: row.value_m ?? '', salary_m: row.salary_m ?? '', contract_until: row.contract_until ?? '', notes: row.notes ?? '', driver_name: row.driver_name ?? '',
  } : empty));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const teams = b.teams.filter((t) => t.active && !t.merged_into).sort((x, y) => x.name.localeCompare(y.name, 'es'));
  const drivers = [...b.drivers].sort((x, y) => x.name.localeCompare(y.name, 'es'));
  const pickDriver = (id) => {
    const d = b.driver[Number(id)];
    setF((x) => ({ ...x, driver_id: id, current_team_id: x.current_team_id || (d?.team_id ?? '') }));
  };
  const toggleInterest = (id) => set('interested_team_ids', f.interested_team_ids.includes(id) ? f.interested_team_ids.filter((x) => x !== id) : [...f.interested_team_ids, id]);
  const save = async (e) => {
    e.preventDefault();
    if (!f.driver_id && f.driver_name.trim().length < 2) { setErr('Elegí un piloto o escribí el nombre de uno de afuera.'); return; }
    setBusy(true); setErr(null);
    const n = (v) => (v === '' || v == null ? null : Number(v));
    const data = {
      season_id: b.current?.id ?? null,
      driver_id: n(f.driver_id), driver_name: f.driver_id ? null : f.driver_name.trim(),
      current_team_id: n(f.current_team_id), target_team_id: n(f.target_team_id),
      interested_team_ids: f.interested_team_ids.map(Number),
      status: f.status, value_m: n(f.value_m), salary_m: n(f.salary_m),
      contract_until: f.contract_until.trim() || null, notes: f.notes.trim() || null,
      published: !!f.published, sort: Number(f.sort) || 0,
    };
    const { error } = row?.id ? await supabase.from('driver_market').update(data).eq('id', row.id) : await supabase.from('driver_market').insert(data);
    setBusy(false);
    if (error) setErr(error.message); else onDone();
  };
  const del = async () => {
    if (!row?.id || !confirm('¿Sacar este movimiento del mercado?')) return;
    setBusy(true);
    const { error } = await supabase.from('driver_market').delete().eq('id', row.id);
    setBusy(false);
    if (error) setErr(error.message); else onDone();
  };
  return (
    <form className="panel pad market-form" onSubmit={save}>
      <h3 className="h4">{row?.id ? 'Editar movimiento' : 'Agregar al mercado'}</h3>
      {err && <div className="msg err" role="status">{err}</div>}
      <div className="form-row">
        <div className="field"><label htmlFor="mk-d">Piloto</label>
          <select id="mk-d" value={f.driver_id} onChange={(e) => pickDriver(e.target.value)}>
            <option value="">— De afuera (escribí el nombre) —</option>
            {drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select></div>
        {!f.driver_id && <div className="field"><label htmlFor="mk-n">Nombre</label><input id="mk-n" maxLength={60} value={f.driver_name} onChange={(e) => set('driver_name', e.target.value)} placeholder="Ej.: Piloto nuevo" /></div>}
      </div>
      <div className="form-row">
        <div className="field"><label htmlFor="mk-s">Estado</label>
          <select id="mk-s" value={f.status} onChange={(e) => set('status', e.target.value)}>
            {ORDER.map((k) => <option key={k} value={k}>{MARKET_STATUS[k][0]}</option>)}
          </select></div>
        <div className="field"><label htmlFor="mk-c">Equipo actual</label>
          <select id="mk-c" value={f.current_team_id} onChange={(e) => set('current_team_id', e.target.value)}>
            <option value="">Sin equipo</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select></div>
        <div className="field"><label htmlFor="mk-t">Va a / firmó con</label>
          <select id="mk-t" value={f.target_team_id} onChange={(e) => set('target_team_id', e.target.value)}>
            <option value="">—</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select></div>
      </div>
      <fieldset className="market-teams"><legend>Equipos interesados</legend>
        {teams.map((t) => (
          <label key={t.id} className={'chip' + (f.interested_team_ids.includes(t.id) ? ' on' : '')}>
            <input type="checkbox" checked={f.interested_team_ids.includes(t.id)} onChange={() => toggleInterest(t.id)} />{t.name}
          </label>
        ))}
      </fieldset>
      <div className="form-row">
        <div className="field"><label htmlFor="mk-v">Cotización (millones)</label><input id="mk-v" type="number" min="0" step="0.1" value={f.value_m} onChange={(e) => set('value_m', e.target.value)} /></div>
        <div className="field"><label htmlFor="mk-w">Sueldo por temporada (millones)</label><input id="mk-w" type="number" min="0" step="0.1" value={f.salary_m} onChange={(e) => set('salary_m', e.target.value)} /></div>
        <div className="field"><label htmlFor="mk-u">Contrato hasta</label><input id="mk-u" maxLength={40} value={f.contract_until} onChange={(e) => set('contract_until', e.target.value)} placeholder="Ej.: fin de la Temporada 5" /></div>
      </div>
      <div className="field"><label htmlFor="mk-x">Notas</label><textarea id="mk-x" rows={2} maxLength={1000} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></div>
      <div className="form-row" style={{ alignItems: 'center' }}>
        <label className="check"><input type="checkbox" checked={!!f.published} onChange={(e) => set('published', e.target.checked)} /> Publicado (si no, sólo lo ven los admins)</label>
        <div className="field" style={{ maxWidth: 140 }}><label htmlFor="mk-o">Orden</label><input id="mk-o" type="number" value={f.sort} onChange={(e) => set('sort', e.target.value)} /></div>
      </div>
      <div className="btn-row">
        <button className="btn" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>
        <button type="button" className="btn ghost" onClick={onCancel}>Cancelar</button>
        {row?.id && <button type="button" className="btn ghost" disabled={busy} onClick={del}>Sacar del mercado</button>}
      </div>
    </form>
  );
}

/**
 * Mercado de pilotos: libres, transferibles, negociaciones, rumores y fichajes. Lo ve todo el mundo; los admins lo editan
 * acá mismo (y desde Admin → Mercado de pilotos).
 */
export default function Market({ adminView = false }) {
  const { me } = useAuth();
  const base = useBase();
  const isAdmin = me?.role === 'admin';
  const [filter, setFilter] = useState('todos');
  const [edit, setEdit] = useState(null); // null, 'new' o una fila
  const q = useQuery('market', async () => supabase.from('driver_market').select('*').order('sort').order('updated_at', { ascending: false }).then(must));
  const rows = useMemo(() => (q.data ?? []).filter((r) => filter === 'todos' || r.status === filter)
    .sort((a, c) => ORDER.indexOf(a.status) - ORDER.indexOf(c.status) || a.sort - c.sort), [q.data, filter]);

  if (base.error || q.error) return <div className="wrap section"><ErrorBox error={base.error || q.error} /></div>;
  if (!base.data || q.loading) return <div className="wrap section"><Loading rows={6} /></div>;
  const b = base.data;
  const season = b.current;
  const team = (id) => (id ? teamIn(b.team[id], season?.number) ?? b.team[id] : null);
  const done = () => { setEdit(null); q.reload(); };

  const body = (
    <>
      {isAdmin && !edit && <p style={{ margin: '0 0 12px' }}><button className="btn" onClick={() => setEdit('new')}>Agregar al mercado</button></p>}
      {isAdmin && edit && <MarketForm b={b} row={edit === 'new' ? null : edit} onDone={done} onCancel={() => setEdit(null)} />}
      <div className="seg" role="group" aria-label="Filtrar por estado" style={{ margin: '12px 0', flexWrap: 'wrap' }}>
        {[['todos', 'Todos'], ...ORDER.map((k) => [k, MARKET_STATUS[k][0]])].map(([k, l]) => {
          const n = k === 'todos' ? (q.data ?? []).length : (q.data ?? []).filter((r) => r.status === k).length;
          if (k !== 'todos' && !n) return null;
          return <button key={k} type="button" className={filter === k ? 'on' : ''} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l} ({n})</button>;
        })}
      </div>
      {!rows.length ? <p className="muted">{(q.data ?? []).length ? 'No hay movimientos con ese estado.' : 'Todavía no hay movimientos en el mercado.'}</p> : (
        <ul className="market-list">
          {rows.map((r) => {
            const d = r.driver_id ? b.driver[r.driver_id] : null;
            const cur = team(r.current_team_id), tgt = team(r.target_team_id);
            const [label, help] = MARKET_STATUS[r.status] ?? [r.status, ''];
            return (
              <li key={r.id} className={'panel pad market-card st-' + r.status + (r.published ? '' : ' unpublished')}>
                <div className="market-head">
                  <div>
                    <strong className="market-name">{d ? <Link to={`/pilotos/${d.slug}`}>{d.name}</Link> : r.driver_name}</strong>
                    {d?.rating != null && <span className="faint" style={{ marginLeft: 6 }}>· valoración {d.rating}</span>}
                    <div className="market-move">
                      {cur ? <><Stripe team={cur} /> {cur.name}</> : <span className="faint">Sin equipo</span>}
                      {tgt && <> <span aria-hidden="true">→</span> <Stripe team={tgt} /> <b>{tgt.name}</b></>}
                    </div>
                  </div>
                  <span className={'tag market-tag'} title={help}>{label}</span>
                </div>
                {r.interested_team_ids?.length > 0 && (
                  <p className="market-int"><span className="faint">Interesados:</span> {r.interested_team_ids.map((id) => team(id)).filter(Boolean).map((t) => <span key={t.id} className="market-team"><Stripe team={t} /> {t.name}</span>)}</p>
                )}
                <dl className="market-facts">
                  <div><dt>Cotización</dt><dd>{money(r.value_m)}</dd></div>
                  <div><dt>Sueldo</dt><dd>{money(r.salary_m)}</dd></div>
                  <div><dt>Contrato</dt><dd>{r.contract_until || '—'}</dd></div>
                </dl>
                {r.notes && <p style={{ margin: '6px 0 0' }}>{r.notes}</p>}
                <p className="faint" style={{ margin: '6px 0 0', fontSize: '0.78rem' }}>
                  Actualizado {fmtDateTime(r.updated_at)}{isAdmin && r.updated_by_name ? ` por ${r.updated_by_name}` : ''}{!r.published && ' · sin publicar'}
                </p>
                {isAdmin && <button type="button" className="btn small ghost" style={{ marginTop: 8 }} onClick={() => setEdit(r)}>Editar</button>}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );

  if (adminView) return <section><h2 className="h2" style={{ marginTop: 0 }}>Mercado de pilotos</h2><p className="muted">Lo que publiques acá se ve en <Link to="/mercado">/mercado</Link>. Cada cambio queda en el registro público.</p>{body}</section>;
  return (
    <>
      <PageHead title="Mercado de pilotos">
        <p className="lede">Pilotos libres, transferibles, negociaciones, rumores y fichajes{season ? ` · ${season.name}` : ''}.</p>
      </PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>{body}</div>
    </>
  );
}
