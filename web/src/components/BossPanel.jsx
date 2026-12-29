import { WALL, can, canAny } from '../lib/deleg';
import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useFlag } from '../lib/features';
import { useLiveWall } from '../lib/liveWall';
import SealedStrategy from './SealedStrategy';

const TYRES = { S: ['Blando', '#e10600'], M: ['Medio', '#ffd400'], H: ['Duro', '#f4f4f7'], I: ['Intermedio', '#39b54a'], W: ['Lluvia', '#2b7bd8'] };
const TYRE_OPT = { S: 95, M: 100, H: 105, I: 72, W: 62 }; // temperatura ideal de cada compuesto (igual que TUNE.tyreOpt en src/sim/rt.js)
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
 * con qué goma (nueva, usada o la que tiene puesta), qué tanda hace y cuándo entra: en "Lo decido yo" el auto no entra
 * solo a boxes. Con la goma pasada de vida puede pinchar. Puede volver a automático cuando quiera.
 * Las órdenes valen a los pocos segundos (en las sesiones del motor anterior, desde el sector siguiente) y quedan en el registro público que se revela al final.
 */
export default function BossPanel({ sim, info }) {
  const { me } = useAuth();
  const on = useFlag('live_engine');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({});
  const race = sim.session === 'carrera' || sim.session === 'sprint';
  const running = sim.live && ['programada', 'en_vivo'].includes(sim.status) && sim.output_hash === 'pendiente';
  const canSee = canAny(me, WALL);
  // Permisos sobre cada auto: el jefe, todos; un piloto con permisos prestados, los que le dejaron (la base lo vuelve a controlar)
  const may = (perm, id) => can(me, perm, id);
  const main = race ? 'boxes' : 'pista';

  // Datos al ritmo de la transmisión y continuos (batería, frenos y desgaste se interpolan dentro de cada sector)
  const wall = useLiveWall(sim, running && canSee);
  const cars = wall.cars;
  const fast = String(sim.input?.engine ?? '').startsWith('cmsf1-rt'); // motor paso a paso: 20 tramos por vuelta
  const when = fast ? 'a los pocos segundos' : 'desde el sector siguiente';

  if (!on || !running || !canSee || !cars?.length) return null;

  const send = async (driver, kind, value = null, ok = `Orden enviada: vale ${when}.`) => {
    setBusy(true); setMsg({ t: '⏳ Enviando la orden… esperá la confirmación, no la repitas.' });
    const { error } = await supabase.rpc('live_decide', { p_sim: sim.id, p_driver: driver, p_kind: kind, p_value: value });
    setBusy(false);
    // Dos paradas seguidas: sólo si el jefe lo confirma
    if (error && kind === 'box' && /Acaba de parar/.test(error.message)) {
      // Se confirma en el muro, sin ventana emergente: la ventana frenaba la transmisión
      setMsg({ err: true, t: error.message, again: { label: `Sí, que ${info?.[driver]?.name ?? 'el piloto'} pare otra vez`, go: () => send(driver, 'box', { ...value, again: true }, ok) } });
      return false;
    }
    setMsg(error ? { err: true, t: error.message } : { t: ok });
    if (!error) window.dispatchEvent(new Event('cmsf1-boss-refresh'));
    return !error;
  };
  const f = (id) => ({ tyre: race ? 'M' : 'S', kind: 'push', laps: '', set: 'new', ...form[id] });
  const setF = (id, k, v) => setForm((x) => ({ ...x, [id]: { ...x[id], [k]: v } }));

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
        Cada piloto va en automático hasta que elegís <b>Lo decido yo</b>. Las órdenes valen {when} y quedan registradas.
        {sim.session.startsWith('clasificacion') && <> En la qualy, con <b>Lo decido yo</b> tenés que mandarlo a pista en <b>cada tanda (Q1, Q2 y Q3)</b>: si no, se queda en boxes. Sale solo únicamente si el equipo no dio ninguna orden en toda la sesión.</>}
      </p>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}{msg.again && <> <button type="button" className="btn small" disabled={busy} onClick={msg.again.go}>{msg.again.label}</button> <button type="button" className="btn small ghost" onClick={() => setMsg(null)}>No</button></>}</div>}
      <div className="boss-cars">
        {cars.map((c) => {
          const name = info?.[c.driver_id]?.name ?? `#${c.driver_id}`;
          const now = wall.at(c.driver_id) ?? c;
          const wear = now.wear_pct ?? c.wear_pct ?? 0;
          // Juegos: n = nuevos que quedan, u = vueltas de cada usado, cap/took = cupo de nuevos de esta sesión
          const bag = c.sets?.n ? c.sets : c.sets ? { n: c.sets } : null;
          // Si no elegiste el juego: nuevo, salvo que de ese compuesto sólo queden usados
          const fo = { ...f(c.driver_id) };
          if (form[c.driver_id]?.set == null && bag?.u && !(bag.n?.[fo.tyre] > 0) && bag.u[fo.tyre]?.length) fo.set = 'used';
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
                  {now.tyre_c != null && c.on_track && <span title="Temperatura de la goma. Fría no agarra; pasada de temperatura patina y se gasta más." style={{ color: now.tyre_c - TYRE_OPT[c.tyre] > 7 ? 'var(--red)' : now.tyre_c - TYRE_OPT[c.tyre] < -8 ? '#4aa3ff' : undefined }}>🌡 Goma {now.tyre_c} °C{now.tyre_c - TYRE_OPT[c.tyre] > 7 ? ' (caliente)' : now.tyre_c - TYRE_OPT[c.tyre] < -8 ? ' (fría)' : ''}</span>}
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
                  {c.tyre && !c.is_out && <p className="boss-sets" aria-label="Juego puesto">Puesto: <span><i style={{ background: TYRES[c.tyre][1] }} />{TYRES[c.tyre][0]} {c.age > 0 ? `${c.age}v` : 'nuevo'}</span> <small className="faint">(no está sumado arriba)</small></p>}
                </>
              )}
              {c.pending_go && (
                <p className="msg ok" style={{ margin: 0, fontSize: '0.85rem' }}>
                  ⏳ Orden pendiente: sale con {TYRES[c.pending_go.tyre]?.[0] ?? 'el compuesto elegido'}{c.pending_go.set === 'used' ? ' (usado)' : c.pending_go.set === 'keep' ? ' (el que tiene puesto)' : c.pending_go.set === 'new' ? ' (nuevo)' : ''}, {c.pending_go.kind === 'long' ? 'tanda larga' : 'vuelta rápida'}, {c.pending_go.laps ? `${c.pending_go.laps} vueltas` : 'hasta que lo llames'}. Sale apenas pueda (en boxes, después de la vuelta de entrada).
                </p>
              )}
              <div className="seg boss-mode" role="group" aria-label={`Modo de ${name}`}>
                <button className={!c.manual ? 'on' : ''} aria-pressed={!c.manual} disabled={busy || c.is_out || !may(main, c.driver_id)} onClick={() => send(c.driver_id, 'auto', null, `${name} vuelve a automático (IA).`)}>Automático (IA)</button>
                <button className={c.manual ? 'on' : ''} aria-pressed={c.manual} disabled={busy || c.is_out || !may(main, c.driver_id)} onClick={() => send(c.driver_id, 'manual', null, `Ahora decidís vos por ${name}.`)}>Lo decido yo</button>
              </div>
              {!may(main, c.driver_id) && !c.is_out && <p className="faint" style={{ margin: 0, fontSize: '0.82rem' }}>{race ? 'Las paradas de este auto no las manejás vos.' : 'No tenés permiso para mandarlo a pista ni a boxes.'}{race && !c.manual && may('ritmo', c.driver_id) ? ' Para darle ritmo o batería, tu jefe lo tiene que pasar a «Lo decido yo».' : ''}</p>}
              {c.manual && !c.is_out && (race || may('pista', c.driver_id)) && (race ? (
                <div className="boss-actions">
                  {may('boxes', c.driver_id) && <>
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
                  {/* Dos botones fijos: antes era uno solo que cambiaba y se podía pedir otra parada queriendo cancelar */}
                  <button className="btn small" disabled={busy || c.box_pending} onClick={() => send(c.driver_id, 'box', { tyre: fo.tyre, ...(bag ? { set: fo.set === 'used' ? 'used' : 'new' } : {}) }, `${name} para al final de esta vuelta.`)}>{c.box_pending ? 'Parada pedida' : 'Box, box'}</button>
                  <button className="btn small ghost" disabled={busy || !c.box_pending} onClick={() => send(c.driver_id, 'cancel_box', null, `Parada cancelada: ${name} sigue en pista.`)}>Cancelar parada</button>
                  </>}
                  {may('retirar', c.driver_id) && <button className="btn small ghost" disabled={busy} onClick={() => { if (confirm(`¿Retirar a ${name}?\n\nEntra a boxes al terminar la vuelta y abandona la carrera (DNF), sin seguir gastando componentes.`)) send(c.driver_id, 'retire', null, `${name} se retira: entra a boxes y abandona.`); }}>Retirar auto</button>}
                  {c.battery != null && may('ritmo', c.driver_id) && (
                    <div className="seg" role="group" aria-label="ERS">
                      {Object.entries(ERS).map(([k, l]) => <button key={k} className={c.ers === k ? 'on' : ''} disabled={busy} onClick={() => send(c.driver_id, 'ers', k, `ERS: ${l.toLowerCase()}.`)}>{l}</button>)}
                    </div>
                  )}
                  {may('ritmo', c.driver_id) && <div className="seg" role="group" aria-label="Ritmo">
                    {PACE.map(([k, l]) => <button key={k} className={c.pace === k ? 'on' : ''} disabled={busy} onClick={() => send(c.driver_id, 'pace', k, `Ritmo: ${l.toLowerCase()}.`)}>{l}</button>)}
                  </div>}
                </div>
              ) : c.on_track ? (
                <div className="boss-actions">
                  {c.box_pending ? <><span className="faint">Entra a boxes al terminar la vuelta.</span>{sim.input?.features?.cancel_v2 && <button className="btn small ghost" disabled={busy} onClick={() => send(c.driver_id, 'cancel_box', null, `Parada cancelada: ${name} sigue en pista (si llega antes de terminar la vuelta).`)}>Cancelar parada</button>}</>
                    : c.lap_kind === 'in' ? <span className="faint">Está volviendo a boxes en esta vuelta.</span>
                    : <><button className="btn small" disabled={busy} onClick={() => send(c.driver_id, 'box', null, `${name} entra a boxes al terminar la vuelta que está haciendo. Ojo: la transmisión va unos segundos atrasada; si ya cruzó la meta, completa una vuelta más antes de entrar (como en la F1: la entrada a boxes está antes de la línea).`)}>Entrar a boxes</button>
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
              {race && !c.is_out && canAny(me, ['boxes', 'estrategia'], c.driver_id) && <SealedStrategy simId={sim.id} driver={c.driver_id} sets={bag} />}
            </article>
          );
        })}
      </div>
      {sim.input?.features?.team_orders !== false && (() => {
        // El compañero cuenta aunque su auto no se vea (piloto con permiso sobre uno solo): la orden es para el que la recibe
        const team = sim.input.drivers.find((d) => d.id === cars[0].driver_id)?.team_id;
        const mates = sim.input.drivers.filter((d) => d.team_id === team && !cars.some((c) => c.driver_id === d.id)).map((d) => ({ driver_id: d.id }));
        const alive = [...cars, ...mates].filter((c) => !c.is_out);
        if (alive.length < 2) return null;
        const nm = (id) => info?.[id]?.name ?? `#${id}`;
        const pairs = alive.flatMap((a) => alive.filter((b) => b.driver_id !== a.driver_id).map((b) => [a.driver_id, b.driver_id])).filter(([a]) => may('equipo', a));
        if (!pairs.length) return null;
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
                  {alive.filter((c) => may('equipo', c.driver_id)).map((c) => <button key={'x' + c.driver_id} className="btn small ghost" disabled={busy} onClick={() => send(c.driver_id, 'tow', { for: null }, `${nm(c.driver_id)} deja de dar rebufo.`)}>{nm(c.driver_id)}: cortar rebufo</button>)}
                </div>
              </>
            )}
          </div>
        );
      })()}
      {sim.input?.features?.team_radios && (() => {
        const alive = cars.filter((c) => !c.is_out && may('equipo', c.driver_id));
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
          if (p.kind && !(await send(c.driver_id, p.kind, p.value, `📻 «${p.txt}» aplicada para ${nm(c.driver_id)}.`))) return; // si la orden no entró, tampoco se manda la radio
          await send(c.driver_id, 'radio', { text: p.txt }, `📻 «${p.txt}» para ${nm(c.driver_id)}.`);
        };
        return (
          <div className="boss-radios">
            <h3 className="h4" style={{ margin: '12px 0 4px' }}>Radios rápidas</h3>
            <p className="faint" style={{ margin: '0 0 6px', fontSize: '0.82rem' }}>En carrera también aplican la orden (ritmo o defensa) además del mensaje por radio. Atacar mejora el ritmo pero aumenta el riesgo de error.</p>
            {alive.map((c) => (
              <div key={'r' + c.driver_id} className="btn-row" style={{ alignItems: 'center', marginBottom: 6 }}>
                <strong style={{ minWidth: 120 }}>{nm(c.driver_id)}</strong>
                {presets.filter((p) => p.kind !== 'pace' || may('ritmo', c.driver_id)).map((p) => <button key={p.txt} type="button" className="btn small ghost" disabled={busy} onClick={() => radioPreset(c, p)}>{p.txt}</button>)}
              </div>
            ))}
          </div>
        );
      })()}
    </section>
  );
}
