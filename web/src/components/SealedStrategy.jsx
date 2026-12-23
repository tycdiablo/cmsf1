import { poll } from '../lib/poll';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

const TYRES = { S: ['Blando', '#e10600'], M: ['Medio', '#ffd400'], H: ['Duro', '#f4f4f7'], I: ['Intermedio', '#39b54a'], W: ['Lluvia', '#2b7bd8'] };
const DRY = ['S', 'M', 'H'];
const SOURCE = { orden: 'cambiada por vos con la carrera armada', jefe: 'armada por vos antes de sellarse', ia: 'calculada por los ingenieros (IA)' };

// Todos los autos salen de la misma consulta: una por carrera aunque haya varios paneles abiertos
const plans = new Map();
function fetchPlans(simId, fresh) {
  const p = plans.get(simId);
  if (!fresh && p && Date.now() - p.at < 12000) return p.res;
  const res = supabase.rpc('my_race_plan', { p_sim: simId }).then((r) => { if (r.error) plans.delete(simId); return r; });
  plans.set(simId, { at: Date.now(), res });
  return res;
}

/**
 * Estrategia con la carrera (o sprint) ya armada: el neumático puesto queda fijo y se cambian las paradas que faltan.
 * El automático las cumple solo. Sirve desde que se arma hasta que termina (Mi equipo y muro de boxes).
 */
export default function SealedStrategy({ simId, driver, name = null, sprint = false, sets = null }) {
  const [plan, setPlan] = useState(null);
  const [stops, setStops] = useState(null); // null = sin cambios sin guardar
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const load = useCallback(async (fresh = false) => {
    const { data } = await fetchPlans(simId, fresh === true);
    if (data) setPlan(data.find((x) => x.driver_id === Number(driver)) ?? null);
  }, [simId, driver]);
  useEffect(() => {
    return poll(() => load(), 20000);
  }, [load]);

  if (!plan || plan.over) return null;
  const { laps, laps_done: done, stint } = plan;
  // Paradas que faltan según el plan vigente
  const all = plan.stints ?? [];
  const saved = all.slice(stint, -1).map((x, i) => ({ lap: x.until, tyre: all[stint + i + 1].tyre, set: all[stint + i + 1].set ?? 'new' }));
  const list = stops ?? saved;
  const from = done + 1;
  const valid = list.every((x, i) => Number.isInteger(x.lap) && x.lap >= from && x.lap < laps && (i === 0 || x.lap > list[i - 1].lap));
  const upd = (i, k, v) => setStops(list.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const nm = (t) => TYRES[t]?.[0].toLowerCase() ?? '—';
  const text = saved.length ? saved.map((x) => `para en la ${x.lap} y pone ${nm(x.tyre)}`).join(' → ') : 'sin paradas programadas';
  const oneCompound = !sprint && plan.stint === 0 && DRY.includes(plan.tyre) && list.every((x) => x.tyre === plan.tyre);
  const setsOf = (t, k) => (sets?.n ? ` (${k === 'new' ? sets.n[t] ?? 0 : sets.u?.[t]?.length ?? 0})` : '');

  const save = async () => {
    if (plan.manual && !confirm(`${plan.name} está en «Lo decido yo»: así no para solo. Al guardar pasa a Automático y se borran las órdenes de ritmo y batería que tenga. ¿Seguimos?`)) return;
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('update_race_plan', { p_sim: simId, p_driver: Number(driver), p_stops: list, p_auto: !!plan.manual });
    setBusy(false);
    if (error) { setMsg({ err: true, t: error.message }); return; }
    setMsg({ t: 'Paradas guardadas: el automático las cumple.' }); setStops(null); setOpen(false); load(true);
    window.dispatchEvent(new Event('cmsf1-boss-refresh'));
  };

  return (
    <div className="sealed-strat">
      <div className="btn-row" style={{ alignItems: 'center' }}>
        <span className="boss-tyre" style={{ borderColor: TYRES[plan.tyre]?.[1] }} title={TYRES[plan.tyre]?.[0]}>{plan.tyre ?? '?'}</span>
        <span>
          <strong>{name ?? 'Estrategia'}</strong>: {plan.started ? 'va con' : 'larga con'} {plan.tyre ? nm(plan.tyre) : 'el neumático que eligieron los ingenieros'}, {plan.stints ? text : 'plan todavía no disponible'}.
          <small className="faint" style={{ display: 'block' }}>Estrategia {SOURCE[plan.source]}.{plan.manual ? ' Está en «Lo decido yo»: no para solo.' : ''}</small>
        </span>
        <button type="button" className="btn small ghost" disabled={busy} onClick={() => { setOpen(!open); setStops(open ? null : saved); setMsg(null); }}>{open ? 'Cerrar' : 'Cambiar paradas'}</button>
      </div>
      {open && (
        <div style={{ marginTop: 8 }}>
          {list.map((x, i) => (
            <div key={i} className="run-row">
              <strong>Parada {i + 1}</strong>
              <label>En la vuelta<input type="number" min={from} max={laps - 1} value={x.lap || ''} onChange={(e) => upd(i, 'lap', Math.round(Number(e.target.value)))} /></label>
              <label>Pone<select value={x.tyre} onChange={(e) => upd(i, 'tyre', e.target.value)}>{DRY.map((t) => <option key={t} value={t}>{TYRES[t][0]}</option>)}</select></label>
              <label>Juego<select value={x.set} onChange={(e) => upd(i, 'set', e.target.value)}><option value="new">Nuevo{setsOf(x.tyre, 'new')}</option><option value="used">Usado{setsOf(x.tyre, 'used')}</option></select></label>
              <button type="button" className="btn small ghost" onClick={() => setStops(list.filter((_, j) => j !== i))}>Quitar</button>
            </div>
          ))}
          {!list.length && <p className="faint">Sin paradas: {sprint ? 'va hasta el final con lo que tiene.' : 'el equipo igual agrega una al final si falta usar otro compuesto.'}</p>}
          {!valid && <p className="msg err">Las paradas van en orden, entre la vuelta {from} y la {laps - 1}.</p>}
          {valid && list.length > 0 && oneCompound && <p className="faint">⚠️ Usás un solo compuesto en seco: si no llueve, el equipo agrega una parada al final para cumplir la regla.</p>}
          <div className="btn-row" style={{ marginTop: 8 }}>
            {list.length < 3 && <button type="button" className="btn small ghost" disabled={(list.at(-1)?.lap ?? done) >= laps - 1} onClick={() => { const p = list.at(-1)?.lap ?? done; setStops([...list, { lap: Math.min(laps - 1, p + Math.max(1, Math.round((laps - p) / 2))), tyre: 'H', set: 'new' }]); }}>Agregar parada</button>}
            <button type="button" className="btn small" disabled={busy || !valid} onClick={save}>Guardar paradas</button>
          </div>
        </div>
      )}
      {msg && <p className={`msg ${msg.err ? 'err' : 'ok'}`} role="status">{msg.t}</p>}
    </div>
  );
}
