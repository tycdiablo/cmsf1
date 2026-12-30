import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { MODES, TYRES, CLASSES, CIRCUITS, clock } from '../sim/endurance';

const hm = (s) => (s > 9e5 ? 'sin límite' : `${Math.floor(s / 3600)} h ${String(Math.floor(s / 60) % 60).padStart(2, '0')}`);

function Bar({ label, v, text, warn }) {
  return <div className="en-bar"><span>{label}</span><b className="tnum">{text}</b><i><em style={{ width: `${Math.max(0, Math.min(100, v))}%` }} className={warn ? 'warn' : ''} /></i></div>;
}

/** Muro de un auto: parar, ritmo, plan. Lo ve y lo maneja sólo su equipo. */
export default function EnduroWall({ entry, circuit, data, started, now, reload }) {
  const w = data.wall, k = CLASSES[entry.cls], C = CIRCUITS[circuit], names = entry.drivers.map((d) => d.n), base = { stints: C.stints, tyres: 0, sc: true, rain: true, repair: true, brakes: true, order: [], slick: null };
  const [box, setBox] = useState({ tyre: '', driver: '', fuel: '', repair: false, brakes: false });
  const [plan, setPlan] = useState(null), [msg, setMsg] = useState(null), [busy, setBusy] = useState(false), [quit, setQuit] = useState(false);
  const cur = plan ?? { ...base, ...(data.plan ?? {}), ...(w?.plan ?? {}) };
  const send = async (kind, value = {}, ok = 'Orden enviada.') => {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('endurance_order', { p_entry: entry.id, p_kind: kind, p_value: value });
    setBusy(false); setMsg(error ? { err: 1, t: error.message } : { t: ok }); if (!error) { if (kind === 'plan') setPlan(null); setTimeout(reload, started ? 7000 : 0); }
  };
  const doBox = (when) => send('box', { when, ...(box.tyre && { tyre: box.tyre }), ...(box.driver !== '' && { driver: Number(box.driver) }), ...(box.fuel && { fuel: Number(box.fuel) }), repair: box.repair, brakes: box.brakes }, when === 'now' ? 'Box, box: entra al terminar la vuelta.' : 'Anotado para la próxima parada.');
  const setP = (x) => setPlan({ ...cur, ...x }), set = (x) => setBox({ ...box, ...x });
  const over = w && ['out', 'fin'].includes(w.s), inPit = w && ['pit', 'gar'].includes(w.s);
  const order = cur.order?.length ? cur.order : names.map((_, i) => i);
  return (
    <section className="panel pad en-wall" style={{ '--team': entry.color }}>
      <h3 className="h3">Muro · #{entry.num} {entry.team}</h3>
      {started && !w && <p className="muted">Esperando los datos del auto…</p>}
      {w && !over && (
        <>
          <p className="en-state">{inPit ? <b>{w.s === 'gar' ? '🔧 En el garaje' : '🛞 En boxes'}: sale en {Math.max(0, w.back - now)} s</b> : <>Maneja <b>{names[w.d] ?? 'Piloto 1'}</b> · turno {w.dl} · {k.slicks.length === 1 && w.ty === 'M' ? 'goma de seco' : `goma ${TYRES[w.ty].toLowerCase()}`} · ritmo {MODES[w.mode].toLowerCase()}</>}</p>
          <div className="en-bars">
            <Bar label="Nafta" v={w.fuel} text={`${w.fuel} % · ${w.fuelLaps} v`} warn={w.fuelLaps <= 2} />
            <Bar label="Desgaste de gomas" v={w.wear} text={`${w.wear} %`} warn={w.wear > 85} />
            <Bar label="Temperatura de gomas" v={w.heat} text={w.heat > 85 ? 'en ventana' : w.heat > 45 ? 'calentando' : 'frías'} warn={w.heat < 45} />
            <Bar label="Desgaste de frenos" v={w.brk} text={`${w.brk} %`} warn={w.brk > 85} />
          </div>
          {w.fix && <p className="msg err">Problema: {w.fix.n}. Arreglarlo lleva unos {w.fix.s < 100 ? `${w.fix.s} s` : `${Math.round(w.fix.s / 60)} min`}{w.fix.loss ? ` y perdés ${String(w.fix.loss).replace('.', ',')} s por vuelta` : ''}.</p>}
          {w.pen > 0 && <p className="msg err">Tenés {w.pen} s de penalización: se cumplen en la próxima parada.</p>}
          {w.box && <p className="msg ok">{w.box.when === 'fuel' ? 'Pedido anotado para la próxima parada.' : 'Entra a boxes al terminar esta vuelta.'}</p>}
          <fieldset className="en-box"><legend>Parada</legend>
            <label>Gomas<select value={box.tyre} onChange={(e) => set({ tyre: e.target.value })}><option value="">Que decida el equipo</option>{w.slicks.map((t) => <option key={t} value={t}>{w.slicks.length > 1 ? `${TYRES[t]}s nuevas` : 'Nuevas de seco'}</option>)}<option value="L">De lluvia</option><option value="no">No cambiar</option></select></label>
            <label>Piloto<select value={box.driver} onChange={(e) => set({ driver: e.target.value })}><option value="">Que decida el equipo</option>{names.map((n, i) => <option key={i} value={i}>{n} (puede {hm(w.dr[i]?.left ?? 0)})</option>)}</select></label>
            <label>Nafta<select value={box.fuel} onChange={(e) => set({ fuel: e.target.value })}><option value="">La que haga falta</option><option value="1">Tanque lleno</option><option value="0.75">Hasta 75 %</option><option value="0.5">Hasta 50 %</option><option value="0.25">Hasta 25 %</option></select></label>
            <label className="ck"><input type="checkbox" checked={box.brakes} onChange={(e) => set({ brakes: e.target.checked })} />Cambiar frenos (+{k.brakes} s)</label>
            {w.fix && <label className="ck"><input type="checkbox" checked={box.repair} onChange={(e) => set({ repair: e.target.checked })} />Arreglar {w.fix.n}</label>}
            <div className="btn-row"><button className="btn small" disabled={busy || inPit} onClick={() => doBox('now')}>Box, box</button><button className="btn small ghost" disabled={busy || inPit} onClick={() => doBox('fuel')}>En la próxima parada</button><button className="btn small ghost" disabled={busy || !w.box} onClick={() => send('cancel', {}, 'Parada cancelada.')}>Cancelar parada</button></div>
          </fieldset>
        </>
      )}
      {over && <p className="muted">{w.s === 'fin' ? 'Terminó la carrera.' : 'El auto abandonó.'}</p>}
      {!over && (
        <>
          <div className="en-row"><span>Ritmo</span><div className="seg">{Object.entries(MODES).map(([m, n]) => <button key={m} type="button" className={(w?.mode ?? data.mode ?? 'normal') === m ? 'on' : ''} disabled={busy} onClick={() => send('mode', { mode: m }, `Ritmo: ${n.toLowerCase()}.`)}>{n}</button>)}</div></div>
          <div className="en-row"><span>Quién decide las paradas</span><div className="seg"><button type="button" className={!(w?.man ?? data.man) ? 'on' : ''} disabled={busy} onClick={() => send('manual', { on: false }, 'Maneja el automático con tu plan.')}>El automático</button><button type="button" className={(w?.man ?? data.man) ? 'on' : ''} disabled={busy} onClick={() => send('manual', { on: true }, 'Decidís vos. Si se queda sin nafta, entra igual.')}>Yo</button></div></div>
          <details open={!started}><summary>Plan de carrera (vale mientras no estás)</summary>
            <div className="en-plan">
              <label>Cada piloto maneja<select value={cur.stints} onChange={(e) => setP({ stints: Number(e.target.value) })}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} {n === 1 ? 'tanque' : 'tanques'} seguidos</option>)}</select></label>
              <label>Cambiar gomas<select value={cur.tyres} onChange={(e) => setP({ tyres: Number(e.target.value) })}><option value={0}>Según el desgaste</option>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>Cada {n} {n === 1 ? 'parada' : 'paradas'}</option>)}</select></label>
              {k.slicks.length > 1 && <label>Compuesto<select value={cur.slick ?? ''} onChange={(e) => setP({ slick: e.target.value || null })}><option value="">Según la temperatura</option>{k.slicks.map((t) => <option key={t} value={t}>{TYRES[t]}</option>)}</select></label>}
              {[['sc', 'Aprovechar el Safety Car para parar'], ['rain', 'Cambiar de goma si llueve o se seca'], ['repair', 'Arreglar los daños si conviene'], ['brakes', 'Cambiar los frenos antes de que se gasten']].map(([q, t]) => <label key={q} className="ck"><input type="checkbox" checked={!!cur[q]} onChange={(e) => setP({ [q]: e.target.checked })} />{t}</label>)}
              {names.length > 1 && <div className="en-order"><span>Orden de los pilotos</span><ol>{order.map((d, i) => <li key={d}>{names[d]}{i > 0 && <button type="button" className="btn small ghost" aria-label={`Subir a ${names[d]}`} onClick={() => { const o = [...order]; [o[i - 1], o[i]] = [o[i], o[i - 1]]; setP({ order: o }); }}>↑</button>}</li>)}</ol></div>}
              <button className="btn small" disabled={busy || (started && !plan)} onClick={() => send('plan', { ...cur, order, ...(started ? {} : { first: order[0] }) }, 'Plan guardado.')}>Guardar plan</button>
            </div>
          </details>
        </>
      )}
      {msg && <div className={`msg ${msg.err ? 'err' : 'ok'}`} role="status">{msg.t}</div>}
      {w && <details><summary>Pilotos y radio</summary><ul className="en-log">{names.map((n, i) => <li key={n}><b>{n}</b>: manejó {hm(w.dr[i]?.t ?? 0)}, ahora puede {hm(w.dr[i]?.left ?? 0)} más</li>)}</ul><ul className="en-log">{[...w.log].reverse().map(([t, x], i) => <li key={i}><span className="tnum faint">{clock(t)}</span> {x}</li>)}</ul></details>}
      {started && w && !over && <p className="en-quit">{quit ? <>¿Retirar el auto? No se puede deshacer. <button className="btn small danger" onClick={() => { setQuit(false); send('retire', {}, 'El auto se retira.'); }}>Sí, retirarlo</button> <button className="btn small ghost" onClick={() => setQuit(false)}>No</button></> : <button className="link-btn" onClick={() => setQuit(true)}>Retirar el auto</button>}</p>}
    </section>
  );
}
