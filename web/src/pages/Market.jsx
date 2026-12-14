import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { fmtDateTime } from '../lib/format';
import { Loading, ErrorBox, PageHead, Stripe } from '../components/ui';
import Countdown from '../components/Countdown';
import SillySeason from '../components/SillySeason';

export const MARKET_STATUS = {
  libre: ['Libre', 'Sin equipo: sale a subasta.'],
  transferible: ['Transferible', 'Su equipo lo deja ir si llega una buena oferta.'],
  negociando: ['Negociando', 'Hay conversaciones abiertas.'],
  rumor: ['Rumor', 'Se habla, pero no hay nada confirmado.'],
  fichado: ['Fichado', 'Ya firmó con un equipo nuevo.'],
  renovado: ['Renovado', 'Sigue en su equipo.'],
  retirado: ['Se retira', 'Deja la categoría.'],
};
const ORDER = ['libre', 'negociando', 'transferible', 'rumor', 'fichado', 'renovado', 'retirado'];
const ROLE = { titular: 'Titular', reserva: 'Reserva', probador: 'Probador' };
export const MOOD = { 1: ['😞', 'Muy disconforme'], 2: ['🙁', 'Disconforme'], 3: ['😐', 'Neutral'], 4: ['🙂', 'Contento'], 5: ['😄', 'Feliz'] };
const money = (n) => (n == null || n === '' ? null : `$ ${Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 })} M`);
const minPrice = (rating) => Math.round(((Math.max(1, Number(rating) || 60) ** 2) / 1000) * 10) / 10;
const toLocalInput = (iso) => (iso ? new Date(new Date(iso).getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '');

const empty = { driver_id: '', driver_name: '', current_team_id: '', target_team_id: '', interested_team_ids: [], status: 'rumor', notes: '', published: true, sort: 0,
  min_price_m: '', auction: false, auction_starts_at: '', auction_ends_at: '', asking_price_m: '', release_clause_m: '', contract_until: '', contract_option: '', contract_role: '' };

/** Formulario de los admins para cargar o editar un piloto en el mercado. */
function MarketForm({ b, row, onDone, onCancel }) {
  const [f, setF] = useState(() => {
    if (!row) return empty;
    const s = (v) => (v == null ? '' : v);
    return { ...empty, ...Object.fromEntries(Object.entries(row).map(([k, v]) => [k, Array.isArray(v) ? v : s(v)])),
      auction: !!row.auction_state, auction_starts_at: toLocalInput(row.auction_starts_at), auction_ends_at: toLocalInput(row.auction_ends_at), published: row.published };
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const teams = b.teams.filter((t) => t.active && !t.merged_into).sort((x, y) => x.name.localeCompare(y.name, 'es'));
  const drivers = [...b.drivers].sort((x, y) => x.name.localeCompare(y.name, 'es'));
  const rating = f.driver_id ? b.driver[Number(f.driver_id)]?.rating : null;
  const pickDriver = (id) => {
    const d = b.driver[Number(id)];
    setF((x) => ({ ...x, driver_id: id, current_team_id: x.current_team_id || (d?.team_id ?? ''), min_price_m: x.min_price_m || (d ? minPrice(d.rating) : '') }));
  };
  const toggleInterest = (id) => set('interested_team_ids', f.interested_team_ids.includes(id) ? f.interested_team_ids.filter((x) => x !== id) : [...f.interested_team_ids, id]);
  const save = async (e) => {
    e.preventDefault();
    if (!f.driver_id && String(f.driver_name).trim().length < 2) { setErr('Elegí un piloto o escribí el nombre de uno de afuera.'); return; }
    if (f.auction && f.current_team_id) { setErr('La subasta es para pilotos sin equipo: sacale el equipo actual o no abras subasta.'); return; }
    setBusy(true); setErr(null);
    const n = (v) => (v === '' || v == null ? null : Number(v));
    const t = (v) => (String(v ?? '').trim() || null);
    const data = {
      season_id: row?.season_id ?? b.current?.id ?? null,
      driver_id: n(f.driver_id), driver_name: f.driver_id ? null : String(f.driver_name).trim(),
      current_team_id: n(f.current_team_id), target_team_id: n(f.target_team_id),
      interested_team_ids: f.interested_team_ids.map(Number), status: f.status,
      notes: t(f.notes), published: !!f.published, sort: Number(f.sort) || 0,
      min_price_m: n(f.min_price_m), auction_starts_at: f.auction && f.auction_starts_at ? new Date(f.auction_starts_at).toISOString() : null, auction_ends_at: f.auction && f.auction_ends_at ? new Date(f.auction_ends_at).toISOString() : null,
      auction_state: f.auction ? (row?.auction_state ?? 'abierta') : null,
      asking_price_m: n(f.asking_price_m), release_clause_m: n(f.release_clause_m),
      contract_until: t(f.contract_until), contract_option: t(f.contract_option), contract_role: t(f.contract_role),
    };
    const { error } = row?.id ? await supabase.from('driver_market').update(data).eq('id', row.id) : await supabase.from('driver_market').insert(data);
    setBusy(false);
    if (error) setErr(error.message); else onDone();
  };
  const del = async () => {
    if (!row?.id || !confirm('¿Sacar este piloto del mercado? Se borran también sus ofertas.')) return;
    setBusy(true);
    const { error } = await supabase.from('driver_market').delete().eq('id', row.id);
    setBusy(false);
    if (error) setErr(error.message); else onDone();
  };
  const free = !f.current_team_id;
  return (
    <form className="panel pad market-form" onSubmit={save}>
      <h3 className="h4">{row?.id ? 'Editar' : 'Cargar un piloto al mercado'}</h3>
      {err && <div className="msg err" role="status">{err}</div>}
      <div className="form-row">
        <div className="field"><label htmlFor="mk-d">Piloto</label>
          <select id="mk-d" value={f.driver_id} onChange={(e) => pickDriver(e.target.value)}>
            <option value="">— De afuera (escribí el nombre) —</option>
            {drivers.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.rating})</option>)}
          </select></div>
        {!f.driver_id && <div className="field"><label htmlFor="mk-n">Nombre</label><input id="mk-n" maxLength={60} value={f.driver_name} onChange={(e) => set('driver_name', e.target.value)} /></div>}
        <div className="field"><label htmlFor="mk-c">Equipo actual</label>
          <select id="mk-c" value={f.current_team_id} onChange={(e) => set('current_team_id', e.target.value)}>
            <option value="">Sin equipo (sale a subasta)</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select></div>
        <div className="field"><label htmlFor="mk-s">Estado</label>
          <select id="mk-s" value={f.status} onChange={(e) => set('status', e.target.value)}>
            {ORDER.map((k) => <option key={k} value={k}>{MARKET_STATUS[k][0]}</option>)}
          </select></div>
      </div>

      {free ? (
        <fieldset className="market-box"><legend>Subasta</legend>
          <label className="check"><input type="checkbox" checked={f.auction} onChange={(e) => set('auction', e.target.checked)} disabled={row?.auction_state === 'adjudicada'} /> Abrir subasta para los jefes de equipo</label>
          <div className="form-row">
            <div className="field"><label htmlFor="mk-min">Precio mínimo (millones)</label>
              <input id="mk-min" type="number" min="0" step="0.1" value={f.min_price_m} onChange={(e) => set('min_price_m', e.target.value)} />
              {rating != null && <span className="hint">Sugerido por su valoración ({rating}): $ {minPrice(rating)} M</span>}</div>
            <div className="field"><label htmlFor="mk-start">Abre</label><input id="mk-start" type="datetime-local" value={f.auction_starts_at} onChange={(e) => set('auction_starts_at', e.target.value)} />
              <span className="hint">Vacío: ya se puede ofertar.</span></div>
            <div className="field"><label htmlFor="mk-end">Cierra</label><input id="mk-end" type="datetime-local" value={f.auction_ends_at} onChange={(e) => set('auction_ends_at', e.target.value)} />
              <span className="hint">Vacío: sigue abierta hasta que la cierre un admin.</span></div>
          </div>
        </fieldset>
      ) : (
        <fieldset className="market-box"><legend>Precio y contrato (también lo puede cargar su jefe)</legend>
          <div className="form-row">
            <div className="field"><label htmlFor="mk-ask">Precio pedido (millones)</label><input id="mk-ask" type="number" min="0" step="0.1" value={f.asking_price_m} onChange={(e) => set('asking_price_m', e.target.value)} /></div>
            <div className="field"><label htmlFor="mk-cl">Cláusula de salida (millones)</label><input id="mk-cl" type="number" min="0" step="0.1" value={f.release_clause_m} onChange={(e) => set('release_clause_m', e.target.value)} /></div>
          </div>
          <div className="form-row">
            <div className="field"><label htmlFor="mk-u">Contrato hasta</label><input id="mk-u" maxLength={40} value={f.contract_until} onChange={(e) => set('contract_until', e.target.value)} placeholder="Ej.: fin de la Temporada 5" /></div>
            <div className="field"><label htmlFor="mk-o">Opción</label><input id="mk-o" maxLength={60} value={f.contract_option} onChange={(e) => set('contract_option', e.target.value)} placeholder="Ej.: +1 temporada a favor del equipo" /></div>
            <div className="field"><label htmlFor="mk-r">Rol</label>
              <select id="mk-r" value={f.contract_role} onChange={(e) => set('contract_role', e.target.value)}><option value="">—</option>{Object.entries(ROLE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
          </div>
        </fieldset>
      )}

      <div className="field"><label htmlFor="mk-t">Va a / firmó con</label>
        <select id="mk-t" value={f.target_team_id} onChange={(e) => set('target_team_id', e.target.value)}>
          <option value="">—</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select></div>
      <fieldset className="market-teams"><legend>Equipos interesados</legend>
        {teams.map((t) => (
          <label key={t.id} className={'chip' + (f.interested_team_ids.includes(t.id) ? ' on' : '')}>
            <input type="checkbox" checked={f.interested_team_ids.includes(t.id)} onChange={() => toggleInterest(t.id)} />{t.name}
          </label>
        ))}
      </fieldset>
      <div className="field"><label htmlFor="mk-x">Notas</label><textarea id="mk-x" rows={2} maxLength={1000} value={f.notes} onChange={(e) => set('notes', e.target.value)} /></div>
      <div className="form-row" style={{ alignItems: 'center' }}>
        <label className="check"><input type="checkbox" checked={!!f.published} onChange={(e) => set('published', e.target.checked)} /> Publicado (si no, sólo lo ven los admins)</label>
        <div className="field" style={{ maxWidth: 140 }}><label htmlFor="mk-so">Orden</label><input id="mk-so" type="number" value={f.sort} onChange={(e) => set('sort', e.target.value)} /></div>
      </div>
      <div className="btn-row">
        <button className="btn" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</button>
        <button type="button" className="btn ghost" onClick={onCancel}>Cancelar</button>
        {row?.id && <button type="button" className="btn ghost" disabled={busy} onClick={del}>Sacar del mercado</button>}
      </div>
    </form>
  );
}

/** El jefe del equipo actual pone el precio y los datos públicos del contrato de su piloto. */
function PriceForm({ r, onDone }) {
  const [f, setF] = useState({ price: r.asking_price_m ?? '', clause: r.release_clause_m ?? '', until: r.contract_until ?? '', option: r.contract_option ?? '', role: r.contract_role ?? '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const n = (v) => (v === '' || v == null ? null : Number(v));
  const save = async (e) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('set_market_price', { p_market: r.id, p_price: n(f.price), p_clause: n(f.clause), p_until: f.until, p_option: f.option, p_role: f.role || null });
    setBusy(false);
    if (error) setMsg({ err: true, t: error.message }); else { setMsg({ t: 'Guardado.' }); onDone(); }
  };
  return (
    <form className="market-mini" onSubmit={save}>
      <div className="form-row">
        <div className="field"><label htmlFor={`pp${r.id}`}>Precio pedido (millones)</label><input id={`pp${r.id}`} type="number" min="0" step="0.1" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} placeholder="Vacío: no disponible" /></div>
        <div className="field"><label htmlFor={`pc${r.id}`}>Cláusula de salida</label><input id={`pc${r.id}`} type="number" min="0" step="0.1" value={f.clause} onChange={(e) => setF({ ...f, clause: e.target.value })} /></div>
      </div>
      <div className="form-row">
        <div className="field"><label htmlFor={`pu${r.id}`}>Contrato hasta</label><input id={`pu${r.id}`} maxLength={40} value={f.until} onChange={(e) => setF({ ...f, until: e.target.value })} /></div>
        <div className="field"><label htmlFor={`po${r.id}`}>Opción</label><input id={`po${r.id}`} maxLength={60} value={f.option} onChange={(e) => setF({ ...f, option: e.target.value })} /></div>
        <div className="field"><label htmlFor={`pr${r.id}`}>Rol</label><select id={`pr${r.id}`} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="">—</option>{Object.entries(ROLE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
      </div>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      <button className="btn small" disabled={busy}>Guardar precio y contrato</button>
    </form>
  );
}

/** Ofertar en una subasta (jefes). */
function BidForm({ r, best, onDone }) {
  const floor = best != null ? Number(best) + 0.5 : Number(r.min_price_m ?? 0);
  const [amount, setAmount] = useState(String(floor));
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const go = async (e) => {
    e.preventDefault();
    if (!confirm(`¿Ofertar $ ${amount} M por este piloto? Si ganás la subasta, se le cobra a tu equipo.`)) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('place_bid', { p_market: r.id, p_amount: Number(amount) });
    setBusy(false);
    if (error) setMsg({ err: true, t: error.message }); else { setMsg({ t: 'Oferta enviada.' }); onDone(); }
  };
  return (
    <form className="market-bid" onSubmit={go}>
      <label htmlFor={`bid${r.id}`} className="sr-only">Oferta en millones</label>
      <span>$</span><input id={`bid${r.id}`} type="number" min={floor} step="0.5" value={amount} onChange={(e) => setAmount(e.target.value)} /><span>M</span>
      <button className="btn small" disabled={busy}>{busy ? 'Enviando…' : 'Ofertar'}</button>
      {msg && <span className={msg.err ? 'msg err' : 'faint'} role="status" style={{ flexBasis: '100%' }}>{msg.t}</span>}
    </form>
  );
}

/**
 * Mercado de pilotos.
 *  · Sin equipo: subasta entre los jefes (precio mínimo según la valoración); los admins la cierran y adjudican.
 *  · Con equipo: precio que pone su jefe (si no lo pone: "precio no disponible") y datos públicos del contrato.
 *  · Felicidad del piloto en su equipo: sólo si la carga el piloto desde su cuenta.
 */
export default function Market({ adminView = false }) {
  const { me } = useAuth();
  const base = useBase();
  const isAdmin = me?.role === 'admin';
  const myTeam = ['jefe', 'admin'].includes(me?.role) ? me?.team_id : null;
  const [filter, setFilter] = useState('todos');
  const [edit, setEdit] = useState(null);
  const [pricing, setPricing] = useState(null);
  const [showBids, setShowBids] = useState({});
  const [msg, setMsg] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const q = useQuery('market', async () => {
    const [rows, bids, moods] = await Promise.all([
      supabase.from('driver_market').select('*').order('sort').order('updated_at', { ascending: false }).then(must),
      supabase.from('market_bids').select('*').order('amount_m', { ascending: false }).then(must).catch(() => []),
      supabase.from('driver_mood').select('*').then(must).catch(() => []),
    ]);
    return { rows, bids, moods: Object.fromEntries(moods.map((m) => [m.driver_id, m])) };
  });
  // Pilotos retirados: no salen en el mercado público (el admin los sigue viendo). Ojo: los pilotos LIBRES también
  // figuran como inactivos (no tienen equipo), así que esos se muestran siempre; si no, el mercado quedaba vacío.
  const visible = useMemo(() => {
    const retired = new Set((base.data?.drivers ?? []).filter((d) => !d.active).map((d) => d.id));
    return (q.data?.rows ?? []).filter((r) => adminView || r.status === 'libre' || r.auction_state || !retired.has(r.driver_id));
  }, [q.data, base.data, adminView]);
  const rows = useMemo(() => visible.filter((r) => filter === 'todos' || (filter === 'subastas' ? r.auction_state === 'abierta' : r.status === filter))
    .sort((a, c) => (c.auction_state === 'abierta') - (a.auction_state === 'abierta') || ORDER.indexOf(a.status) - ORDER.indexOf(c.status) || a.sort - c.sort), [visible, filter]);

  // Apertura del mercado: la primera subasta que todavía no abrió
  const openAt = useMemo(() => {
    const t = (q.data?.rows ?? []).filter((r) => r.auction_state === 'abierta' && r.auction_starts_at).map((r) => new Date(r.auction_starts_at).getTime()).filter((x) => x > now);
    return t.length ? Math.min(...t) : null;
  }, [q.data, now]);
  useEffect(() => {
    if (!openAt) return undefined;
    const id = setTimeout(() => setNow(Date.now()), Math.min(2147483000, openAt - Date.now() + 500));
    return () => clearTimeout(id);
  }, [openAt]);

  if (base.error || q.error) return <div className="wrap section"><ErrorBox error={base.error || q.error} /></div>;
  if (!base.data || q.loading) return <div className="wrap section"><Loading rows={6} /></div>;
  const b = base.data;
  const season = b.current;
  const team = (id) => (id ? teamIn(b.team[id], season?.number) ?? b.team[id] : null);
  const reload = () => { setEdit(null); setPricing(null); q.reload(); };
  const bidsOf = (id) => (q.data.bids ?? []).filter((x) => x.market_id === id);

  const close = async (r) => {
    const top = bidsOf(r.id)[0];
    const charge = top && confirm(`Gana ${team(top.team_id)?.name} con $ ${top.amount_m} M.\n\n¿Creamos también el cobro a ese equipo? (lo aprueba el otro admin en Sanciones y cobros)`);
    if (!top && !confirm('No hubo ofertas: la subasta queda desierta. ¿Cerrarla?')) return;
    setMsg(null);
    let chargeId = null;
    if (charge) {
      const name = r.driver_id ? b.driver[r.driver_id]?.name : r.driver_name;
      const { data, error } = await supabase.rpc('propose_charge', { p_season: r.season_id ?? season?.id, p_from: top.team_id, p_to: null, p_amount: Math.round(Number(top.amount_m) * 1e6), p_reason: `Fichaje de ${name} (subasta del mercado de pilotos)` });
      if (error) { setMsg({ err: true, t: `No se pudo crear el cobro: ${error.message}` }); return; }
      chargeId = data;
    }
    const { error } = await supabase.rpc('close_auction', { p_market: r.id, p_charge: chargeId });
    setMsg(error ? { err: true, t: error.message } : { t: top ? `Subasta adjudicada a ${team(top.team_id)?.name}${chargeId ? ` (cobro #${chargeId} para aprobar)` : ''}. Acordate de pasarlo al equipo en Admin → Pilotos.` : 'Subasta desierta.' });
    q.reload();
  };

  const counts = (k) => (k === 'todos' ? visible.length : k === 'subastas' ? visible.filter((r) => r.auction_state === 'abierta').length : visible.filter((r) => r.status === k).length);
  const body = (
    <>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      {openAt && (
        <div className="soon market-soon" style={{ marginBottom: 20 }}>
          <p className="kicker" style={{ margin: '0 0 8px' }}>El mercado de pilotos abre en</p>
          <Countdown to={new Date(openAt).toISOString()} />
          <p style={{ marginTop: 14, color: '#c9c9d6' }}>
            {fmtDateTime(new Date(openAt).toISOString())} · {q.data.rows.filter((r) => r.auction_state === 'abierta').length} pilotos libres salen a subasta entre los jefes de equipo.
            {isAdmin ? ' (Los admins ya ven la lista; el resto la ve cuando abre.)' : ''}
          </p>
        </div>
      )}
      {isAdmin && !edit && <p style={{ margin: '0 0 12px' }}><button className="btn" onClick={() => setEdit('new')}>Cargar un piloto al mercado</button></p>}
      {isAdmin && edit && <MarketForm b={b} row={edit === 'new' ? null : edit} onDone={reload} onCancel={() => setEdit(null)} />}
      {!(openAt && !isAdmin) && <div className="seg" role="group" aria-label="Filtrar" style={{ margin: '12px 0', flexWrap: 'wrap' }}>
        {[['todos', 'Todos'], ['subastas', 'Subastas abiertas'], ...ORDER.map((k) => [k, MARKET_STATUS[k][0]])].map(([k, l]) => {
          const n = counts(k);
          if (k !== 'todos' && !n) return null;
          return <button key={k} type="button" className={filter === k ? 'on' : ''} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l} ({n})</button>;
        })}
      </div>}
      {openAt && !isAdmin ? null : !rows.length ? <p className="muted">{visible.length ? 'No hay pilotos con ese filtro.' : 'Todavía no hay pilotos en el mercado.'}</p> : (
        <ul className="market-list">
          {rows.map((r) => {
            const d = r.driver_id ? b.driver[r.driver_id] : null;
            const cur = team(r.current_team_id), tgt = team(r.target_team_id);
            const [label, help] = MARKET_STATUS[r.status] ?? [r.status, ''];
            const bids = bidsOf(r.id);
            const best = bids[0];
            const notYet = r.auction_state === 'abierta' && r.auction_starts_at && new Date(r.auction_starts_at).getTime() > now;
            const open = r.auction_state === 'abierta' && !notYet && (!r.auction_ends_at || new Date(r.auction_ends_at) > Date.now());
            const ended = r.auction_state === 'abierta' && !open && !notYet;
            const mood = d ? q.data.moods[d.id] : null;
            const canPrice = !!cur && myTeam === r.current_team_id;
            return (
              <li key={r.id} className={'panel pad market-card st-' + r.status + (r.published ? '' : ' unpublished') + (r.auction_state === 'abierta' ? ' auction' : '')}>
                <div className="market-head">
                  <div>
                    <strong className="market-name">{d ? <Link to={`/pilotos/${d.slug}`}>{d.name}</Link> : r.driver_name}</strong>
                    {d?.rating != null && <span className="faint" style={{ marginLeft: 6 }}>· valoración {d.rating}</span>}
                    <div className="market-move">
                      {cur ? <><Stripe team={cur} /> {cur.name}</> : <span className="faint">Sin equipo</span>}
                      {tgt && <> <span aria-hidden="true">→</span> <Stripe team={tgt} /> <b>{tgt.name}</b></>}
                    </div>
                  </div>
                  <span className="tag market-tag" title={help}>{r.auction_state === 'abierta' ? (notYet ? 'Sale a subasta' : open ? 'En subasta' : 'Subasta terminada') : label}</span>
                </div>

                {r.auction_state ? (
                  <div className="market-auction">
                    <dl className="market-facts">
                      <div><dt>Precio mínimo</dt><dd>{money(r.min_price_m) ?? '—'}</dd></div>
                      <div><dt>Mejor oferta</dt><dd>{best ? <>{money(best.amount_m)} <small className="faint">{team(best.team_id)?.name}</small></> : 'Sin ofertas'}</dd></div>
                      <div><dt>{r.auction_state === 'abierta' ? (notYet ? 'Abre' : open ? 'Cierra' : 'Cerró') : 'Resultado'}</dt><dd>
                        {r.auction_state === 'adjudicada' ? <>{team(r.winner_team_id)?.name} · {money(r.winner_amount_m)}</>
                          : r.auction_state === 'desierta' ? 'Desierta'
                          : notYet ? fmtDateTime(r.auction_starts_at)
                          : r.auction_ends_at ? (open ? <Countdown to={r.auction_ends_at} compact /> : fmtDateTime(r.auction_ends_at)) : 'Cuando la cierre un admin'}
                      </dd></div>
                    </dl>
                    {open && myTeam && myTeam !== r.current_team_id && <BidForm r={r} best={best?.amount_m} onDone={q.reload} />}
                    {open && !myTeam && <p className="faint" style={{ fontSize: '0.82rem', margin: '6px 0 0' }}>Ofertan los jefes de equipo.</p>}
                    {ended && <p className="faint" style={{ fontSize: '0.82rem', margin: '6px 0 0' }}>Terminó el plazo: falta que un admin la cierre y adjudique.</p>}
                    {bids.length > 0 && (
                      <button type="button" className="btn small ghost" style={{ marginTop: 8 }} onClick={() => setShowBids({ ...showBids, [r.id]: !showBids[r.id] })}>{showBids[r.id] ? 'Ocultar ofertas' : `Ver ofertas (${bids.length})`}</button>
                    )}
                    {showBids[r.id] && (
                      <ol className="market-bids">
                        {bids.map((x) => <li key={x.id}><Stripe team={team(x.team_id)} /> {team(x.team_id)?.name}<b>{money(x.amount_m)}</b><small className="faint">{fmtDateTime(x.created_at)}</small></li>)}
                      </ol>
                    )}
                    {isAdmin && r.auction_state === 'abierta' && <button type="button" className="btn small" style={{ marginTop: 8 }} onClick={() => close(r)}>Cerrar y adjudicar</button>}
                  </div>
                ) : cur ? (
                  <dl className="market-facts">
                    <div><dt>Precio</dt><dd>{money(r.asking_price_m) ?? <span className="faint">Precio no disponible</span>}</dd></div>
                    <div><dt>Contrato hasta</dt><dd>{r.contract_until || '—'}</dd></div>
                    <div><dt>Rol</dt><dd>{ROLE[r.contract_role] ?? '—'}</dd></div>
                    {r.contract_option && <div><dt>Opción</dt><dd>{r.contract_option}</dd></div>}
                    {r.release_clause_m != null && <div><dt>Cláusula de salida</dt><dd>{money(r.release_clause_m)}</dd></div>}
                  </dl>
                ) : null}

                {mood && (
                  <p className="market-mood" title={`Lo cargó el piloto el ${fmtDateTime(mood.updated_at)}`}>
                    <span aria-hidden="true">{MOOD[mood.mood][0]}</span> <b>{MOOD[mood.mood][1]}</b>{cur ? ` en ${cur.name}` : ''}{mood.note ? <>: «{mood.note}»</> : ''}
                  </p>
                )}
                {r.interested_team_ids?.length > 0 && (
                  <p className="market-int"><span className="faint">Interesados:</span> {r.interested_team_ids.map((id) => team(id)).filter(Boolean).map((t) => <span key={t.id} className="market-team"><Stripe team={t} /> {t.name}</span>)}</p>
                )}
                {r.notes && <p style={{ margin: '6px 0 0' }}>{r.notes}</p>}
                <p className="faint" style={{ margin: '6px 0 0', fontSize: '0.78rem' }}>Actualizado {fmtDateTime(r.updated_at)}{isAdmin && r.updated_by_name ? ` por ${r.updated_by_name}` : ''}{!r.published && ' · sin publicar'}</p>
                <div className="btn-row" style={{ marginTop: 8 }}>
                  {canPrice && <button type="button" className="btn small dark" onClick={() => setPricing(pricing === r.id ? null : r.id)}>{pricing === r.id ? 'Cerrar' : 'Poner precio y contrato'}</button>}
                  {isAdmin && <button type="button" className="btn small ghost" onClick={() => { setEdit(r); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Editar</button>}
                </div>
                {pricing === r.id && <PriceForm r={r} onDone={reload} />}
              </li>
            );
          })}
        </ul>
      )}
      <SillySeason />
    </>
  );

  if (adminView) return <section><h2 className="h2" style={{ marginTop: 0 }}>Mercado de pilotos</h2><p className="muted">Cargá los pilotos acá. Los que no tienen equipo salen a subasta entre los jefes; a los que tienen equipo les pone precio su jefe. Se ve en <Link to="/mercado">/mercado</Link>.</p>{body}</section>;
  return (
    <>
      <PageHead title="Mercado de pilotos">
        <p className="lede">Subastas de pilotos libres, precios de los que tienen equipo, contratos y fichajes{season ? ` · ${season.name}` : ''}.</p>
      </PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>{body}</div>
    </>
  );
}
