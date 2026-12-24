import { useAuth } from '../lib/auth';
import { isBoss } from '../lib/deleg';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';

export const SETUP = [
  ['front_wing', 'Alerón delantero'], ['rear_wing', 'Alerón trasero'], ['ride_height', 'Altura del auto'], ['suspension', 'Rigidez de suspensión'],
  ['differential', 'Diferencial'], ['brake_bias', 'Reparto de frenada'], ['tyre_pressure', 'Presión de neumáticos'], ['gearing', 'Relación de marchas'],
];
const HINT = { subir: 'subilo', bajar: 'bajalo', ok: 'está bien' };

/** Presets de partida (0–100 en cada parámetro). Son un punto de arranque: cada piloto tiene su ideal secreto. */
export const PRESETS = {
  velocidad: { label: 'Alta velocidad', v: { front_wing: 28, rear_wing: 22, ride_height: 40, suspension: 60, differential: 55, brake_bias: 55, tyre_pressure: 55, gearing: 75 } },
  equilibrado: { label: 'Equilibrado', v: { front_wing: 50, rear_wing: 50, ride_height: 50, suspension: 50, differential: 50, brake_bias: 52, tyre_pressure: 50, gearing: 50 } },
  carga: { label: 'Mucha carga aerodinámica', v: { front_wing: 74, rear_wing: 78, ride_height: 45, suspension: 45, differential: 45, brake_bias: 50, tyre_pressure: 45, gearing: 30 } },
  callejero: { label: 'Callejero', v: { front_wing: 70, rear_wing: 72, ride_height: 62, suspension: 35, differential: 40, brake_bias: 48, tyre_pressure: 42, gearing: 28 } },
  lluvia: { label: 'Lluvia', v: { front_wing: 80, rear_wing: 82, ride_height: 68, suspension: 30, differential: 35, brake_bias: 46, tyre_pressure: 38, gearing: 40 } },
};
const STREET = /callejero|montecarlo|monaco|baku|marina-bay|jeddah|las-vegas|miami/;
export function recommendedPreset(circuit) {
  if (!circuit) return 'equilibrado';
  if (STREET.test(circuit.slug ?? '')) return 'callejero';
  return circuit.kind === 'velocidad' ? 'velocidad' : circuit.kind === 'lento' ? 'carga' : 'equilibrado';
}

/**
 * Editor de setup de un auto para una carrera (fin de semana). Lo usa el jefe en Mi equipo (antes de las sesiones)
 * y en la página en vivo de prácticas y tests. Se congela cuando arranca la clasificación (parc fermé, lo controla la base).
 */
