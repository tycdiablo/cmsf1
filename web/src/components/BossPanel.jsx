import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useFlag } from '../lib/features';

const TYRES = { S: ['Blando', '#e10600'], M: ['Medio', '#ffd400'], H: ['Duro', '#f4f4f7'], I: ['Intermedio', '#39b54a'], W: ['Lluvia', '#2b7bd8'] };
const ERS = { recharge: 'Recargar', balanced: 'Balanceado', attack: 'Ataque' };
const PACE = [['push', 'Atacar'], ['normal', 'Normal'], ['conserve', 'Cuidar gomas']];

function Tyre({ t }) {
  if (!t) return <span className="faint">—</span>;
  return <span className="boss-tyre" style={{ borderColor: TYRES[t]?.[1] }} title={TYRES[t]?.[0]}>{t}</span>;
}

/**
 * Panel del jefe de equipo en la página en vivo (motor en tiempo real).
 * Cada piloto arranca en "Automático (IA)". Con "Lo decido yo" la IA deja de decidir por él y el jefe
 * manda: en carrera, cuándo para y con qué compuesto y el ritmo; en prácticas, tests y qualy, cuándo sale,
 * con qué goma, qué tanda hace y cuándo entra. Puede volver a automático cuando quiera.
 * Las órdenes valen desde el sector siguiente y quedan en el registro público que se revela al final.
 */
