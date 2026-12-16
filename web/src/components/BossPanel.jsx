import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useFlag } from '../lib/features';
import { useLiveWall } from '../lib/liveWall';

const TYRES = { S: ['Blando', '#e10600'], M: ['Medio', '#ffd400'], H: ['Duro', '#f4f4f7'], I: ['Intermedio', '#39b54a'], W: ['Lluvia', '#2b7bd8'] };
const ERS = { recharge: 'Recargar', balanced: 'Balanceado', attack: 'Ataque' };
const PACE = [['push', 'Atacar'], ['normal', 'Normal'], ['conserve', 'Cuidar gomas']];

function Tyre({ t }) {
  if (!t) return <span className="faint">—</span>;
  return <span className="boss-tyre" style={{ borderColor: TYRES[t]?.[1] }} title={TYRES[t]?.[0]}>{t}</span>;
}

/** Estrategia en vivo: se ve el plan de neumáticos/paradas del piloto y se puede editar durante la carrera. */
function RaceStrategy({ c, sim, send, busy }) {
  const total = sim.input?.circuit?.laps ?? 50;
  const custom = (sim.input?.custom_strategies ?? []).find((s) => s.driver_id === c.driver_id);
  const fromCustom = custom && custom.stops?.length
    ? [{ tyre: custom.start, until: Math.max(1, Math.round(custom.stops[0].pct * total)) },
       ...custom.stops.map((s, i) => ({ tyre: s.tyre, until: i === custom.stops.length - 1 ? total : Math.max(1, Math.round(custom.stops[i + 1].pct * total)) }))]
    : null;
  const init = c.plan?.stints?.length
    ? c.plan.stints.map((s) => ({ tyre: s.tyre, until: s.until }))
    : fromCustom ?? [{ tyre: 'M', until: Math.max(1, total - 15) }, { tyre: 'H', until: total }];
  const [stints, setStints] = useState(init);
  const [open, setOpen] = useState(false);
  const sorted = [...stints].sort((a, b) => a.until - b.until);
  const valid = sorted.length > 0 && sorted.every((s, i) => s.until >= 1 && s.until <= total && TYRES[s.tyre] && (i === 0 || s.until > sorted[i - 1].until));
  const curIdx = sorted.findIndex((s) => s.until > (c.laps_done ?? 0));
  const setStint = (i, k, v) => setStints(stints.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  return (
    <div className="boss-strategy" style={{ marginTop: 8 }}>
      <div className="btn-row" style={{ alignItems: 'center' }}>
        <strong>Estrategia:</strong>
        <span className="faint">{sorted.map((s, i) => `${i === curIdx ? '▶ ' : ''}${TYRES[s.tyre]?.[0] ?? s.tyre} hasta V${s.until}`).join(' → ')}</span>
        <button type="button" className="btn small ghost" disabled={busy} onClick={() => setOpen(!open)}>{open ? 'Cerrar' : 'Editar'}</button>
      </div>
      {open && (
        <div className="grid" style={{ gap: 6, marginTop: 6 }}>
          {stints.map((s, i) => (
            <div key={i} className="btn-row" style={{ alignItems: 'center' }}>
              <span className="faint">Tramo {i + 1}:</span>
              <select aria-label={`Neumático del tramo ${i + 1}`} value={s.tyre} onChange={(e) => setStint(i, 'tyre', e.target.value)}>
                {Object.keys(TYRES).map((t) => <option key={t} value={t}>{TYRES[t][0]}</option>)}
              </select>
              <label className="faint">hasta <input type="number" min="1" max={total} value={s.until} onChange={(e) => setStint(i, 'until', Number(e.target.value))} style={{ width: 64 }} aria-label={`Hasta qué vuelta el tramo ${i + 1}`} /></label>
              {stints.length > 1 && <button type="button" className="btn small ghost" disabled={busy} onClick={() => setStints(stints.filter((_, j) => j !== i))}>Quitar</button>}
            </div>
          ))}
          {stints.length < 4 && <div><button type="button" className="btn small ghost" disabled={busy} onClick={() => setStints([...stints, { tyre: 'H', until: total }])}>Agregar parada</button></div>}
          {!valid && <p className="msg err" style={{ margin: 0 }}>Las vueltas de corte tienen que ir en orden, entre 1 y {total}.</p>}
          <div><button type="button" className="btn small" disabled={busy || !valid} onClick={async () => { await send(c.driver_id, 'plan', { stints: sorted }, 'Estrategia actualizada: vale desde la próxima vuelta.'); setOpen(false); }}>Aplicar estrategia</button></div>
        </div>
      )}
    </div>
  );
}

/**
 * Panel del jefe de equipo en la página en vivo (motor en tiempo real).
 * Cada piloto arranca en "Automático (IA)". Con "Lo decido yo" la IA deja de decidir por él y el jefe
 * manda: en carrera, cuándo para y con qué compuesto y el ritmo; en prácticas, tests y qualy, cuándo sale,
 * con qué goma (nueva, usada o la que tiene puesta), qué tanda hace y cuándo entra: en "Lo decido yo" el auto no entra
 * solo a boxes. Con la goma pasada de vida puede pinchar. Puede volver a automático cuando quiera.
 * Las órdenes valen desde el sector siguiente y quedan en el registro público que se revela al final.
 */
export default function BossPanel({ sim, info }) {
  const { me } = useAuth();
  const on = useFlag('live_engine');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({});
  const race = sim.session === 'carrera' || sim.session === 'sprint';
  const running = sim.live && ['programada', 'en_vivo'].includes(sim.status) && sim.output_hash === 'pendiente';
  const canSee = me && ['jefe', 'admin'].includes(me.role) && !!me.team_id;

  // Datos al ritmo de la transmisión y continuos (batería, frenos y desgaste se interpolan dentro de cada sector)
  const wall = useLiveWall(sim, running && canSee);
  const cars = wall.cars;

  if (!on || !running || !canSee || !cars?.length) return null;

  const send = async (driver, kind, value = null, ok = 'Orden enviada: vale desde el sector siguiente.') => {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('live_decide', { p_sim: sim.id, p_driver: driver, p_kind: kind, p_value: value });
    setBusy(false);
    setMsg(error ? { err: true, t: error.message } : { t: ok });
    if (!error) window.dispatchEvent(new Event('cmsf1-boss-refresh'));
  };
  const f = (id) => form[id] ?? { tyre: race ? 'M' : 'S', kind: 'push', laps: '', set: 'new' };
  const setF = (id, k, v) => setForm({ ...form, [id]: { ...f(id), [k]: v } });

  // Rebufo con criterio: si el que da está atrás en vuelta rápida no puede (perdería su vuelta);
  // en vuelta de salida se propone intercambiar posiciones; si están lejos, acercarse bajando el ritmo.
  const towAsk = async (giver, recv) => {
    const nm = (id) => info?.[id]?.name ?? `#${id}`;
    const ca = cars.find((x) => x.driver_id === giver);
    const cb = cars.find((x) => x.driver_id === recv);
    if (ca && cb && ca.on_track && cb.on_track && ca.sector_started_at != null && cb.sector_started_at != null) {
      const gap = Math.abs(ca.sector_started_at - cb.sector_started_at) / 1000;
      const behind = ca.laps_done < cb.laps_done || (ca.laps_done === cb.laps_done && ca.sector_started_at > cb.sector_started_at);
      if (behind && cb.lap_kind === 'push') {
        setMsg({ err: true, t: `${nm(giver)} está atrás de ${nm(recv)} y ${nm(recv)} está en vuelta rápida: no puede darle rebufo ahora sin perder su vuelta. Esperá a la vuelta de salida.` });
        return;
      }
      if (behind && !confirm(`${nm(giver)} está atrás de ${nm(recv)}. ¿Querés que intercambien posiciones en la vuelta de salida para que ${nm(giver)} le dé rebufo a ${nm(recv)}?`)) return;
      if (!behind && gap > 3 && cb.lap_kind !== 'push' && !confirm(`${nm(giver)} y ${nm(recv)} están a ${gap.toFixed(1)} s. ¿Querés que ${nm(giver)} ajuste el ritmo para acercarse y darle rebufo a ${nm(recv)}?`)) return;
    }
    await send(giver, 'tow', { for: recv }, `📻 ${nm(giver)} le da rebufo a ${nm(recv)}.`);
  };

  return (
    <section className="panel pad boss-panel" aria-labelledby="boss-h">
      <h2 id="boss-h" className="h3" style={{ marginTop: 0 }}>Muro de boxes</h2>
      <p className="faint" style={{ margin: '0 0 10px', fontSize: '0.85rem' }}>
        Cada piloto va en automático hasta que elegís <b>Lo decido yo</b>. Las órdenes valen desde el sector siguiente y quedan registradas.
        {sim.session.startsWith('clasificacion') && <> En la qualy, con <b>Lo decido yo</b> tenés que mandarlo a pista en <b>cada tanda (Q1, Q2 y Q3)</b>: si no, se queda en boxes.</>}
      </p>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      <div className="boss-cars">
        {cars.map((c) => {
          const name = info?.[c.driver_id]?.name ?? `#${c.driver_id}`;
          const now = wall.at(c.driver_id) ?? c;
          const wear = now.wear_pct ?? c.wear_pct ?? 0;
          const fo = f(c.driver_id);
          // Juegos: n = nuevos que quedan, u = vueltas de cada usado, cap/took = cupo de nuevos de esta sesión
          const bag = c.sets?.n ? c.sets : c.sets ? { n: c.sets } : null;
          const capLeft = (k) => (bag?.cap?.[k] == null ? null : Math.max(0, bag.cap[k] - (bag.took?.[k] ?? 0)));
          const usedOf = (k) => bag?.u?.[k] ?? [];
          // En prácticas/qualy el juego puesto vuelve a la bolsa al salir otra vez: cuenta como disponible
          const fitted = (k) => (!race && c.tyre === k ? (c.age > 0 ? 'u' : 'n') : null);
          const nNew = (k) => (bag?.n?.[k] ?? 0) + (fitted(k) === 'n' ? 1 : 0);
          const nUsed = (k) => usedOf(k).length + (fitted(k) === 'u' ? 1 : 0);
          const none = (k) => !!bag && nNew(k) + nUsed(k) === 0;
          const setLabel = (k) => `${TYRES[k][0]}${bag ? (none(k) ? ' (no te quedan)' : ` (${nNew(k)} nuevos, ${nUsed(k)} usados)`) : ''}`;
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
                  {c.battery != null && <span title="Batería del ERS"><span className="bar mini" aria-hidden="true"><i style={{ width: `${now.battery ?? 0}%`, background: '#2b7bd8' }} /></span> 🔋 {now.battery}%{now.ers ? ` · ${ERS[now.ers] ?? now.ers}` : ''}</span>}
                  {c.brakes != null && <span title="Temperatura de frenos (más de 70 pierde frenada)" style={{ color: now.brakes > 80 ? 'var(--red)' : undefined }}><span className="bar mini" aria-hidden="true"><i style={{ width: `${now.brakes ?? 0}%`, background: now.brakes > 80 ? 'var(--red)' : now.brakes > 70 ? '#ffb000' : '#ff8a00' }} /></span> 🛑 Frenos {now.brakes}%</span>}
                  {c.drs && <span>DRS</span>}
                </p>
              )}
              {bag && (
                <>
                  <p className="boss-sets" aria-label="Juegos nuevos que quedan">
                    Nuevos: {Object.entries(TYRES).map(([k, [n, col]]) => <span key={k} title={`${n}${capLeft(k) != null ? `: podés estrenar ${capLeft(k)} en esta sesión` : ''}`}><i style={{ background: col }} />{bag.n[k] ?? 0}{capLeft(k) != null && <small className="faint"> ({capLeft(k)} hoy)</small>}</span>)}
                  </p>
                  {Object.values(bag.u ?? {}).some((x) => x.length) && (
                    <p className="boss-sets" aria-label="Juegos usados">
                      Usados{Array.isArray(sim.input?.used_life) ? ` (llegan con ${sim.input.used_life[0]}–${sim.input.used_life[1]} % de vida)` : ''}: {Object.entries(TYRES).filter(([k]) => usedOf(k).length).map(([k, [n, col]]) => <span key={k} title={`${n} usados: ${usedOf(k).join(', ')} vueltas`}><i style={{ background: col }} />{usedOf(k).map((a) => `${a}v`).join(' · ')}</span>)}
                    </p>
                  )}
                </>
              )}
              {c.pending_go && (
                <p className="msg ok" style={{ margin: 0, fontSize: '0.85rem' }}>
                  ⏳ Orden pendiente: sale con {TYRES[c.pending_go.tyre]?.[0] ?? 'el compuesto elegido'}{c.pending_go.set === 'used' ? ' (usado)' : c.pending_go.set === 'keep' ? ' (el que tiene puesto)' : c.pending_go.set === 'new' ? ' (nuevo)' : ''}, {c.pending_go.kind === 'long' ? 'tanda larga' : 'vuelta rápida'}, {c.pending_go.laps ? `${c.pending_go.laps} vueltas` : 'hasta que lo llames'}. Sale apenas pueda (en boxes, después de la vuelta de entrada).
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
                    {Object.keys(TYRES).map((k) => <option key={k} value={k} disabled={none(k)}>{setLabel(k)}</option>)}
                  </select>
                  {bag && (
                    <select aria-label="Juego" value={fo.set === 'keep' ? 'new' : fo.set} onChange={(e) => setF(c.driver_id, 'set', e.target.value)}>
                      <option value="new">Juego nuevo</option>
                      <option value="used">Juego usado (el más fresco)</option>
                    </select>
                  )}
                  {c.box_pending
                    ? <button className="btn small ghost" disabled={busy} onClick={() => send(c.driver_id, 'cancel_box', null, 'Parada cancelada.')}>Cancelar parada</button>
                    : <button className="btn small" disabled={busy} onClick={() => send(c.driver_id, 'box', { tyre: fo.tyre, ...(bag ? { set: fo.set === 'used' ? 'used' : 'new' } : {}) }, `${name} para al final de esta vuelta.`)}>Box, box</button>}
                  <button className="btn small ghost" disabled={busy} onClick={() => { if (confirm(`¿Retirar a ${name}?\n\nEntra a boxes al terminar la vuelta y abandona la carrera (DNF), sin seguir gastando componentes.`)) send(c.driver_id, 'retire', null, `${name} se retira: entra a boxes y abandona.`); }}>Retirar auto</button>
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
                  {c.box_pending ? <><span className="faint">Entra a boxes al terminar la vuelta.</span>{sim.input?.features?.cancel_v2 && <button className="btn small ghost" disabled={busy} onClick={() => send(c.driver_id, 'cancel_box', null, `Parada cancelada: ${name} sigue en pista (si llega antes de terminar la vuelta).`)}>Cancelar parada</button>}</>
                    : c.lap_kind === 'in' ? <span className="faint">Está volviendo a boxes en esta vuelta.</span>
                    : <><button className="btn small" disabled={busy} onClick={() => send(c.driver_id, 'box', null, `${name} entra a boxes al terminar la vuelta que está haciendo. Ojo: la transmisión va 13 s atrasada; si ya cruzó la meta, completa una vuelta más antes de entrar (como en la F1: la entrada a boxes está antes de la línea).`)}>Entrar a boxes</button>
                      <span className="faint" style={{ fontSize: '0.8rem' }}>Si le pediste un número de vueltas, vuelve solo al terminarlas; si no, sigue hasta que lo llames. Ojo: con la goma pasada de vida puede pinchar.</span></>}
                </div>
              ) : (
                <div className="boss-actions">
                  <select aria-label="Compuesto" value={fo.tyre} onChange={(e) => setF(c.driver_id, 'tyre', e.target.value)} disabled={fo.set === 'keep'}>
                    {Object.keys(TYRES).map((k) => <option key={k} value={k} disabled={none(k)}>{setLabel(k)}</option>)}
                  </select>
                  {bag && (
                    <select aria-label="Juego" value={fo.set} onChange={(e) => setF(c.driver_id, 'set', e.target.value)}>
                      <option value="new">Juego nuevo</option>
                      <option value="used">Juego usado (el más fresco)</option>
                      {c.tyre && <option value="keep">El que tiene puesto ({TYRES[c.tyre]?.[0]}, {c.age} v)</option>}
                    </select>
                  )}
                  <select aria-label="Tanda" value={fo.kind} onChange={(e) => setF(c.driver_id, 'kind', e.target.value)}>
                    <option value="push">Vuelta rápida</option>
                    {!sim.session.startsWith('clasificacion') && <option value="long">Tanda larga</option>}
                  </select>
                  <input aria-label="Vueltas (vacío: hasta que lo llames)" title="Cuántas vueltas con tiempo hace antes de volver a boxes. Vacío: sigue hasta que lo llames." placeholder="Vueltas" type="number" min="1" max="60" value={fo.laps} onChange={(e) => setF(c.driver_id, 'laps', e.target.value)} style={{ width: 80 }} />
                  <button className="btn small" disabled={busy} onClick={() => send(c.driver_id, 'go', { tyre: fo.set === 'keep' && c.tyre ? c.tyre : fo.tyre, kind: fo.kind, laps: Math.min(60, Math.max(0, Math.round(Number(fo.laps) || 0))) || null, ...(bag ? { set: fo.set === 'keep' && !c.tyre ? 'new' : fo.set } : {}) }, Number(fo.laps) > 0 ? `${name} sale a pista: ${Math.round(Number(fo.laps))} vueltas y vuelve a boxes.` : `${name} sale a pista y sigue hasta que lo llames.`)}>Salir a pista</button>
                  <small className="faint" style={{ flexBasis: '100%' }}>Vueltas: cuántas vueltas con tiempo hace y vuelve solo a boxes. Si lo dejás vacío, sigue en pista hasta que lo llames con "Entrar a boxes".</small>
                </div>
              ))}
              {race && !c.is_out && <RaceStrategy c={c} sim={sim} send={send} busy={busy} />}
            </article>
          );
        })}
      </div>
      {cars.length >= 2 && sim.input?.features?.team_orders !== false && (() => {
        const alive = cars.filter((c) => !c.is_out);
        if (alive.length < 2) return null;
        const nm = (id) => info?.[id]?.name ?? `#${id}`;
        const pairs = alive.flatMap((a) => alive.filter((b) => b.driver_id !== a.driver_id).map((b) => [a.driver_id, b.driver_id]));
        return (
          <div className="boss-orders">
            <h3 className="h4" style={{ margin: '12px 0 4px' }}>Órdenes de equipo</h3>
            {race ? (
              <>
                <p className="faint" style={{ margin: '0 0 6px', fontSize: '0.82rem' }}>Sólo si van uno detrás del otro, sin autos en el medio, y a menos de 2 segundos. El de adelante levanta y deja pasar al compañero; después no lo vuelve a atacar por unas vueltas.</p>
                <div className="btn-row">
                  {pairs.map(([a, b]) => <button key={a + '-' + b} className="btn small dark" disabled={busy} onClick={() => send(a, 'let_pass', { for: b }, `📻 «${nm(a)}, dejá pasar a ${nm(b)}».`)}>{nm(a)}: dejá pasar a {nm(b)}</button>)}
                  {sim.input?.features?.defend_v2 && pairs.map(([a, b]) => <button key={'d' + a + '-' + b} className="btn small" disabled={busy} onClick={() => send(a, 'defend', { for: b }, `📻 «${nm(a)}, defendé la posición como sea». La orden vale dos vueltas.`)}>{nm(a)}: defendé de {nm(b)} a muerte</button>)}
                </div>
              </>
            ) : (
              <>
                <p className="faint" style={{ margin: '0 0 6px', fontSize: '0.82rem' }}>Rebufo: el que lo da tiene que estar en pista delante del compañero mientras él hace su vuelta rápida. El que lo recibe gana unas décimas en las rectas; el que lo da pierde un poquito en su propia vuelta.</p>
                <div className="btn-row">
                  {pairs.map(([a, b]) => <button key={a + '-' + b} className="btn small dark" disabled={busy} onClick={() => towAsk(a, b)}>{nm(a)}: dale rebufo a {nm(b)}</button>)}
                  {alive.map((c) => <button key={'x' + c.driver_id} className="btn small ghost" disabled={busy} onClick={() => send(c.driver_id, 'tow', { for: null }, `${nm(c.driver_id)} deja de dar rebufo.`)}>{nm(c.driver_id)}: cortar rebufo</button>)}
                </div>
              </>
            )}
          </div>
        );
      })()}
      {sim.input?.features?.team_radios && (() => {
        const alive = cars.filter((c) => !c.is_out);
        if (!alive.length) return null;
        const nm = (id) => info?.[id]?.name ?? `#${id}`;
        // En carrera las radios rápidas también aplican la orden (ritmo/defensa) además del mensaje.
        // Atacar sube el riesgo (más chance de error) y el ritmo; cuidar lo baja; defender endurece la posición dos vueltas.
        const presets = race
          ? [
              { txt: 'Atacá cuando puedas', kind: 'pace', value: 'push' },
              { txt: 'Cuidá gomas y frenos', kind: 'pace', value: 'conserve' },
              { txt: 'Defendé la posición', kind: 'defend', value: { for: null } },
              { txt: 'Quedaste libre: empujá', kind: 'pace', value: 'push' },
            ]
          : [{ txt: 'Atacá cuando puedas', kind: null }, { txt: 'Cuidá gomas y frenos', kind: null }, { txt: 'Quedaste libre: empujá', kind: null }];
        const radioPreset = async (c, p) => {
          if (p.kind) await send(c.driver_id, p.kind, p.value, `📻 «${p.txt}» aplicada para ${nm(c.driver_id)}.`);
          await send(c.driver_id, 'radio', { text: p.txt }, `📻 «${p.txt}» para ${nm(c.driver_id)}.`);
        };
        return (
          <div className="boss-radios">
            <h3 className="h4" style={{ margin: '12px 0 4px' }}>Radios rápidas</h3>
            <p className="faint" style={{ margin: '0 0 6px', fontSize: '0.82rem' }}>En carrera también aplican la orden (ritmo o defensa) además del mensaje por radio. Atacar mejora el ritmo pero aumenta el riesgo de error.</p>
            {alive.map((c) => (
              <div key={'r' + c.driver_id} className="btn-row" style={{ alignItems: 'center', marginBottom: 6 }}>
                <strong style={{ minWidth: 120 }}>{nm(c.driver_id)}</strong>
                {presets.map((p) => <button key={p.txt} type="button" className="btn small ghost" disabled={busy} onClick={() => radioPreset(c, p)}>{p.txt}</button>)}
              </div>
            ))}
          </div>
        );
      })()}
    </section>
  );
}
