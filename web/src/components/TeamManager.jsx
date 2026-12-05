import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useBase } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { useFlags } from '../lib/features';
import { TYRE } from '../lib/sim';
import { Loading, Name } from './ui';

const SETUP = [
  ['front_wing', 'Alerón delantero'], ['rear_wing', 'Alerón trasero'], ['ride_height', 'Altura del auto'], ['suspension', 'Rigidez de suspensión'],
  ['differential', 'Diferencial'], ['brake_bias', 'Reparto de frenada'], ['tyre_pressure', 'Presión de neumáticos'], ['gearing', 'Relación de marchas'],
];
const SESSIONS = { practica1: 'Práctica 1', practica2: 'Práctica 2', practica3: 'Práctica 3', clasificacion: 'Clasificación', clasificacion_sprint: 'Clasificación sprint' };
const HINT = { subir: 'subilo', bajar: 'bajalo', ok: 'está bien' };
const DRY = ['S', 'M', 'H'];

function Block({ title, hint, children }) {
  return (
    <section className="panel pad manager-block">
      <h2 className="h3" style={{ marginTop: 0 }}>{title}</h2>
      {hint && <p className="faint" style={{ marginTop: 0 }}>{hint}</p>}
      {children}
    </section>
  );
}

/** Herramientas del jefe de equipo: mejoras on/off, piezas, setup, salidas a pista y estrategia. Cada bloque se prende desde Panel → Funciones. */
export default function TeamManager({ season, teamId, parcActive, onChange }) {
  const base = useBase();
  const flags = useFlags();
  const f = (k) => !!flags.data?.[k]?.enabled;
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const q = useQuery(`mgr:${teamId}:${season.id}`, async () => {
    const [projects, catalog, units, entries, races, settings] = await Promise.all([
      supabase.from('rd_projects').select('*').eq('season_id', season.id).eq('team_id', teamId).then(must),
      supabase.from('rd_catalog').select('*').order('area').order('part').order('level').then(must),
      supabase.from('part_units').select('*').eq('season_id', season.id).eq('team_id', teamId).order('id', { ascending: false }).then(must).catch(() => []),
      supabase.from('season_entries').select('driver_id').eq('season_id', season.id).eq('team_id', teamId).then(must),
      supabase.from('races').select('id, name, round, starts_at, status, laps, circuit_id').eq('season_id', season.id).order('round').then(must),
      supabase.from('settings').select('race_distance_pct, parc_ferme_hours').single().then(must),
    ]);
    const next = races.find((r) => r.status !== 'terminada');
    const [sessions, setups, plans, strategies] = next ? await Promise.all([
      supabase.from('race_sessions').select('session, starts_at').eq('race_id', next.id).then(must),
      supabase.from('car_setups').select('*').eq('race_id', next.id).then(must).catch(() => []),
      supabase.from('session_plans').select('*').eq('race_id', next.id).then(must).catch(() => []),
      supabase.from('race_strategies').select('*').eq('race_id', next.id).then(must).catch(() => []),
    ]) : [[], [], [], []];
    return { projects, catalog, units, entries, next, sessions, setups, plans, strategies, settings };
  }, [teamId, season.id]);

  const call = async (fn, ok) => {
    setBusy(true); setMsg(null);
    const { data, error } = await fn();
    setBusy(false);
    if (error) { setMsg({ err: true, t: error.message }); return null; }
    setMsg({ t: ok }); q.reload(); onChange?.();
    return data ?? true;
  };

  if (flags.loading || q.loading || !base.data) return <div style={{ marginTop: 24 }}><Loading rows={3} /></div>;
  if (!q.data) return null;
  const d = q.data, b = base.data;
  const any = ['upgrade_toggle', 'parts', 'setups', 'session_control', 'tow', 'race_strategy'].some(f);
  if (!any) return null;
  const drivers = d.entries.map((e) => b.driver[e.driver_id]).filter(Boolean);
  const cat = (id) => d.catalog.find((c) => c.id === id);
  const installed = d.projects.filter((p) => p.status === 'instalada');
  const finished = d.projects.filter((p) => ['lista', 'instalada'].includes(p.status)).map((p) => cat(p.catalog_id));
  const canMake = d.catalog.filter((c) => finished.some((x) => x && x.area === c.area && x.part === c.part && x.level >= c.level));
  const sessions = d.sessions.filter((s) => SESSIONS[s.session]).sort((a, c) => new Date(a.starts_at) - new Date(c.starts_at));

  return (
    <div className="manager" style={{ marginTop: 32 }}>
      <h2 className="display h2">Gestión del equipo</h2>
      <p className="muted" style={{ marginTop: 0 }}>Todo esto es opcional: lo que no toques lo decide la IA de los ingenieros.{d.next ? ` Próxima carrera: ${d.next.name}.` : ''}</p>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      <div className="grid" style={{ gap: 16 }}>
        {f('upgrade_toggle') && (
          <Block title="Mejoras instaladas" hint="Elegí cuáles usa el auto. Una mejora apagada no suma rendimiento (pero la plata ya está gastada). Se puede cambiar fuera del parc fermé.">
            {!installed.length ? <p className="muted">Todavía no instalaste ninguna mejora.</p> : (
              <ul className="toggles">
                {installed.map((p) => (
                  <li key={p.id}>
                    <span><strong>{cat(p.catalog_id)?.name}</strong> <span className="tag">{cat(p.catalog_id)?.area}</span></span>
                    <label className="switch"><input type="checkbox" checked={p.active} disabled={busy || parcActive} onChange={(e) => call(() => supabase.rpc('rd_toggle', { p_project: p.id, p_active: e.target.checked }), e.target.checked ? 'Mejora activada.' : 'Mejora desactivada.')} /><span>{p.active ? 'En uso' : 'Apagada'}</span></label>
                  </li>
                ))}
              </ul>
            )}
          </Block>
        )}

        {f('parts') && <PartsBlock d={d} canMake={canMake} cat={cat} busy={busy} parcActive={parcActive} call={call} />}

        {(f('setups') || f('session_control') || f('tow') || f('race_strategy')) && !d.next && <Block title="Fin de semana"><p className="muted">No hay una próxima carrera cargada.</p></Block>}

        {f('setups') && d.next && <SetupBlock d={d} drivers={drivers} busy={busy} call={call} />}
        {(f('session_control') || f('tow')) && d.next && <PlanBlock d={d} drivers={drivers} sessions={sessions} busy={busy} call={call} control={f('session_control')} tow={f('tow')} />}
        {f('race_strategy') && d.next && <StrategyBlock d={d} drivers={drivers} b={b} busy={busy} parcActive={parcActive} call={call} />}
      </div>
    </div>
  );
}