export default function SetupEditor({ raceId, drivers, circuit, compact = false }) {
  const { me } = useAuth();
  const [driver, setDriver] = useState(drivers[0]?.id ?? '');
  const [saved, setSaved] = useState(null);
  const [parc, setParc] = useState(null); // parc fermé de esta carrera
  const [vals, setVals] = useState({});
  const [fb, setFb] = useState(null);
  const [ai, setAi] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [bad, setBad] = useState(false); // no se pudo leer el setup guardado: no se deja pisar con los valores del medio
  const turn = useRef(0); // piloto en pantalla: una respuesta que llega tarde no se aplica a otro
  const rec = recommendedPreset(circuit);
  // Punto de partida de ESTE circuito (mig 136, desde Portugal); antes, el preset por tipo de pista
  const [own, setOwn] = useState(null);
  const start = own ? { label: `Recomendado para ${circuit?.name ?? 'este circuito'}`, v: own } : PRESETS[rec];

  useEffect(() => {
    let alive = true;
    turn.current += 1;
    setFb(null); setAi(null); setMsg(null); setBad(false);
    if (!driver || !raceId) return undefined;
    supabase.from('car_setups').select('setup').eq('race_id', raceId).eq('driver_id', Number(driver)).maybeSingle()
      .then(({ data, error }) => { if (!alive) return; if (error) { setBad(true); setMsg({ err: true, t: `No se pudo leer el setup guardado (${error.message}). Recargá la página antes de cambiarlo.` }); return; } setSaved(data?.setup ?? null); setVals(Object.fromEntries(SETUP.map(([k]) => [k, data?.setup?.[k] ?? 50]))); });
    return () => { alive = false; };
  }, [driver, raceId]);

  useEffect(() => {
    let alive = true;
    setOwn(null);
    if (raceId) supabase.rpc('setup_circuit', { p_race: raceId }).then(({ data }) => { if (alive) setOwn(data ?? null); });
    return () => { alive = false; };
  }, [raceId]);

  useEffect(() => {
    let alive = true;
    if (raceId) supabase.rpc('parc_ferme_info', { p_race: raceId }).then(({ data }) => { if (alive) setParc(data ?? null); });
    return () => { alive = false; };
  }, [raceId, saved]);

  if (!drivers.length || !raceId) return null;
  const pit = parc?.active && parc.can_break ? parc.session : null;
  const ses = pit === 'sprint' ? 'la sprint' : 'la carrera';
  const changed = () => !!saved && SETUP.some(([k]) => (saved[k] ?? 50) !== vals[k]);
  const run = async (fn, ok) => {
    setBusy(true); setMsg(null);
    try { const r = await fn(); if (ok) setMsg({ t: ok }); return r; } catch (e) { setMsg({ err: true, t: e.message }); return null; } finally { setBusy(false); }
  };
  const doSave = () => run(async () => {
    const { data: now } = await supabase.rpc('parc_ferme_info', { p_race: raceId });
    const p = now?.active && now.can_break ? now.session : null;
    if (p && !window.confirm(`🚧 El parc fermé está cerrado.\n\nSi cambiás el setup, ${drivers.find((x) => x.id === Number(driver))?.name ?? 'el piloto'} larga ${p === 'sprint' ? 'la sprint' : 'la carrera'} desde la calle de boxes. No se puede deshacer. ¿Lo cambiás igual?`)) throw new Error('No se cambió nada: el setup sigue como estaba.');
    const { error } = await supabase.rpc('save_setup', { p_race: raceId, p_driver: Number(driver), p_values: vals, ...(p ? { p_break: true } : {}) });
    if (error) throw error;
    setSaved(vals);
  }, 'Setup guardado. Vale para las sesiones que se larguen desde ahora.');
  const save = () => (parc?.active && saved && !changed() ? setMsg({ t: 'No cambiaste nada: el setup guardado es el mismo.' }) : doSave());
  const feedback = () => run(async () => {
    const mine = turn.current;
    const { data, error } = await supabase.rpc('setup_feedback', { p_race: raceId, p_driver: Number(driver) });
    if (mine !== turn.current) return;
    if (error) throw error;
    setFb(data);
  });
  const askAi = () => run(async () => {
    const mine = turn.current;
    // Un reintento ante fallos de red del gateway (la generación puede tardar y saturar el modelo)
    let data = null, error = null;
    for (let intento = 0; intento < 2 && !data; intento++) {
      ({ data, error } = await supabase.functions.invoke('ai-assist', { body: { kind: 'setup_help', race_id: raceId, driver_id: Number(driver), current: vals } }));
      if (!error && !data?.error) break;
      if (error && !String(error.message || '').includes('Failed to send')) break;
      data = null;
    }
    if (mine !== turn.current) return;
    if (error || data?.error) {
      // Si la IA no responde, se cae al preset recomendado para el circuito
      let detalle = data?.error ?? null;
      if (!detalle && error) { try { detalle = (await error.context.json()).error ?? null; } catch { /* sin cuerpo */ } }
      detalle = detalle ?? (String(error?.message || '').includes('Failed to send') ? 'no se pudo contactar la función de IA' : error?.message) ?? 'error desconocido';
      setVals({ ...start.v });
      setAi({ fallback: true, text: `La IA no respondió (${detalle}). Te cargué el preset recomendado: ${start.label}.` });
      return;
    }
    setVals(Object.fromEntries(SETUP.map(([k]) => [k, Math.max(0, Math.min(100, Math.round(Number(data.values?.[k] ?? vals[k] ?? 50))))])));
    setAi({ text: data.explanation, preset: data.preset });
  }, null);

  return (
    <div className={'setup-editor' + (compact ? ' compact' : '')}>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      {pit && <div className="msg err">🚧 Parc fermé cerrado: si cambiás el setup, ese auto larga {ses} desde la calle de boxes.</div>}
      <div className="setup-top">
        <div className="field"><label htmlFor="se-d">Piloto</label>
          <select id="se-d" value={driver} onChange={(e) => setDriver(e.target.value)}>{drivers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
        <div className="field"><label htmlFor="se-p">Preset</label>
          <select id="se-p" value="" onChange={(e) => e.target.value && setVals({ ...(e.target.value === 'own' ? own : PRESETS[e.target.value].v) })}>
            <option value="">Elegí un punto de partida…</option>
            {own && <option value="own">{start.label}</option>}
            {Object.entries(PRESETS).map(([k, p]) => <option key={k} value={k}>{p.label}{!own && k === rec ? ' (recomendado para este circuito)' : ''}</option>)}
          </select></div>
      </div>
      <div className="setup-grid">
        {SETUP.map(([k, label]) => (
          <div key={k} className="field">
            <label htmlFor={'se-' + k}>{label}: <b>{vals[k] ?? 50}</b></label>
            <input id={'se-' + k} type="range" min="0" max="100" value={vals[k] ?? 50} onChange={(e) => setVals({ ...vals, [k]: Number(e.target.value) })} />
            {fb?.available && fb.hints?.[k] && <span className={'hint fb-' + fb.hints[k].dir}>{fb.hints[k].dir === 'ok' ? 'El piloto: está bien así.' : `El piloto: ${HINT[fb.hints[k].dir]} ${fb.hints[k].mag}.`}</span>}
          </div>
        ))}
      </div>
      {fb && !fb.available && !fb.limite && <p className="muted">El piloto todavía no probó el auto: su opinión se habilita después de la primera práctica.</p>}
      {fb?.limite && <p className="muted">Ya usaste las consultas de {drivers.find((x) => x.id === Number(driver))?.name ?? 'este piloto'}: se suma una con cada práctica.{fb.available ? ' Esto es lo último que dijo, sobre el setup que tenía en ese momento.' : ''}</p>}
      {fb?.available && <p className="muted">Sensación general {fb.limite ? 'en esa consulta' : 'con el setup guardado'}: <strong>{fb.band}</strong>.{!fb.limite && fb.left != null ? ` Consultas que te quedan: ${fb.left}.` : ''}</p>}
      {ai && <div className={'msg ' + (ai.fallback ? 'err' : 'ok') + ' setup-ai'}><strong>🤖 Asistente de setup:</strong> {ai.text}{!ai.fallback && <> <em className="faint">Revisalo y guardalo si te convence.</em></>}</div>}
      <div className="btn-row">
        <button className="btn" disabled={busy || bad} onClick={save}>{changed() ? 'Guardar cambios' : 'Guardar setup'}</button>
        {isBoss(me) && <button className="btn ghost" disabled={busy} onClick={askAi}>{busy ? 'Pensando…' : 'Pedir ayuda a la IA'}</button>}
        <button className="btn ghost" disabled={busy} onClick={feedback}>Pedir opinión al piloto</button>
      </div>
      <p className="faint">El piloto opina sobre el setup guardado una vez por cada práctica (las que no uses se acumulan). Guardá los cambios antes de preguntarle. La ayuda de la IA también usa esa opinión.</p>
    </div>
  );
}
