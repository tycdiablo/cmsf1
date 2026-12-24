import { useMemo, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useQuery, must } from '../../lib/useQuery';
import { useBase, teamIn } from '../../lib/data';
import { fmtDateTime } from '../../lib/format';
import { ErrorBox, Loading, Stripe } from '../../components/ui';

const KIND = { motor: 'Motor roto', 'mgu-k': 'MGU-K roto', caja: 'Caja de cambios', frenos: 'Frenos', hidraulica: 'Hidráulica', suspension: 'Suspensión', accidente: 'Accidente', toque: 'Toque', pinchazo: 'Pinchazo', otra: 'Otra falla' };
// Pieza del catálogo (fabricable) según la etiqueta del ítem, para los informes viejos sin 'part'
const LABEL_PART = {
  'Alerón delantero': 'alerón delantero', 'Piso': 'piso', 'Suspensión delantera': 'suspensión delantera',
  'Suspensión': 'suspensión delantera', 'Caja de cambios': 'motor y caja',
  'Frenos (discos, pastillas y hidráulica)': 'hidráulica y frenos', 'Sistema hidráulico': 'hidráulica y frenos',
};
const partOf = (it) => it.part ?? LABEL_PART[it.label] ?? null;
const STATUS = { pendiente: ['Pendiente', ''], aprobado: ['Aprobado', 'ok'], descartado: ['Descartado', 'red'] };
const money = (n) => `$ ${(Number(n || 0) / 1e6).toFixed(2)} M`;

/** Texto para WhatsApp de los informes de un equipo en una carrera. */
function waText(team, race, list, driver) {
  const lines = [`🔧 *CM'S F1 · Reparaciones · ${race?.name ?? ''}*`, `*${team?.name ?? 'Equipo'}*`, ''];
  let total = 0;
  for (const r of list) {
    lines.push(`• *${driver(r.driver_id)}* (V${r.lap ?? '?'}) · ${KIND[r.kind] ?? r.kind}`);
    for (const it of r.items) lines.push(`   - ${it.label}: ${money(it.cost)}${it.pu ? ' · gasta 1 unidad de potencia' : ''}${it.spare ? ' · con repuesto del depósito (sin cargo)' : ''}`);
    if (r.advice) lines.push(`   💡 ${r.advice}`);
    if (r.admin_note) lines.push(`   📝 ${r.admin_note}`);
    total += Number(r.total || 0);
  }
  lines.push('', `*Total: ${money(total)}*`, 'Se descuenta del presupuesto del equipo cuando lo aprueban los admins.');
  return lines.join('\n');
}