export default function BossPanel({ sim, info }) {
  const { me } = useAuth();
  const on = useFlag('live_engine');
  const [cars, setCars] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({});
  const race = sim.session === 'carrera' || sim.session === 'sprint';
  const running = sim.live && ['programada', 'en_vivo'].includes(sim.status) && sim.output_hash === 'pendiente';
  const canSee = me && ['jefe', 'admin'].includes(me.role) && !!me.team_id;

  useEffect(() => {
    if (!running || !canSee) return undefined;
    let alive = true;
    const load = async () => {
      const { data } = await supabase.rpc('live_my_cars', { p_sim: sim.id });
      if (alive) setCars(data ?? []);
    };
    load();
    const t = setInterval(load, 5000);
    return () => { alive = false; clearInterval(t); };
  }, [sim.id, running, canSee]);

  if (!on || !running || !canSee || !cars?.length) return null;

  const send = async (driver, kind, value = null, ok = 'Orden enviada: vale desde el sector siguiente.') => {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('live_decide', { p_sim: sim.id, p_driver: driver, p_kind: kind, p_value: value });
    setBusy(false);
    setMsg(error ? { err: true, t: error.message } : { t: ok });
    if (!error) { const { data } = await supabase.rpc('live_my_cars', { p_sim: sim.id }); setCars(data ?? []); }
  };
  const f = (id) => form[id] ?? { tyre: race ? 'M' : 'S', kind: 'push', laps: 3 };
  const setF = (id, k, v) => setForm({ ...form, [id]: { ...f(id), [k]: v } });

  return (
    <section className="panel pad boss-panel" aria-labelledby="boss-h">
      <h2 id="boss-h" className="h3" style={{ marginTop: 0 }}>Muro de boxes</h2>
      <p className="faint" style={{ margin: '0 0 10px', fontSize: '0.85rem' }}>
        Cada piloto va en automático hasta que elegís <b>Lo decido yo</b>. Las órdenes valen desde el sector siguiente y quedan registradas.
      </p>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      <div className="boss-cars">
        {cars.map((c) => {
          const name = info?.[c.driver_id]?.name ?? `#${c.driver_id}`;
          const wear = c.wear_pct ?? 0;
          const fo = f(c.driver_id);
          return (
            <article key={c.driver_id} className="boss-car" style={{ '--team': info?.[c.driver_id]?.color }}>
              <header>
                <strong>{name}</strong>
                <span className="faint">{c.is_out ? 'Fuera de carrera' : c.on_track ? (c.lap_kind === 'in' ? 'Vuelta de entrada' : c.lap_kind === 'out' ? 'Vuelta de salida' : 'En pista') : 'En boxes'}</span>
              </header>
              <div className="boss-tyre-row">
                <Tyre t={c.tyre} />
                {c.tyre && (
                  <div className="boss-life" title={`Desgaste ${wear}%`}>
                    <div className="bar"><span style={{ width: `${100 - wear}%`, background: wear > 85 ? 'var(--red)' : wear > 60 ? '#ffb000' : '#39b54a' }} /></div>
                    <small>{100 - wear}% de vida · {c.age} {c.age === 1 ? 'vuelta' : 'vueltas'} · {c.laps_left > 0 ? `~${c.laps_left} antes del bajón` : 'en el bajón'}</small>
                  </div>
                )}
              </div>
              {(c.battery != null || c.brakes != null) && (
                <p className="boss-sets">
                  {c.battery != null && <span title="Batería del ERS">🔋 {c.battery}%{c.ers ? ` · ${ERS[c.ers] ?? c.ers}` : ''}</span>}
                  {c.brakes != null && <span title="Temperatura de frenos (más de 70 pierde frenada)" style={{ color: c.brakes > 80 ? 'var(--red)' : undefined }}>🛑 Frenos {c.brakes}%</span>}
                  {c.drs && <span>DRS</span>}
                </p>
              )}
              {c.sets && (
                <p className="boss-sets" aria-label="Juegos nuevos que quedan">
                  Juegos nuevos: {Object.entries(TYRES).map(([k, [n, col]]) => <span key={k} title={n}><i style={{ background: col }} />{c.sets[k] ?? 0}</span>)}
                </p>
              )}
              <div className="seg boss-mode" role="group" aria-label={`Modo de ${name}`}>
                <button className={!c.manual ? 'on' : ''} aria-pressed={!c.manual} disabled={busy || c.is_out} onClick={() => send(c.driver_id, 'auto', null, `${name} vuelve a automático (IA).`)}>Automático (IA)</button>
                <button className={c.manual ? 'on' : ''} aria-pressed={c.manual} disabled={busy || c.is_out} onClick={() => send(c.driver_id, 'manual', null, `Ahora decidís vos por ${name}.`)}>Lo decido yo</button>
              </div>
              {c.manual && !c.is_out && (race ? (
                <div className="boss-actions">
                  <label className="sr-only" htmlFor={`bt${c.driver_id}`}>Compuesto</label>
                  <select id={`bt${c.driver_id}`} value={fo.tyre} onChange={(e) => setF(c.driver_id, 'tyre', e.target.value)}>
                    {Object.entries(TYRES).map(([k, [n]]) => <option key={k} value={k}>{n}{c.sets ? ` (${c.sets[k] ?? 0} nuevos)` : ''}</option>)}
                  </select>
                  {c.box_pending
                    ? <button className="btn small ghost" disabled={busy} onClick={() => send(c.driver_id, 'cancel_box', null, 'Parada cancelada.')}>Cancelar parada</button>
                    : <button className="btn small" disabled={busy} onClick={() => send(c.driver_id, 'box', { tyre: fo.tyre }, `${name} para al final de esta vuelta.`)}>Box, box</button>}
                  {c.battery != null && (
                    <div className="seg" role="group" aria-label="ERS">
                      {Object.entries(ERS).map(([k, l]) => <button key={k} className={c.ers === k ? 'on' : ''} disabled={busy} onClick={() => send(c.driver_id, 'ers', k, `ERS: ${l.toLowerCase()}.`)}>{l}</button>)}
                    </div>
                  )}
                  <div className="seg" role="group" aria-label="Ritmo">
                    {PACE.map(([k, l]) => <button key={k} className={c.pace === k ? 'on' : ''} disabled={busy} onClick={() => send(c.driver_id, 'pace', k, `Ritmo: ${l.toLowerCase()}.`)}>{l}</button>)}
                  </div>
                </div>
              ) : c.on_track ? (
                <div className="boss-actions">
                  {c.box_pending ? <span className="faint">Entra a boxes al terminar la vuelta.</span>
                    : <button className="btn small" disabled={busy} onClick={() => send(c.driver_id, 'box', null, `${name} entra a boxes al terminar la vuelta.`)}>Entrar a boxes</button>}
                </div>
              ) : (
                <div className="boss-actions">
                  <select aria-label="Compuesto" value={fo.tyre} onChange={(e) => setF(c.driver_id, 'tyre', e.target.value)}>
                    {Object.entries(TYRES).map(([k, [n]]) => <option key={k} value={k}>{n}{c.sets ? ` (${c.sets[k] ?? 0} nuevos)` : ''}</option>)}
                  </select>
                  <select aria-label="Tanda" value={fo.kind} onChange={(e) => setF(c.driver_id, 'kind', e.target.value)}>
                    <option value="push">Vuelta rápida</option>
                    {!sim.session.startsWith('clasificacion') && <option value="long">Tanda larga</option>}
                  </select>
                  <input aria-label="Vueltas" type="number" min="1" max="15" value={fo.laps} onChange={(e) => setF(c.driver_id, 'laps', e.target.value)} style={{ width: 56 }} />
                  <button className="btn small" disabled={busy} onClick={() => send(c.driver_id, 'go', { tyre: fo.tyre, kind: fo.kind, laps: Number(fo.laps) || 1 }, `${name} sale a pista.`)}>Salir a pista</button>
                </div>
              ))}
            </article>
          );
        })}
      </div>
    </section>
  );
}