// ───────────── Piezas
function PartsBlock({ d, canMake, cat, busy, parcActive, call }) {
  const [sel, setSel] = useState('');
  const [qty, setQty] = useState(1);
  const c = cat(Number(sel));
  const live = d.units.filter((u) => u.status !== 'gastada');
  const ready = (u) => u.status === 'fabricando' && new Date(u.done_at) <= Date.now() ? 'stock' : u.status;
  return (
    <Block title="Piezas y fabricación" hint="Cuando terminás el diseño de una pieza en I+D, podés fabricar unidades de repuesto (15 % del costo cada una). Una pieza montada suma la mitad de su efecto y se gasta en cada carrera.">
      {canMake.length ? (
        <div className="form-row" style={{ alignItems: 'end' }}>
          <div className="field"><label htmlFor="pm-sel">Pieza</label>
            <select id="pm-sel" value={sel} onChange={(e) => setSel(e.target.value)}>
              <option value="">Elegí una pieza…</option>
              {canMake.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select></div>
          <div className="field"><label htmlFor="pm-qty">Unidades</label><input id="pm-qty" type="number" min="1" max="4" value={qty} onChange={(e) => setQty(Number(e.target.value))} /></div>
          <button className="btn" disabled={busy || parcActive || !sel} onClick={() => call(() => supabase.rpc('part_make', { p_catalog: Number(sel), p_qty: qty }), 'Fabricación en marcha.')}>
            Fabricar{c ? ` · $ ${((Math.round(c.cost * 0.15) * qty) / 1e6).toFixed(2)} M` : ''}
          </button>
        </div>
      ) : <p className="muted">Primero terminá el diseño de alguna pieza (Mejoras → I+D).</p>}
      {live.length > 0 && (
        <ul className="toggles" style={{ marginTop: 12 }}>
          {live.map((u) => {
            const st = ready(u);
            return (
              <li key={u.id}>
                <span><strong>{cat(u.catalog_id)?.name}</strong> <span className="tag">{st === 'fabricando' ? 'fabricando' : st === 'montada' ? 'montada' : 'en depósito'}</span>
                  <span className="bar" style={{ width: 120, display: 'inline-block', marginLeft: 8, verticalAlign: 'middle' }} aria-label={`Estado ${u.condition} %`}><i style={{ width: `${u.condition}%` }} /></span> <small className="faint">{u.condition} %</small></span>
                {st === 'stock' && <button className="btn small" disabled={busy || parcActive} onClick={() => call(() => supabase.rpc('part_use', { p_unit: u.id, p_use: true }), 'Pieza montada en el auto.')}>Usar</button>}
                {st === 'montada' && <button className="btn small ghost" disabled={busy || parcActive} onClick={() => call(() => supabase.rpc('part_use', { p_unit: u.id, p_use: false }), 'Pieza guardada en el depósito.')}>No usar</button>}
              </li>
            );
          })}
        </ul>
      )}
    </Block>
  );
}

// ───────────── Setup
function SetupBlock({ d, drivers, busy, call }) {
  const [driver, setDriver] = useState(drivers[0]?.id ?? '');
  const saved = d.setups.find((s) => s.driver_id === Number(driver))?.setup;
  const [vals, setVals] = useState({});
  const [fb, setFb] = useState(null);
  useEffect(() => { setVals(Object.fromEntries(SETUP.map(([k]) => [k, saved?.[k] ?? 50]))); setFb(null); }, [driver, saved]);
  if (!drivers.length) return null;
  const feedback = async () => {
    const r = await call(() => supabase.rpc('setup_feedback', { p_race: d.next.id, p_driver: Number(driver) }), 'El piloto dio su opinión.');
    if (r && r !== true) setFb(r);
  };
  return (
    <Block title="Setup del auto" hint="Cada piloto tiene su punto ideal en cada parámetro (es secreto). Probá en las prácticas y pedile su opinión. Un buen setup mejora el rendimiento; uno malo lo empeora. Se congela cuando arranca la clasificación (parc fermé).">
      <div className="field"><label htmlFor="su-d">Piloto</label>
        <select id="su-d" value={driver} onChange={(e) => setDriver(e.target.value)}>{drivers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
      <div className="setup-grid">
        {SETUP.map(([k, label]) => (
          <div key={k} className="field">
            <label htmlFor={'su-' + k}>{label}: <b>{vals[k] ?? 50}</b></label>
            <input id={'su-' + k} type="range" min="0" max="100" value={vals[k] ?? 50} onChange={(e) => setVals({ ...vals, [k]: Number(e.target.value) })} />
            {fb?.available && fb.hints?.[k] && <span className={'hint fb-' + fb.hints[k].dir}>{fb.hints[k].dir === 'ok' ? 'El piloto: está bien así.' : `El piloto: ${HINT[fb.hints[k].dir]} ${fb.hints[k].mag}.`}</span>}
          </div>
        ))}
      </div>
      {fb && !fb.available && <p className="muted">El piloto todavía no probó el auto: la opinión se habilita después de la primera práctica.</p>}
      {fb?.available && <p className="muted">Sensación general con el setup guardado: <strong>{fb.band}</strong>.</p>}
      <div className="btn-row">
        <button className="btn" disabled={busy} onClick={() => call(() => supabase.rpc('save_setup', { p_race: d.next.id, p_driver: Number(driver), p_values: vals }), 'Setup guardado.')}>Guardar setup</button>
        <button className="btn ghost" disabled={busy} onClick={feedback}>Pedir opinión al piloto</button>
        <button className="btn small dark" onClick={() => setVals(Object.fromEntries(SETUP.map(([k]) => [k, 50])))}>Volver al centro</button>
      </div>
    </Block>
  );
}

// ───────────── Salidas a pista y rebufo
function PlanBlock({ d, drivers, sessions, busy, call, control, tow }) {
  const [driver, setDriver] = useState(drivers[0]?.id ?? '');
  const [session, setSession] = useState(sessions[0]?.session ?? '');
  const cur = d.plans.find((p) => p.driver_id === Number(driver) && p.session === session);
  const [mode, setMode] = useState('auto');
  const [runs, setRuns] = useState([]);
  const [towFor, setTowFor] = useState('');
  const [towSeg, setTowSeg] = useState(3);
  useEffect(() => { setMode(cur?.mode ?? 'auto'); setRuns(cur?.runs ?? []); setTowFor(cur?.tow_for ?? ''); setTowSeg(cur?.tow_seg ?? 3); }, [driver, session, cur]);
  if (!drivers.length || !sessions.length) return control || tow ? <Block title="Salidas a pista y rebufo"><p className="muted">Las sesiones de este fin de semana todavía no están cargadas.</p></Block> : null;
  const quali = session.startsWith('clasificacion');
  const started = new Date(sessions.find((s) => s.session === session)?.starts_at) <= Date.now();
  const mates = drivers.filter((x) => x.id !== Number(driver));
  const upd = (i, k, v) => setRuns(runs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <Block title="Salidas a pista, boxes y rebufo" hint="Elegí cuándo sale cada piloto a pista y cuántas vueltas hace antes de volver a boxes, o dejalo en automático. En la clasificación, un piloto le puede dar rebufo al compañero en una tanda.">
      <div className="form-row">
        <div className="field"><label htmlFor="pl-d">Piloto</label><select id="pl-d" value={driver} onChange={(e) => setDriver(e.target.value)}>{drivers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
        <div className="field"><label htmlFor="pl-s">Sesión</label><select id="pl-s" value={session} onChange={(e) => setSession(e.target.value)}>{sessions.map((s) => <option key={s.session} value={s.session}>{SESSIONS[s.session]}</option>)}</select></div>
      </div>
      {started && <p className="msg err">Esa sesión ya empezó: el plan quedó cerrado.</p>}
      {control && (
        <>
          <div className="seg" role="group" aria-label="Modo">
            <button type="button" className={mode === 'auto' ? 'on' : ''} onClick={() => setMode('auto')}>Automático (IA)</button>
            <button type="button" className={mode === 'manual' ? 'on' : ''} onClick={() => { setMode('manual'); if (!runs.length) setRuns([{ seg: 1, at: 0.2, laps: 3, tyre: 'S' }]); }}>Lo decido yo</button>
          </div>
          {mode === 'manual' && (
            <div style={{ marginTop: 12 }}>
              {runs.map((r, i) => (
                <div key={i} className="run-row">
                  <strong>Salida {i + 1}</strong>
                  {quali && <label>Tanda<select value={r.seg} onChange={(e) => upd(i, 'seg', Number(e.target.value))}>{[1, 2, 3].map((x) => <option key={x} value={x}>Q{x}</option>)}</select></label>}
                  <label>Sale a los {Math.round(r.at * 100)} % {quali ? 'de la tanda' : 'de la sesión'}<input type="range" min="0" max="100" value={Math.round(r.at * 100)} onChange={(e) => upd(i, 'at', Number(e.target.value) / 100)} /></label>
                  {!quali && <label>Vueltas<input type="number" min="1" max="8" value={r.laps} onChange={(e) => upd(i, 'laps', Number(e.target.value))} /></label>}
                  <label>Neumático<select value={r.tyre} onChange={(e) => upd(i, 'tyre', e.target.value)}>{DRY.map((t) => <option key={t} value={t}>{TYRE[t].name}</option>)}</select></label>
                  <button type="button" className="btn small ghost" onClick={() => setRuns(runs.filter((_, j) => j !== i))}>Quitar</button>
                </div>
              ))}
              {runs.length < 6 && <button type="button" className="btn small dark" onClick={() => setRuns([...runs, { seg: 1, at: 0.5, laps: 3, tyre: 'M' }])}>Agregar salida</button>}
              <p className="faint" style={{ fontSize: '0.8rem' }}>Entre salida y salida el auto vuelve a boxes. Si dejás una tanda sin salidas, esa la decide la IA.</p>
            </div>
          )}
        </>
      )}
      {tow && quali && (
        <div className="form-row" style={{ marginTop: 12 }}>
          <div className="field"><label htmlFor="pl-t">Rebufo: {drivers.find((x) => x.id === Number(driver))?.name ?? 'este piloto'} se lo da a…</label>
            <select id="pl-t" value={towFor} onChange={(e) => setTowFor(e.target.value)}><option value="">Nadie</option>{mates.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
          <div className="field"><label htmlFor="pl-ts">En la tanda</label><select id="pl-ts" value={towSeg} onChange={(e) => setTowSeg(Number(e.target.value))}>{[1, 2, 3].map((x) => <option key={x} value={x}>Q{x}</option>)}</select></div>
        </div>
      )}
      <div className="btn-row" style={{ marginTop: 12 }}>
        <button className="btn" disabled={busy || started} onClick={() => call(() => supabase.rpc('save_session_plan', { p_race: d.next.id, p_session: session, p_driver: Number(driver), p_mode: control ? mode : 'auto', p_runs: runs, p_tow_for: tow && quali && towFor ? Number(towFor) : null, p_tow_seg: towSeg }), 'Plan guardado.')}>Guardar plan</button>
      </div>
    </Block>
  );
}

// ───────────── Estrategia de carrera
function StrategyBlock({ d, drivers, b, busy, parcActive, call }) {
  const [driver, setDriver] = useState(drivers[0]?.id ?? '');
  const cur = d.strategies.find((s) => s.driver_id === Number(driver));
  const [start, setStart] = useState('M');
  const [stops, setStops] = useState([{ pct: 0.45, tyre: 'H' }]);
  const [custom, setCustom] = useState(false);
  useEffect(() => {
    const c = cur?.plan === 'custom' ? cur.custom : null;
    setCustom(!!c); setStart(c?.start ?? 'M'); setStops(c?.stops?.length ? c.stops : [{ pct: 0.45, tyre: 'H' }]);
  }, [driver, cur]);
  const total = useMemo(() => {
    const circ = b.circuit[d.next.circuit_id];
    return d.next.laps ?? Math.max(5, Math.round(((circ?.laps ?? 57) * d.settings.race_distance_pct) / 100));
  }, [d.next, b, d.settings]);
  if (!drivers.length) return null;
  const upd = (i, k, v) => setStops(stops.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  const lapOf = (pct) => Math.max(1, Math.round(total * pct));
  const stints = (() => { let t = start, prev = 0; const out = []; for (const s of stops) { out.push([t, prev + 1, lapOf(s.pct)]); t = s.tyre; prev = lapOf(s.pct); } out.push([t, prev + 1, total]); return out; })();
  const valid = stops.every((s, i) => s.pct > (i ? stops[i - 1].pct + 0.05 : 0.05) && s.pct <= 0.92);
  return (
    <Block title="Estrategia de carrera" hint={`Antes de largar elegís neumáticos y paradas de cada piloto (la carrera tiene ${total} vueltas), o la dejás en automático y la calculan los ingenieros.`}>
      <div className="field"><label htmlFor="st-d">Piloto</label>
        <select id="st-d" value={driver} onChange={(e) => setDriver(e.target.value)}>{drivers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
      <p className="muted" style={{ margin: '4px 0 8px' }}>Ahora: <strong>{cur ? (cur.plan === 'custom' ? 'a medida' : cur.plan === 'auto' ? 'automática' : `plan ${cur.plan}`) : 'automática'}</strong></p>
      <div className="seg" role="group" aria-label="Modo de estrategia">
        <button type="button" className={!custom ? 'on' : ''} onClick={() => setCustom(false)}>Automática (IA)</button>
        <button type="button" className={custom ? 'on' : ''} onClick={() => setCustom(true)}>Armarla yo</button>
      </div>
      {custom && (
        <div style={{ marginTop: 12 }}>
          <div className="run-row"><strong>Salida</strong>
            <label>Neumático<select value={start} onChange={(e) => setStart(e.target.value)}>{DRY.map((t) => <option key={t} value={t}>{TYRE[t].name}</option>)}</select></label></div>
          {stops.map((s, i) => (
            <div key={i} className="run-row">
              <strong>Parada {i + 1}</strong>
              <label>Vuelta {lapOf(s.pct)} de {total}<input type="range" min="5" max="92" value={Math.round(s.pct * 100)} onChange={(e) => upd(i, 'pct', Number(e.target.value) / 100)} /></label>
              <label>Pone<select value={s.tyre} onChange={(e) => upd(i, 'tyre', e.target.value)}>{DRY.map((t) => <option key={t} value={t}>{TYRE[t].name}</option>)}</select></label>
              <button type="button" className="btn small ghost" disabled={stops.length < 2} onClick={() => setStops(stops.filter((_, j) => j !== i))}>Quitar</button>
            </div>
          ))}
          {stops.length < 3 && <button type="button" className="btn small dark" onClick={() => setStops([...stops, { pct: Math.min(0.9, (stops[stops.length - 1]?.pct ?? 0.3) + 0.2), tyre: 'S' }])}>Agregar parada</button>}
          <p className="faint" style={{ margin: '8px 0 0' }}>{stints.map(([t, a, z]) => `${TYRE[t].name} (V${a}–${z})`).join(' → ')}</p>
          {!valid && <p className="msg err">Las paradas tienen que estar en orden y separadas.</p>}
        </div>
      )}
      <div className="btn-row" style={{ marginTop: 12 }}>
        {custom
          ? <button className="btn" disabled={busy || parcActive || !valid} onClick={() => call(() => supabase.rpc('set_custom_strategy', { p_race: d.next.id, p_driver: Number(driver), p_start: start, p_stops: stops }), 'Estrategia guardada.')}>Guardar estrategia</button>
          : <button className="btn" disabled={busy || parcActive} onClick={() => call(() => supabase.rpc('set_strategy', { p_race: d.next.id, p_driver: Number(driver), p_plan: 'auto' }), 'Estrategia en automático.')}>Dejar en automático</button>}
      </div>
    </Block>
  );
}