function Report({ r, b, season, busy, onSave, stockCounts }) {
  const stockOf = (it) => {
    const part = partOf(it);
    return part ? (stockCounts?.[`${r.team_id}|${part.toLowerCase()}`] ?? 0) : 0;
  };
  const [items, setItems] = useState(r.items.map((x) => {
    const spare = x.spare === true || x.spare === 'true' || (x.spare == null && stockOf(x) > 0 && x.cost > 0);
    const shown = spare ? (x.part_cost ?? x.cost) : x.cost;
    return { ...x, spare, m: (Number(shown || 0) / 1e6).toString() };
  }));
  const [note, setNote] = useState(r.admin_note ?? '');
  const [charge, setCharge] = useState(true);
  const team = teamIn(b.team[r.team_id], season?.number) ?? b.team[r.team_id];
  const editable = r.status !== 'aprobado';
  const out = () => items.map(({ m, spare, ...x }) => {
    const base = Math.max(0, Math.round(Number(String(m).replace(',', '.')) * 1e6) || 0);
    const part = partOf(x);
    return { ...x, ...(part ? { part } : {}), part_cost: x.part_cost ?? base, spare: !!spare && !!part, cost: spare && part ? 0 : base };
  });
  const total = out().reduce((a, x) => a + x.cost, 0);
  const upd = (i, k, v) => setItems(items.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const [label, cls] = STATUS[r.status];
  return (
    <li className="panel pad repair">
      <div className="contract-head">
        <div>
          <strong><Stripe team={team} /> {team?.name} · {b.driver[r.driver_id]?.name ?? '—'}</strong>
          <div className="faint" style={{ fontSize: '0.85rem' }}>Vuelta {r.lap ?? '?'} · {KIND[r.kind] ?? r.kind}{r.pu_part ? ` · gasta 1 unidad de potencia (${r.pu_part})` : ''}</div>
        </div>
        <span className={'tag ' + cls}>{label}</span>
      </div>
      <p style={{ margin: '6px 0' }}>{r.cause}</p>
      <table className="repair-items">
        <tbody>
          {items.map((it, i) => (
            <tr key={i}>
              <td><input aria-label="Pieza" value={it.label} disabled={!editable} onChange={(e) => upd(i, 'label', e.target.value)} /></td>
              <td className="num"><label className="money-in">$<input aria-label="Monto en millones" inputMode="decimal" value={it.m} disabled={!editable || it.spare} onChange={(e) => upd(i, 'm', e.target.value)} />M</label></td>
              <td>
                {editable && partOf(it) && stockOf(it) > 0
                  ? <label className="check" title="El equipo tiene esta pieza fabricada en depósito: al aprobar se monta y no paga el daño"><input type="checkbox" checked={!!it.spare} onChange={(e) => upd(i, 'spare', e.target.checked)} /> Repuesto en depósito: no paga</label>
                  : (!editable && it.spare ? <span className="tag ok">con repuesto</span> : null)}
              </td>
              <td>{editable && <button type="button" className="btn small ghost" onClick={() => setItems(items.filter((_, j) => j !== i))}>Quitar</button>}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td><strong>Total</strong></td><td className="num"><strong>{money(total)}</strong></td><td /><td /></tr></tfoot>
      </table>
      {editable && <button type="button" className="btn small dark" onClick={() => setItems([...items, { label: '', m: '0' }])}>Agregar pieza</button>}
      {r.advice && <p className="faint" style={{ margin: '8px 0 0', fontSize: '0.88rem' }}>💡 {r.advice}</p>}
      <div className="field" style={{ marginTop: 8 }}><label htmlFor={`rn${r.id}`}>Nota para el equipo (opcional)</label>
        <input id={`rn${r.id}`} value={note} disabled={!editable} onChange={(e) => setNote(e.target.value)} /></div>
      {r.reviewed_at && <p className="faint" style={{ fontSize: '0.8rem', margin: '6px 0 0' }}>{label} por {r.reviewed_by_name} el {fmtDateTime(r.reviewed_at)}{r.charge_id ? ` · cobro #${r.charge_id} creado` : ''}</p>}
      {editable && (
        <div className="btn-row" style={{ marginTop: 10, alignItems: 'center' }}>
          <button type="button" className="btn small ghost" disabled={busy} onClick={() => onSave(r, 'pendiente', out(), note)}>Guardar cambios</button>
          <button type="button" className="btn small" disabled={busy} onClick={() => onSave(r, 'aprobado', out(), note, charge && total > 0)}>Aprobar</button>
          <label className="faint" style={{ fontSize: '0.85rem' }}><input type="checkbox" checked={charge} onChange={(e) => setCharge(e.target.checked)} /> crear el cobro (lo aprueba el otro admin)</label>
          {r.status !== 'descartado' && <button type="button" className="btn small ghost" disabled={busy} onClick={() => onSave(r, 'descartado', out(), note)}>Descartar</button>}
        </div>
      )}
    </li>
  );
}

/**
 * Reparaciones después de cada carrera: por cada rotura, accidente, toque o pinchazo, qué hay que cambiar y cuánto sale.
 * Los admins lo editan, lo aprueban (suma la unidad de potencia si corresponde y propone el cobro) o lo descartan,
 * y copian el texto para mandárselo por WhatsApp al jefe de cada equipo.
 */
export default function RepairsAdmin() {
  const base = useBase();
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('pendiente');
  const [copied, setCopied] = useState('');
  const q = useQuery('repairs:all', async () => {
    const [reports, stockUnits, catalog] = await Promise.all([
      supabase.from('repair_reports').select('*').order('race_id', { ascending: false }).order('team_id').order('lap').then(must),
      supabase.from('part_units').select('team_id, catalog_id').eq('status', 'stock').then(must),
      supabase.from('rd_catalog').select('id, part').then(must),
    ]);
    const ids = [...new Set(reports.map((r) => r.race_id))];
    const races = ids.length ? await supabase.from('races').select('id, name, round, season_id').in('id', ids).then(must) : [];
    const partName = Object.fromEntries(catalog.map((c) => [c.id, String(c.part).toLowerCase()]));
    const stockCounts = {};
    for (const u of stockUnits) {
      const key = `${u.team_id}|${partName[u.catalog_id] ?? ''}`;
      stockCounts[key] = (stockCounts[key] ?? 0) + 1;
    }
    return { reports, races: Object.fromEntries(races.map((r) => [r.id, r])), stockCounts };
  });
  const groups = useMemo(() => {
    const m = new Map();
    for (const r of q.data?.reports ?? []) {
      if (filter !== 'todos' && r.status !== filter) continue;
      if (!m.has(r.race_id)) m.set(r.race_id, new Map());
      const g = m.get(r.race_id);
      if (!g.has(r.team_id)) g.set(r.team_id, []);
      g.get(r.team_id).push(r);
    }
    return m;
  }, [q.data, filter]);
  if (!base.data || q.loading) return (base.error || q.error) ? <ErrorBox error={base.error || q.error} /> : <Loading rows={4} />;
  const b = base.data;
  const driver = (id) => b.driver[id]?.name ?? '—';

  const save = async (r, status, items, note, makeCharge) => {
    setBusy(true); setMsg(null);
    if (status === 'aprobado') {
      // Primero aprueba el servidor (consume repuestos y fija el total real), recién ahí se crea el cobro por ese total
      const { error } = await supabase.rpc('review_repair', { p_id: r.id, p_status: 'aprobado', p_items: items, p_note: note });
      if (error) { setBusy(false); setMsg({ err: true, t: error.message }); q.reload(); return; } // p. ej. ya lo aprobó el otro admin
      let chargeId = null;
      if (makeCharge) {
        const { data: rep } = await supabase.from('repair_reports').select('total').eq('id', r.id).single();
        const total = Number(rep?.total || 0);
        if (total > 0) {
          const team = b.team[r.team_id];
          const reason = `Reparaciones ${q.data.races[r.race_id]?.name ?? ''}: ${KIND[r.kind] ?? r.kind} de ${driver(r.driver_id)} (${items.map((x) => x.label).join(', ')})`;
          const { data, error: cerr } = await supabase.rpc('propose_charge', { p_season: r.season_id, p_from: r.team_id, p_to: null, p_amount: total, p_reason: reason.slice(0, 500) });
          if (cerr) { setBusy(false); setMsg({ err: true, t: `Aprobado, pero no se pudo crear el cobro a ${team?.name}: ${cerr.message}` }); q.reload(); return; }
          chargeId = data;
          const { error: lerr } = await supabase.rpc('review_repair', { p_id: r.id, p_status: 'aprobado', p_items: items, p_note: note, p_charge: chargeId });
          if (lerr) { setBusy(false); setMsg({ err: true, t: `Se creó el cobro #${chargeId}, pero no quedó anotado en el informe: ${lerr.message}` }); q.reload(); return; }
        }
      }
      setBusy(false);
      setMsg({ t: `Aprobado${chargeId ? `. Cobro #${chargeId} creado: lo tiene que aprobar el otro admin en Sanciones y cobros` : ''}.` });
      q.reload();
      return;
    }
    const { error } = await supabase.rpc('review_repair', { p_id: r.id, p_status: status, p_items: items, p_note: note });
    setBusy(false);
    setMsg(error ? { err: true, t: error.message } : { t: status === 'descartado' ? 'Descartado.' : 'Cambios guardados.' });
    if (!error) q.reload();
  };
  const copy = async (key, text) => {
    try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(''), 2500); } catch { setMsg({ err: true, t: 'No se pudo copiar.' }); }
  };

  return (
    <section>
      <h2 className="h2" style={{ marginTop: 0 }}>Reparaciones</h2>
      <p className="muted">Después de cada sesión (prácticas, clasificación, sprint y carrera) se arma un informe por cada rotura, accidente, toque o pinchazo, con precios de referencia (30 % del costo de la pieza en I+D). Editá lo que haga falta, aprobalo y mandale el texto al jefe. Si el equipo tiene fabricada esa pieza en depósito, tildá “Repuesto en depósito”: al aprobar se monta la unidad y ese ítem no se paga. Al aprobar un componente de unidad de potencia se le suma 1 al contador del equipo, y se propone el cobro, que tiene que aprobar el otro admin.</p>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      <div className="seg" role="group" aria-label="Filtrar" style={{ margin: '0 0 12px' }}>
        {[['pendiente', 'Pendientes'], ['aprobado', 'Aprobados'], ['descartado', 'Descartados'], ['todos', 'Todos']].map(([k, l]) => (
          <button key={k} type="button" className={filter === k ? 'on' : ''} aria-pressed={filter === k} onClick={() => setFilter(k)}>
            {l}{k !== 'todos' ? ` (${(q.data?.reports ?? []).filter((r) => r.status === k).length})` : ''}
          </button>
        ))}
      </div>
      {!groups.size && <p className="muted">No hay informes acá.</p>}
      {[...groups.entries()].map(([raceId, teams]) => {
        const race = q.data.races[raceId];
        const season = b.season[race?.season_id];
        return (
          <div key={raceId} style={{ marginBottom: 28 }}>
            <h3 className="h3">{race?.name ?? `Carrera ${raceId}`}</h3>
            {[...teams.entries()].map(([teamId, list]) => {
              const team = teamIn(b.team[teamId], season?.number) ?? b.team[teamId];
              const key = `${raceId}:${teamId}`;
              return (
                <div key={teamId} className="repair-team">
                  <div className="contract-head" style={{ margin: '12px 0 6px' }}>
                    <strong><Stripe team={team} /> {team?.name} · {money(list.reduce((a, r) => a + Number(r.total || 0), 0))}</strong>
                    <button type="button" className="btn small ghost" onClick={() => copy(key, waText(team, race, list, driver))}>{copied === key ? 'Copiado' : 'Copiar texto para WhatsApp'}</button>
                  </div>
                  <ul className="contract-list">
                    {list.map((r) => <Report key={r.id + ':' + r.status} r={r} b={b} season={season} busy={busy} onSave={save} stockCounts={q.data.stockCounts} />)}
                  </ul>
                </div>
              );
            })}
          </div>
        );
      })}
    </section>
  );
}
