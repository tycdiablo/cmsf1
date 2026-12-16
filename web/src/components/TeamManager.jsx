import LongRuns from './LongRuns';
import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useBase } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { useFlags } from '../lib/features';
import SetupEditor from './SetupEditor';
import DriverSuggestionsReview from './DriverSuggestionsReview';
import { TYRE } from '../lib/sim';
import { Loading, Name } from './ui';

const SETUP = [
  ['front_wing', 'Alerón delantero'], ['rear_wing', 'Alerón trasero'], ['ride_height', 'Altura del auto'], ['suspension', 'Rigidez de suspensión'],
  ['differential', 'Diferencial'], ['brake_bias', 'Reparto de frenada'], ['tyre_pressure', 'Presión de neumáticos'], ['gearing', 'Relación de marchas'],
];
const SESSIONS = { practica1: 'Práctica 1', practica2: 'Práctica 2', practica3: 'Práctica 3', practica4: 'Práctica 4', practica5: 'Práctica 5', clasificacion: 'Clasificación', clasificacion_sprint: 'Clasificación sprint' };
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

const moneyM = (n) => `$ ${(Number(n || 0) / 1e6).toFixed(2)} M`;

/** Reparaciones del equipo: cuánto sale cada arreglo. Solo lectura: las aprueba un admin y el cobro va por el sistema habitual. */
function RepairsBlock({ repairs, raceNames, driversById }) {
  return (
    <Block title="Reparaciones" hint="Informes después de cada carrera por roturas, accidentes, toques o pinchazos. Los aprueba un admin; acá ves cuánto sale cada arreglo.">
      <ul className="toggles">
        {repairs.map((r) => (
          <li key={r.id} style={{ display: 'block' }}>
            <span>
              <strong>{raceNames[r.race_id] ?? 'Carrera'}</strong>
              {r.driver_id && driversById[r.driver_id] ? ` · ${driversById[r.driver_id].name}` : ''}
              {r.lap ? ` · vuelta ${r.lap}` : ''}
            </span>{' '}
            <span className={'tag ' + (r.status === 'aprobado' ? 'ok' : r.status === 'descartado' ? 'red' : '')}>{r.status}</span>
            <span className="faint" style={{ display: 'block', fontSize: '0.85rem' }}>{r.cause}</span>
            {(r.items ?? []).map((it, i) => (
              <span key={i} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <span>{it.label}{it.pu ? ' · gasta 1 unidad de potencia' : ''}{it.spare ? ' · cubierto con repuesto del depósito' : ''}</span><b>{moneyM(it.cost)}</b>
              </span>
            ))}
            <span style={{ display: 'flex', justifyContent: 'space-between', gap: 12, borderTop: '1px solid var(--line)', marginTop: 4, paddingTop: 4 }}>
              <span>Total</span><b>{moneyM(r.total)}</b>
            </span>
          </li>
        ))}
      </ul>
    </Block>
  );
}

/** Herramientas del jefe de equipo: mejoras on/off, piezas, setup, salidas a pista y estrategia. Cada bloque se prende desde Panel → Funciones. */
export default function TeamManager({ season, teamId, parcActive, parcUntil, onChange, section = null }) {
  // section: muestra sólo esa parte ('desarrollo', 'motor', 'finde', 'setups'); sin section, todo junto (como antes)
  const show = (k) => !section || section === k;
  const base = useBase();
  const flags = useFlags();
  const f = (k) => !!flags.data?.[k]?.enabled;
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const q = useQuery(`mgr:${teamId}:${season.id}`, async () => {
    const [projects, catalog, units, entries, races, settings, repairs, engine, fin, car] = await Promise.all([
      supabase.from('rd_projects').select('*').eq('season_id', season.id).eq('team_id', teamId).then(must),
      supabase.from('rd_catalog').select('*').order('area').order('part').order('level').then(must),
      supabase.from('part_units').select('*').eq('season_id', season.id).eq('team_id', teamId).order('id', { ascending: false }).then(must).catch(() => []),
      supabase.from('season_entries').select('driver_id').eq('season_id', season.id).eq('team_id', teamId).then(must),
      supabase.from('races').select('id, name, round, starts_at, status, laps, circuit_id, used_tyre_life, sprint').eq('season_id', season.id).order('round').then(must),
      supabase.from('settings').select('race_distance_pct, parc_ferme_hours, pu_limit, pu_grid_penalty').single().then(must),
      supabase.from('repair_reports').select('*').eq('season_id', season.id).eq('team_id', teamId).order('created_at', { ascending: false }).limit(20).then(must).catch(() => []),
      supabase.from('team_engines').select('price_paid, assigned_at, engines(name, durability)').eq('season_id', season.id).eq('team_id', teamId).maybeSingle().then(must).catch(() => null),
      supabase.from('team_finances').select('pu_used').eq('season_id', season.id).eq('team_id', teamId).maybeSingle().then(must).catch(() => null),
      supabase.from('car_attributes').select('reliability').eq('season_id', season.id).eq('team_id', teamId).maybeSingle().then(must).catch(() => null),
    ]);
    // Unidades de potencia cambiadas por auto (reparaciones aprobadas de cada piloto)
    const puRepairs = await supabase.from('repair_reports').select('driver_id, pu_part, race_id, status').eq('season_id', season.id).eq('team_id', teamId).not('pu_part', 'is', null).then(must).catch(() => []);
    const next = races.find((r) => r.status !== 'terminada');
    const [sessions, setups, plans, strategies, tyres, alloc, myChoice, raceSims] = next ? await Promise.all([
      supabase.from('race_sessions').select('session, starts_at').eq('race_id', next.id).then(must),
      supabase.from('car_setups').select('*').eq('race_id', next.id).then(must).catch(() => []),
      supabase.from('session_plans').select('*').eq('race_id', next.id).then(must).catch(() => []),
      supabase.from('race_strategies').select('*').eq('race_id', next.id).then(must).catch(() => []),
      supabase.from('tyre_usage').select('driver_id, session, new_left, used, saved_at, race_sims!inner(status)').eq('race_id', next.id).neq('race_sims.status', 'anulada').order('saved_at').then(must).catch(() => []),
      supabase.from('settings').select('tyre_allocation').single().then(must).then((x) => x.tyre_allocation).catch(() => null),
      supabase.rpc('my_tyre_choices', { p_race: next.id }).then(must).catch(() => null),
      supabase.from('race_sims').select('id, session').eq('race_id', next.id).in('session', ['carrera', 'sprint']).neq('status', 'anulada').then(must).catch(() => []),
    ]) : [[], [], [], [], [], null, null, []];
    // La estrategia se puede cambiar hasta que se arma la sesión de la carrera (también en parc fermé)
    // Cada estrategia se bloquea cuando se arma su sesión (la de la sprint no bloquea la de la carrera)
    const stratLocked = raceSims.some((x) => x.session === 'carrera');
    const sprintLocked = raceSims.some((x) => x.session === 'sprint');
    return { puRepairs, projects, catalog, units, entries, next, sessions, setups, plans, strategies, settings, tyres, alloc, myChoice, races, stratLocked, sprintLocked, repairs, engine, fin, car, raceNames: Object.fromEntries(races.map((r) => [r.id, r.name])) };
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
  const any = ['upgrade_toggle', 'parts', 'setups', 'session_control', 'tow', 'race_strategy'].some(f) || !!d.next || (d.repairs?.length > 0);
  if (!any) return null;
  const drivers = d.entries.map((e) => b.driver[e.driver_id]).filter(Boolean);
  const cat = (id) => d.catalog.find((c) => c.id === id);
  const installed = d.projects.filter((p) => p.status === 'instalada');
  const finished = d.projects.filter((p) => ['lista', 'instalada'].includes(p.status)).map((p) => cat(p.catalog_id));
  const canMake = d.catalog.filter((c) => finished.some((x) => x && x.area === c.area && x.part === c.part && x.level >= c.level));
  const sessions = d.sessions.filter((s) => SESSIONS[s.session]).sort((a, c) => new Date(a.starts_at) - new Date(c.starts_at));

  return (
    <div className="manager" style={{ marginTop: section ? 8 : 32 }}>
      {!section && <h2 className="display h2">Gestión del equipo</h2>}
      {(!section || section === 'finde') && <p className="muted" style={{ marginTop: 0 }}>Todo esto es opcional: lo que no toques lo decide la IA de los ingenieros.{d.next ? ` Próxima carrera: ${d.next.name}.` : ''}</p>}
      {parcActive && <div className="msg err" role="status"><strong>Parc fermé{parcUntil ? ` hasta que termine ${parcUntil}` : ''}.</strong> No se pueden instalar, prender ni apagar mejoras ni montar o sacar piezas, y el setup queda congelado hasta que termina la carrera. Sí podés diseñar mejoras nuevas, fabricar piezas y cambiar la estrategia de carrera (hasta que se arma la carrera). Las órdenes en vivo (boxes, rebufo, dejar pasar) se dan desde la transmisión.</div>}
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      <div className="grid" style={{ gap: 16 }}>
        {show('desarrollo') && (f('upgrade_toggle') || installed.length > 0) && (
          <Block title="Mejoras instaladas" hint={parcActive ? "Parc fermé: las mejoras quedan como están hasta que termine la carrera (no se pueden prender, apagar, agregar ni cambiar de auto)." : "Elegí en qué auto va cada mejora (en los dos o en el de un piloto) y cuáles usa. Una mejora apagada no suma rendimiento (pero la plata ya está gastada). Se puede cambiar fuera del parc fermé."}>
            {!installed.length ? <p className="muted">Todavía no instalaste ninguna mejora.</p> : (
              <ul className="toggles">
                {installed.map((p) => (
                  <li key={p.id}>
                    <span><strong>{cat(p.catalog_id)?.name}</strong> <span className="tag">{cat(p.catalog_id)?.area}</span></span>
                    <span className="car-pick">
                      <label className="sr-only" htmlFor={`rdcar${p.id}`}>Auto de la mejora</label>
                      <select id={`rdcar${p.id}`} value={p.driver_id ?? ''} disabled={busy || parcActive}
                        onChange={(e) => call(() => supabase.rpc('rd_assign', { p_project: p.id, p_driver: e.target.value ? Number(e.target.value) : null }), e.target.value ? `Mejora puesta sólo en el auto de ${drivers.find((x) => x.id === Number(e.target.value))?.name}.` : 'Mejora puesta en los dos autos.')}>
                        <option value="">🚗🚗 En los dos autos</option>
                        {drivers.map((x) => <option key={x.id} value={x.id}>🚗 Sólo en el auto de {x.name}</option>)}
                      </select>
                      {f('upgrade_toggle') && <label className="switch"><input type="checkbox" checked={p.active} disabled={busy || parcActive} onChange={(e) => call(() => supabase.rpc('rd_toggle', { p_project: p.id, p_active: e.target.checked }), e.target.checked ? 'Mejora activada.' : 'Mejora desactivada.')} /><span>{p.active ? 'En uso' : 'Apagada'}</span></label>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Block>
        )}

        {show('motor') && <PowerUnitBlock d={d} raceNames={d.raceNames} drivers={drivers} />}
        {show('desarrollo') && f('parts') && <PartsBlock d={d} canMake={canMake} cat={cat} busy={busy} parcActive={parcActive} call={call} drivers={drivers} />}

        {(show('finde') || show('setups')) && (f('setups') || f('session_control') || f('tow') || f('race_strategy')) && !d.next && <Block title="Fin de semana"><p className="muted">No hay una próxima carrera cargada.</p></Block>}

        {show('finde') && f('auto_tyres') && d.next && drivers.length > 0 && <AutoTyresBlock d={d} drivers={drivers} sessions={sessions} teamId={teamId} busy={busy} call={call} />}
        {show('finde') && drivers.length > 0 && d.races?.some((r) => r.status !== 'terminada') && <TyreChoiceBlock d={d} drivers={drivers} onSaved={q.reload} />}
        {show('finde') && d.next && drivers.length > 0 && <TyresBlock d={d} drivers={drivers} />}
        {show('setups') && f('setups') && d.next && <SetupBlock d={d} drivers={drivers} circuit={b.circuit?.[d.next.circuit_id]} />}
        {show('finde') && d.next && drivers.length > 0 && <DriverSuggestionsReview teamId={teamId} raceId={d.next.id} drivers={drivers} onChange={q.reload} />}
        {show('finde') && (f('session_control') || f('tow')) && d.next && <PlanBlock d={d} drivers={drivers} sessions={sessions} busy={busy} call={call} control={f('session_control')} tow={f('tow')} />}
        {show('finde') && f('race_strategy') && d.next && <StrategyBlock d={d} drivers={drivers} b={b} busy={busy} call={call} />}
        {show('finde') && d.next && <LongRuns raceId={d.next.id} drivers={drivers} />}
        {show('motor') && d.repairs?.length > 0 && <RepairsBlock repairs={d.repairs} raceNames={d.raceNames} driversById={b.driver} />}
      </div>
    </div>
  );
}

// ───────────── Piezas
// ───────────── Motor y unidades de potencia (sólo los datos de tu equipo)
function PowerUnitBlock({ d, raceNames, drivers }) {
  const lim = d.settings?.pu_limit ?? 4;
  const rel = Number(d.car?.reliability ?? 50);
  // Chance de abandono por falla en una carrera (misma cuenta que la simulación) y la parte que es de la unidad de potencia
  const pRace = 1 - Math.exp(-(0.018 + (100 - rel) * 0.0006));
  const pPu = pRace * (2 / 6);
  const pct = (x) => `${(x * 100).toFixed(1).replace('.', ',')} %`;
  const PARTS = ['motor de combustión', 'turbo', 'ERS (MGU-K)', 'batería'];
  const cat = (id) => d.catalog.find((c) => c.id === id);
  // Cada auto: la unidad original + las cambiadas por reparaciones aprobadas de ese auto + las mejoras de la unidad
  // de potencia montadas en ese auto (o en los dos)
  const unitsOf = (driverId, part) => 1
    + (d.puRepairs ?? []).filter((r) => r.status === 'aprobado' && r.pu_part === part && r.driver_id === driverId).length
    + d.projects.filter((p) => p.installed_at && cat(p.catalog_id)?.is_pu && cat(p.catalog_id)?.part === part && (p.driver_id == null || p.driver_id === driverId)).length;
  const fails = (d.puRepairs ?? []).filter((r) => r.status === 'aprobado');
  const who = (id) => drivers.find((x) => x.id === id)?.name ?? 'otro auto';
  return (
    <Block title="Motor y unidades de potencia" hint={`El motor es un contrato con el proveedor por toda la temporada: se paga una sola vez cuando lo asigna un admin (los equipos de fábrica pagan la mitad). Cada auto tiene su propia unidad de potencia y puede usar hasta ${lim} de cada componente en la temporada: si un auto usa uno más, ese piloto larga la carrera siguiente con lugares de penalización. No hay desgaste por kilómetros: en cada carrera hay una chance de rotura que depende de la fiabilidad del auto. Si se rompe, se reemplaza esa parte con un informe de reparación.`}>
      <p style={{ margin: '0 0 8px' }}><strong>Proveedor:</strong> {d.engine?.engines?.name ?? 'Sin asignar'}{d.engine?.price_paid != null ? ` · contrato $ ${(Number(d.engine.price_paid) / 1e6).toLocaleString('es-AR')} M` : ''}</p>
      <div className="table-scroll">
        <table className="tower">
          <thead><tr><th>Componente</th>{drivers.map((x) => <th key={x.id} className="num">🚗 {x.name}</th>)}</tr></thead>
          <tbody>
            {PARTS.map((p) => (
              <tr key={p}><td>{p === 'motor de combustión' ? 'Motor de combustión' : p === 'turbo' ? 'Turbo' : p === 'batería' ? 'Batería' : p}</td>
                {drivers.map((x) => { const u = unitsOf(x.id, p); return <td key={x.id} className="num"><span className={u > lim ? 'tag red' : u === lim ? 'tag' : ''} title={u > lim ? 'Pasado del límite: penalización en la grilla' : u === lim ? 'En el límite: el próximo cambio se sanciona' : undefined}>{u} de {lim}</span></td>; })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="faint" style={{ fontSize: '0.85rem', margin: '8px 0 0' }}>Fiabilidad del auto: {rel} · riesgo de abandono por falla ≈ {pct(pRace)} por carrera (de la unidad de potencia ≈ {pct(pPu)}).</p>
      {fails.length > 0 ? (
        <p className="faint" style={{ fontSize: '0.85rem', margin: '6px 0 0' }}>Cambios por roturas esta temporada: {fails.map((r) => `${r.pu_part} en el auto de ${who(r.driver_id)} (${raceNames?.[r.race_id] ?? 'carrera'})`).join(' · ')}.</p>
      ) : <p className="faint" style={{ fontSize: '0.85rem', margin: '6px 0 0' }}>Sin roturas de la unidad de potencia esta temporada.</p>}
    </Block>
  );
}

function PartsBlock({ d, canMake, cat, busy, parcActive, call, drivers }) {
  const [sel, setSel] = useState('');
  const [carFor, setCarFor] = useState({}); // pieza → auto elegido para montarla
  const who = (id) => drivers.find((x) => x.id === id)?.name;
  const [qty, setQty] = useState(1);
  const c = cat(Number(sel));
  const live = d.units.filter((u) => u.status !== 'gastada');
  const ready = (u) => u.status === 'fabricando' && new Date(u.done_at) <= Date.now() ? 'stock' : u.status;
  return (
    <Block title="Piezas y fabricación" hint="Cuando terminás el diseño de una pieza en I+D, podés fabricar unidades de repuesto (15 % del costo cada una). Cada pieza se monta en el auto de un piloto y suma la mitad de su mejora multiplicada por su estado (al 50 % suma la mitad de eso). Se gasta así: −5 por cada práctica o clasificación, −12 por sprint, −35 por carrera y −40 más por cada choque. Al llegar a 0 se descarta. Conviene cambiarla cuando baja de ~35 % (le queda menos de un fin de semana). Un repuesto en el depósito también sirve si un incidente rompe esa pieza: se usa en vez de pagar la reparación.">
      {canMake.length ? (
        <div className="form-row" style={{ alignItems: 'end' }}>
          <div className="field"><label htmlFor="pm-sel">Pieza</label>
            <select id="pm-sel" value={sel} onChange={(e) => setSel(e.target.value)}>
              <option value="">Elegí una pieza…</option>
              {canMake.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select></div>
          <div className="field"><label htmlFor="pm-qty">Unidades</label><input id="pm-qty" type="number" min="1" max="4" value={qty} onChange={(e) => setQty(Number(e.target.value))} /></div>
          <button className="btn" disabled={busy || !sel} onClick={() => call(() => supabase.rpc('part_make', { p_catalog: Number(sel), p_qty: qty }), 'Fabricación en marcha.')}>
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
                  <span className="bar" style={{ width: 120, display: 'inline-block', marginLeft: 8, verticalAlign: 'middle' }} aria-label={`Estado ${u.condition} %`}><i style={{ width: `${u.condition}%` }} /></span> <small className="faint">{u.condition} %{st === 'montada' ? ` · ≈ ${Math.max(0, Math.floor(u.condition / 55 * 10) / 10)} fin${u.condition >= 110 ? 'es' : ''} de semana` : ''}</small>{st === 'montada' && u.condition < 35 && <span className="tag red" style={{ marginLeft: 6 }}>Conviene cambiarla</span>}</span>
                {st === 'montada' && <span className="tag">{u.driver_id ? `🚗 auto de ${who(u.driver_id) ?? 'otro piloto'}` : '🚗🚗 los dos autos'}</span>}
                {st === 'stock' && (
                  <span className="car-pick">
                    <label className="sr-only" htmlFor={`pcar${u.id}`}>Auto donde se monta</label>
                    <select id={`pcar${u.id}`} value={carFor[u.id] ?? drivers[0]?.id ?? ''} onChange={(e) => setCarFor({ ...carFor, [u.id]: e.target.value })}>
                      {drivers.map((x) => <option key={x.id} value={x.id}>Auto de {x.name}</option>)}
                    </select>
                    <button className="btn small" disabled={busy || parcActive || !drivers.length} onClick={() => {
                      const dId = Number(carFor[u.id] ?? drivers[0]?.id);
                      call(() => supabase.rpc('part_use', { p_unit: u.id, p_use: true, p_driver: dId }), `Pieza montada en el auto de ${who(dId)}.`);
                    }}>Montar</button>
                  </span>
                )}
                {st === 'montada' && <button className="btn small ghost" disabled={busy || parcActive} onClick={() => call(() => supabase.rpc('part_use', { p_unit: u.id, p_use: false }), 'Pieza guardada en el depósito.')}>Sacar</button>}
              </li>
            );
          })}
        </ul>
      )}
    </Block>
  );
}

// ───────────── Neumáticos del fin de semana
const TY = [['S', 'Blando', '#e10600'], ['M', 'Medio', '#ffd400'], ['H', 'Duro', '#d9d9e0'], ['I', 'Intermedio', '#39b54a'], ['W', 'Lluvia', '#2b7bd8']];
const SESS_NAME = { practica1: 'P1', practica2: 'P2', practica3: 'P3', practica4: 'P4', practica5: 'P5', clasificacion: 'Qualy', clasificacion_sprint: 'Qualy sprint', sprint: 'Sprint', carrera: 'Carrera' };
// ───────────── Automático y gomas nuevas: el jefe aprueba cuántos juegos nuevos puede estrenar la IA en cada sesión
function AutoTyresBlock({ d, drivers, sessions, teamId, busy, call }) {
  const q = useQuery(`autotyres:${teamId}:${d.next.id}`, async () => {
    const [pref, appr] = await Promise.all([
      supabase.from('team_session_prefs').select('default_mode').eq('team_id', teamId).maybeSingle().then(must).catch(() => null),
      supabase.from('auto_tyre_approvals').select('session, driver_id, new_sets, approved_by_name, approved_at').eq('race_id', d.next.id).then(must).catch(() => []),
    ]);
    return { mode: pref?.default_mode ?? 'auto', appr };
  }, [teamId, d.next.id]);
  const [draft, setDraft] = useState({});
  const sess = sessions.filter((s) => /^(practica|clasificacion)/.test(s.session) && new Date(s.starts_at).getTime() > Date.now() + 20 * 60000);
  const total = Object.values(d.alloc ?? {}).reduce((a, x) => a + (Number(x) || 0), 0) || 13;
  const cur = (ses, id) => draft[`${ses}:${id}`] ?? q.data?.appr.find((a) => a.session === ses && a.driver_id === id)?.new_sets ?? 0;
  const mode = q.data?.mode ?? 'auto';
  const save = async () => {
    for (const [k, v] of Object.entries(draft)) {
      const [ses, id] = k.split(':');
      const ok = await call(() => supabase.rpc('approve_auto_tyres', { p_race: d.next.id, p_session: ses, p_driver: Number(id), p_new_sets: Number(v) }), 'Aprobación guardada.');
      if (!ok) return;
    }
    setDraft({}); q.reload();
  };
  return (
    <Block title="Automático y gomas nuevas" hint="Si no cargás nada, el automático (la IA de los ingenieros) sale a pista y estrena los juegos nuevos que necesite, como siempre. Si querés cuidar gomas, poné cuántos juegos nuevos puede estrenar en cada sesión: con ese límite usa el que tiene puesto o uno usado y, en las prácticas, si no le queda ninguno usado, se queda en boxes. En la clasificación, antes de quedarse sin tiempo, estrena uno igual. Se carga hasta 20 minutos antes de cada sesión.">
      <p className="kicker" style={{ margin: '0 0 6px' }}>Cómo arrancan tus pilotos cada sesión</p>
      <div className="seg" role="group" aria-label="Modo por defecto en las sesiones">
        <button className={mode === 'auto' ? 'on' : ''} aria-pressed={mode === 'auto'} disabled={busy} onClick={() => call(() => supabase.rpc('set_session_default_mode', { p_mode: 'auto' }), 'Tus pilotos arrancan cada sesión en automático.').then(q.reload)}>Automático (por defecto)</button>
        <button className={mode === 'manual' ? 'on' : ''} aria-pressed={mode === 'manual'} disabled={busy} onClick={() => call(() => supabase.rpc('set_session_default_mode', { p_mode: 'manual' }), 'Tus pilotos arrancan cada sesión en «Lo decido yo»: salen a pista cuando los mandás.').then(q.reload)}>Lo decido yo</button>
      </div>
      <p className="faint" style={{ fontSize: '0.82rem', margin: '6px 0 12px' }}>{mode === 'manual' ? 'Cada sesión arranca con tus pilotos en boxes: los mandás vos desde el muro de la transmisión.' : 'La IA saca a tus pilotos a pista. Podés pasar a «Lo decido yo» en cualquier momento desde el muro.'}</p>
      {!sess.length ? <p className="muted">No quedan prácticas ni clasificaciones por aprobar en este fin de semana.</p> : (
        <>
          <div className="table-scroll">
            <table className="tower">
              <thead><tr><th>Sesión</th>{drivers.map((x) => <th key={x.id}>Juegos nuevos para {x.name}</th>)}</tr></thead>
              <tbody>
                {sess.map((s) => (
                  <tr key={s.session}><td>{SESSIONS[s.session] ?? s.session}</td>
                    {drivers.map((x) => (
                      <td key={x.id}>
                        <label className="sr-only" htmlFor={`at-${s.session}-${x.id}`}>Juegos nuevos que puede estrenar {x.name} en {SESSIONS[s.session] ?? s.session}</label>
                        <select id={`at-${s.session}-${x.id}`} value={cur(s.session, x.id)} disabled={busy} onChange={(e) => setDraft({ ...draft, [`${s.session}:${x.id}`]: Number(e.target.value) })}>
                          {[...Array(Math.min(total, 6) + 1).keys()].map((n) => <option key={n} value={n}>{n === 0 ? 'Ninguno (sólo usados)' : `Hasta ${n}`}</option>)}
                        </select>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="btn-row" style={{ marginTop: 8 }}>
            <button className="btn small" disabled={busy || !Object.keys(draft).length} onClick={save}>Aprobar</button>
            {Object.keys(draft).length > 0 && <button className="btn small ghost" disabled={busy} onClick={() => setDraft({})}>Descartar</button>}
          </div>
        </>
      )}
    </Block>
  );
}

/** Juegos con los que arranca el finde cada piloto: lo que eligió el jefe (mig 114) o el reparto de las reglas. */
function startBag(d, driverId) {
  return { ...(d.alloc ?? { S: 8, M: 3, H: 2, I: 4, W: 3 }), ...(d.myChoice?.choices?.[driverId]?.alloc ?? {}) };
}

function TyresBlock({ d, drivers }) {
  const alloc = d.alloc ?? { S: 8, M: 3, H: 2, I: 4, W: 3 };
  const chosen = drivers.some((dr) => d.myChoice?.choices?.[dr.id]);
  return (
    <Block title="Neumáticos del fin de semana" hint={`Juegos que le quedan a cada piloto para ${d.next.name}. ${chosen ? 'Cada uno arranca con los juegos que elegiste.' : `Cada uno arranca el fin de semana con ${TY.map(([k, n]) => `${alloc[k] ?? 0} ${n.toLowerCase()}${(alloc[k] ?? 0) === 1 ? '' : 's'}`).join(', ')}.`} Los usados se pueden volver a poner (con el desgaste que tengan).`}>
      <div className="tyre-left">
        {drivers.map((dr) => {
          const last = [...(d.tyres ?? [])].filter((u) => u.driver_id === dr.id).pop();
          const n = last?.new_left ?? startBag(d, dr.id);
          const used = last?.used ?? {};
          return (
            <div key={dr.id} className="tyre-left-row">
              <strong>{dr.name}</strong>
              <small className="faint">{last ? `Después de ${SESS_NAME[last.session] ?? last.session}` : 'Todavía no usó ninguno'}</small>
              <ul>
                {TY.map(([k, name, col]) => (
                  <li key={k} title={`${name}: ${n[k] ?? 0} nuevos${(used[k] ?? []).length ? `, usados con ${used[k].join(', ')} vueltas` : ''}`}>
                    <i style={{ background: col }} aria-hidden="true" />
                    <span>{name}</span>
                    <b>{n[k] ?? 0}</b><small className="faint">nuevos</small>
                    {(used[k] ?? []).length > 0 && <small className="faint">+ {used[k].length} usado{used[k].length === 1 ? '' : 's'} ({used[k].map((a) => `${a}v`).join(', ')})</small>}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </Block>
  );
}

// ───────────── Elección de gomas del fin de semana (mig 114)
function TyreChoiceBlock({ d, drivers, onSaved }) {
  const upcoming = (d.races ?? []).filter((r) => r.status !== 'terminada');
  const [raceId, setRaceId] = useState(null);
  const q = useQuery(raceId ? `tyrechoice:${raceId}` : 'tyrechoice:rules', async () => {
    const st = await supabase.from('settings').select('tyre_allocation, tyre_choice').single().then(must);
    if (!raceId) {
      // Arranca en la primera carrera que todavía se puede elegir
      for (const r of upcoming) {
        const x = await supabase.rpc('my_tyre_choices', { p_race: r.id }).then(must).catch(() => null);
        if (x && !x.closed) { setRaceId(r.id); return { st, mine: x }; }
      }
      return { st, mine: null };
    }
    return { st, mine: await supabase.rpc('my_tyre_choices', { p_race: raceId }).then(must) };
  }, [raceId]);
  const [draft, setDraft] = useState({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { setDraft({}); setMsg(null); }, [raceId]);
  if (q.loading && !q.data) return null;
  const st = q.data?.st;
  if (!st?.tyre_choice?.enabled) return null;
  const base = st.tyre_allocation ?? { S: 8, M: 3, H: 2 };
  const mins = st.tyre_choice.min ?? {};
  const total = DRY.reduce((a, k) => a + (Number(base[k]) || 0), 0);
  const mine = q.data?.mine;
  const closed = !raceId || mine?.closed;
  const cur = (id) => draft[id] ?? mine?.choices?.[id]?.alloc ?? Object.fromEntries(DRY.map((k) => [k, Number(base[k]) || 0]));
  const sum = (a) => DRY.reduce((x, k) => x + (Number(a[k]) || 0), 0);
  const setK = (id, k, v) => setDraft({ ...draft, [id]: { ...cur(id), [k]: Math.max(mins[k] ?? 0, Math.min(total, v)) } });
  const save = async (ids) => {
    setBusy(true); setMsg(null);
    for (const id of ids) {
      const { error } = await supabase.rpc('set_tyre_choice', { p_race: raceId, p_driver: id, p_alloc: cur(ids[0]) });
      if (error) { setBusy(false); setMsg({ err: true, t: error.message }); return; }
    }
    setBusy(false); setDraft({}); setMsg({ t: ids.length > 1 ? 'Guardado para los dos pilotos.' : 'Guardado.' }); q.reload(); onSaved?.();
  };
  const raceName = upcoming.find((r) => r.id === raceId)?.name;
  return (
    <Block title="Elección de gomas del fin de semana" hint={`Como en la F1: cada piloto lleva ${total} juegos para seco y vos elegís cómo se reparten, con un mínimo de ${DRY.map((k) => `${mins[k] ?? 0} ${TY.find((t) => t[0] === k)[1].toLowerCase()}s`).join(', ')}. Las de lluvia no se eligen. Se cierra 20 minutos antes de la primera sesión del fin de semana. Si no elegís, va el reparto de siempre (${DRY.map((k) => `${base[k] ?? 0} ${TY.find((t) => t[0] === k)[1].toLowerCase()}s`).join(', ')}). Sólo lo ve tu equipo.`}>
      <div className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <label htmlFor="tcRace">Carrera</label>
        <select id="tcRace" value={raceId ?? ''} onChange={(e) => setRaceId(Number(e.target.value) || null)}>
          {!raceId && <option value="">Elegí una carrera</option>}
          {upcoming.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        {raceId && closed && <span className="tag">Cerrada: el fin de semana ya arrancó</span>}
      </div>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      {raceId && (
        <div className="tyre-left">
          {drivers.map((dr) => {
            const a = cur(dr.id), n = sum(a), saved = mine?.choices?.[dr.id];
            return (
              <div key={dr.id} className="tyre-left-row">
                <strong>{dr.name}</strong>
                <small className="faint">{saved ? `Elegido por ${saved.by ?? 'el equipo'}` : 'Sin elegir: va el reparto de siempre'}</small>
                <ul>
                  {DRY.map((k) => {
                    const [, name, col] = TY.find((t) => t[0] === k);
                    return (
                      <li key={k}>
                        <i style={{ background: col }} aria-hidden="true" />
                        <span>{name}</span>
                        <button type="button" className="btn small ghost" aria-label={`Un ${name.toLowerCase()} menos para ${dr.name}`} disabled={closed || busy || (a[k] ?? 0) <= (mins[k] ?? 0)} onClick={() => setK(dr.id, k, (a[k] ?? 0) - 1)}>−</button>
                        <b>{a[k] ?? 0}</b>
                        <button type="button" className="btn small ghost" aria-label={`Un ${name.toLowerCase()} más para ${dr.name}`} disabled={closed || busy || n >= total} onClick={() => setK(dr.id, k, (a[k] ?? 0) + 1)}>+</button>
                      </li>
                    );
                  })}
                </ul>
                {!closed && (
                  <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <small className={n === total ? 'faint' : ''} style={n === total ? undefined : { color: 'var(--danger, #e10600)' }}>{n} de {total} juegos{n < total ? ` · te faltan ${total - n}` : ''}</small>
                    <button type="button" className="btn small" disabled={busy || n !== total} onClick={() => save([dr.id])}>Guardar</button>
                    {drivers.length > 1 && <button type="button" className="btn small ghost" disabled={busy || n !== total} onClick={() => save(drivers.map((x) => x.id))}>Usar lo mismo para los dos</button>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {raceId && closed && !Object.keys(mine?.choices ?? {}).length && <p className="muted">Para {raceName} no se eligió nada: corre con el reparto de siempre.</p>}
    </Block>
  );
}

// ───────────── Setup
function SetupBlock({ d, drivers, circuit }) {
  return (
    <Block title="Setup del auto" hint="Cada piloto tiene su punto ideal en cada parámetro (es secreto). Arrancá de un preset, probá en las prácticas, pedile su opinión al piloto o ayuda a la IA. Un buen setup mejora el rendimiento; uno malo lo empeora. Se congela cuando arranca la clasificación (parc fermé). También lo podés ajustar desde la página en vivo de las prácticas.">
      <SetupEditor raceId={d.next.id} drivers={drivers} circuit={circuit} />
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
// Vida aproximada de cada compuesto en vueltas de la carrera (misma proporción que usa el motor).
const LIFE = { S: 0.3, M: 0.5, H: 0.72 }; // valores por defecto del motor (si el circuito no tiene los suyos)
/** Duración de cada compuesto en ESTE Gran Premio (fracción de la carrera): la que cargan los admins por circuito. */
const lifeIn = (circ, t) => { const v = Number(circ?.tyre_life?.[t]); return Number.isFinite(v) && v > 0 ? v : LIFE[t]; };
const PRESETS_STRAT = {
  una: { label: '1 parada', start: 'M', stops: [{ pct: 0.48, tyre: 'H' }] },
  dos: { label: '2 paradas', start: 'S', stops: [{ pct: 0.3, tyre: 'M' }, { pct: 0.66, tyre: 'S' }] },
  tres: { label: '3 paradas (agresiva)', start: 'S', stops: [{ pct: 0.24, tyre: 'S' }, { pct: 0.5, tyre: 'M' }, { pct: 0.76, tyre: 'S' }] },
};
function StrategyBlock({ d, drivers, b, busy, call }) {
  const [driver, setDriver] = useState(drivers[0]?.id ?? '');
  // Fin de semana con sprint: la sprint tiene su propia estrategia
  const hasSprint = !!d.next.sprint;
  const [sess, setSess] = useState('carrera');
  const sprint = hasSprint && sess === 'sprint';
  const locked = sprint ? d.sprintLocked : d.stratLocked;
  const row = d.strategies.find((s) => s.driver_id === Number(driver));
  const cur = row ? (sprint ? { plan: row.sprint_plan, custom: row.sprint_custom } : row) : null;
  const [start, setStart] = useState('M');
  const [stops, setStops] = useState([{ pct: 0.45, tyre: 'H' }]);
  const [startSet, setStartSet] = useState('new');
  // Se abre siempre el editor detallado (con la estrategia guardada, o 1 parada medio → duro para empezar)
  const [custom, setCustom] = useState(true);
  useEffect(() => {
    const c = cur?.plan === 'custom' ? cur.custom : null;
    setCustom(true); setStart(c?.start ?? (sprint ? 'M' : 'M')); setStartSet(c?.start_set ?? 'new');
    setStops(c ? (c.stops ?? []).map((x) => ({ ...x, set: x.set ?? 'new' })) : sprint ? [] : [{ pct: 0.48, tyre: 'H', set: 'new' }]);
  }, [driver, row, sprint]); // eslint-disable-line react-hooks/exhaustive-deps
  const circ = b.circuit[d.next.circuit_id];
  const own = DRY.some((t) => Number(circ?.tyre_life?.[t]) > 0);
  // La duración de cada goma es en vueltas de la carrera larga (en la sprint dura las mismas vueltas)
  const raceTotal = useMemo(() => d.next.laps ?? Math.max(5, Math.round(((circ?.laps ?? 57) * d.settings.race_distance_pct) / 100)), [d.next, b, d.settings]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = sprint ? Math.max(3, Math.round(raceTotal / 3)) : raceTotal;
  const lifeLaps = (t) => Math.round(lifeIn(circ, t) * raceTotal);
  if (!drivers.length) return null;
  const upd = (i, k, v) => setStops(stops.map((s, j) => (j === i ? { ...s, [k]: v } : s)));
  const lapOf = (pct) => Math.max(1, Math.round(total * pct));
  const stints = (() => { let t = start, prev = 0; const out = []; for (const s of stops) { out.push([t, prev + 1, lapOf(s.pct)]); t = s.tyre; prev = lapOf(s.pct); } out.push([t, prev + 1, total]); return out; })();
  const ordered = stops.every((s, i) => s.pct > (i ? stops[i - 1].pct + 0.05 : 0.05) && s.pct <= 0.92);
  const tooLong = stints.filter(([t, a, z]) => z - a + 1 > lifeLaps(t) + 2);
  // Juegos que le quedan al piloto (después de la última sesión): ¿alcanza para esta estrategia?
  const bagNow = (() => {
    const last = [...(d.tyres ?? [])].filter((u) => u.driver_id === Number(driver)).pop();
    const n = { ...(last?.new_left ?? startBag(d, Number(driver))) };
    const u = Object.fromEntries(DRY.map((k) => [k, [...(last?.used?.[k] ?? [])].sort((a, c) => a - c)]));
    return { n, u };
  })();
  const usedLife = Array.isArray(d.next.used_tyre_life) && d.next.used_tyre_life.length === 2 ? d.next.used_tyre_life : null;
  const setWarnings = (() => {
    const n = { ...bagNow.n }, u = Object.fromEntries(DRY.map((k) => [k, [...bagNow.u[k]]])), out = [];
    const plan = [{ tyre: start, set: startSet, what: 'la largada' }, ...stops.map((x, i) => ({ tyre: x.tyre, set: x.set ?? 'new', what: `la parada ${i + 1}` }))];
    for (const { tyre: t, set, what } of plan) {
      const nm = TYRE[t].name.toLowerCase();
      if (set === 'used') {
        if (u[t].length) u[t].shift();
        else if ((n[t] ?? 0) > 0) { n[t] -= 1; out.push(`En ${what} pediste un ${nm} usado, pero no tiene ninguno: va a poner uno nuevo.`); }
        else out.push(`En ${what} no le queda ningún juego de ${nm} (ni nuevo ni usado): el equipo va a poner el compuesto más parecido que tenga.`);
      } else if ((n[t] ?? 0) > 0) n[t] -= 1;
      else if (u[t].length) { const a = u[t].shift(); out.push(`En ${what} pediste un ${nm} nuevo, pero no le quedan: va a poner uno usado (de ${a} ${a === 1 ? 'vuelta' : 'vueltas'}).`); }
      else out.push(`En ${what} no le queda ningún juego de ${nm} (ni nuevo ni usado): el equipo va a poner el compuesto más parecido que tenga.`);
    }
    return out;
  })();
  const oneCompound = new Set(stints.map(([t]) => t)).size < 2;
  const name = drivers.find((x) => x.id === Number(driver))?.name;
  const mode = cur?.plan ? (cur.plan === 'custom' ? 'armada por vos' : cur.plan === 'auto' ? 'automática (IA)' : `plan ${cur.plan}`) : sprint ? 'automática (medios sin parar)' : 'automática (IA)';
  return (
    <Block title={hasSprint ? 'Estrategia de la sprint y de la carrera' : 'Estrategia de carrera'} hint={sprint
      ? `La sprint tiene ${total} vueltas y su propia estrategia: se puede ir sin parar (no hace falta usar dos compuestos). Se puede cambiar hasta que se arma la sprint. Si no armás nada, larga con medios y no para.`
      : `Se puede cambiar hasta que se arma la carrera (también durante el parc fermé${hasSprint ? ' y después de la sprint' : ''}). La carrera tiene ${total} vueltas. Si no armás nada, la calculan los ingenieros (IA). En plena carrera igual podés mandar a boxes desde el Muro de boxes de la transmisión.`}>
      {hasSprint && (
        <div className="seg" role="group" aria-label="Sesión" style={{ marginBottom: 10 }}>
          <button type="button" className={sess === 'sprint' ? 'on' : ''} aria-pressed={sess === 'sprint'} onClick={() => setSess('sprint')}>Sprint{d.sprintLocked ? ' (fija)' : ''}</button>
          <button type="button" className={sess === 'carrera' ? 'on' : ''} aria-pressed={sess === 'carrera'} onClick={() => setSess('carrera')}>Carrera{d.stratLocked ? ' (fija)' : ''}</button>
        </div>
      )}
      <div className="setup-top">
        <div className="field"><label htmlFor="st-d">Piloto</label>
          <select id="st-d" value={driver} onChange={(e) => setDriver(e.target.value)}>{drivers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></div>
        <p className="muted" style={{ margin: 'auto 0 6px' }}>Estrategia guardada de {name}: <strong>{mode}</strong></p>
      </div>
      <div className="seg" role="group" aria-label="Modo de estrategia" style={{ marginTop: 6 }}>
        <button type="button" className={!custom ? 'on' : ''} aria-pressed={!custom} onClick={() => setCustom(false)}>Automática (IA)</button>
        <button type="button" className={custom ? 'on' : ''} aria-pressed={custom} onClick={() => setCustom(true)}>La armo yo</button>
      </div>
      {!custom && <p className="faint" style={{ margin: '8px 0 0' }}>Los ingenieros eligen el plan más rápido según el circuito, el desgaste de tu auto y la temperatura, y lo ajustan con Safety Car o lluvia.</p>}
      {custom && (
        <div style={{ marginTop: 12 }}>
          <div className="btn-row" style={{ marginBottom: 10 }}>
            <span className="faint">Empezar desde:</span>
            {Object.entries(PRESETS_STRAT).map(([k, p]) => <button key={k} type="button" className="btn small ghost" onClick={() => { setStart(p.start); setStartSet('new'); setStops(p.stops.map((x) => ({ ...x, set: 'new' }))); }}>{p.label}</button>)}
          </div>
          <p className="strat-life">
            <strong>Cuánto dura cada neumático en {circ?.name ?? 'este circuito'}</strong> (hasta el bajón; {sprint ? `la sprint tiene ${total} vueltas` : `en una carrera de ${total} vueltas`}):{' '}
            {DRY.map((t) => <span key={t} className="strat-life-chip" style={{ '--tyre': TYRE[t].color }}><b>{TYRE[t].short}</b> {TYRE[t].name.toLowerCase()} ~{lifeLaps(t)} v</span>)}
            <small className="faint">{own ? ' Valores cargados por los admins para este Gran Premio.' : ' Este circuito todavía no tiene valores propios: son los de referencia.'}</small>
          </p>
          {/* La carrera de punta a punta, con cada stint en el color de su neumático */}
          <div className="strat-bar" role="img" aria-label={stints.map(([t, a, z]) => `${TYRE[t].name} vueltas ${a} a ${z}`).join(', ')}>
            {stints.map(([t, a, z], i) => (
              <span key={i} style={{ flex: z - a + 1, background: TYRE[t].color }} className={tooLong.some((x) => x[1] === a) ? 'over' : ''}>
                <b>{TYRE[t].short}</b><small>{z - a + 1}v</small>
              </span>
            ))}
          </div>
          <div className="strat-scale faint"><span>V1</span><span>V{Math.round(total / 2)}</span><span>V{total}</span></div>
          <div className="run-row"><strong>Largada</strong>
            <label>Neumático<select value={start} onChange={(e) => setStart(e.target.value)}>{DRY.map((t) => <option key={t} value={t}>{TYRE[t].name} (aguanta ~{lifeLaps(t)} v)</option>)}</select></label>
            <label>Juego<select value={startSet} onChange={(e) => setStartSet(e.target.value)}><option value="new">Nuevo ({bagNow.n[start] ?? 0})</option><option value="used">Usado ({bagNow.u[start]?.length ?? 0})</option></select></label></div>
          {stops.map((s, i) => (
            <div key={i} className="run-row">
              <strong>Parada {i + 1}</strong>
              <label>En la vuelta <b>{lapOf(s.pct)}</b><input type="range" min="5" max="92" value={Math.round(s.pct * 100)} onChange={(e) => upd(i, 'pct', Number(e.target.value) / 100)} aria-label={`Vuelta de la parada ${i + 1}`} /></label>
              <label>Pone<select value={s.tyre} onChange={(e) => upd(i, 'tyre', e.target.value)}>{DRY.map((t) => <option key={t} value={t}>{TYRE[t].name} (~{lifeLaps(t)} v)</option>)}</select></label>
              <label>Juego<select value={s.set ?? 'new'} onChange={(e) => upd(i, 'set', e.target.value)}><option value="new">Nuevo ({bagNow.n[s.tyre] ?? 0})</option><option value="used">Usado ({bagNow.u[s.tyre]?.length ?? 0})</option></select></label>
              <button type="button" className="btn small ghost" disabled={!sprint && stops.length < 2} onClick={() => setStops(stops.filter((_, j) => j !== i))}>Quitar</button>
            </div>
          ))}
          {stops.length < 3 && <button type="button" className="btn small dark" onClick={() => setStops([...stops, { pct: Math.min(0.9, (stops[stops.length - 1]?.pct ?? 0.3) + 0.2), tyre: 'S', set: 'new' }])}>Agregar parada</button>}
          <ul className="strat-notes">
            {setWarnings.map((w, i) => <li key={'s' + i} className="warn">⚠️ {w}</li>)}
            <li>Juegos que le quedan: {DRY.map((t) => `${TYRE[t].name.toLowerCase()} ${bagNow.n[t] ?? 0} nuevos${bagNow.u[t].length ? ` + ${bagNow.u[t].length} usados (${bagNow.u[t].map((a) => `${a}v`).join(', ')})` : ''}`).join(' · ')}.{usedLife ? ` En esta carrera los usados llegan con ${usedLife[0]}–${usedLife[1]} % de vida.` : ' Un usado arranca con el desgaste que ya tiene: dura menos que uno nuevo.'}</li>
            <li>Cada parada cuesta el tiempo de entrar y salir de boxes (más o menos 20 segundos según el circuito y tu pit crew).</li>
            {tooLong.map(([t, a, z]) => <li key={a} className="warn">⚠️ El stint de {TYRE[t].name.toLowerCase()} de las vueltas {a} a {z} es más largo de lo que aguanta en este circuito (~{lifeLaps(t)} v): al final va a perder mucho ritmo.</li>)}
            {oneCompound && !sprint && <li className="warn">⚠️ Usás un solo compuesto en seco: si no llueve, el equipo agrega una parada al final para cumplir la regla de los dos compuestos.</li>}
            {!ordered && <li className="warn">⚠️ Las paradas tienen que ir en orden y separadas al menos unas vueltas.</li>}
            <li>Si llueve, el equipo pone intermedios o de lluvia aunque no esté en el plan. Con Safety Car puede adelantar una parada si conviene.</li>
          </ul>
        </div>
      )}
      <div className="btn-row" style={{ marginTop: 12 }}>
        {custom
          ? <button className="btn" disabled={busy || locked || !ordered} onClick={() => call(() => supabase.rpc('set_custom_strategy', { p_race: d.next.id, p_driver: Number(driver), p_start: start, p_stops: stops.map((x) => ({ pct: x.pct, tyre: x.tyre, set: x.set ?? 'new' })), p_start_set: startSet, p_session: sprint ? 'sprint' : 'carrera' }), `Estrategia ${sprint ? 'de la sprint ' : ''}de ${name} guardada.`)}>Guardar estrategia de {name}</button>
          : <button className="btn" disabled={busy || locked} onClick={() => call(() => supabase.rpc('set_strategy', { p_race: d.next.id, p_driver: Number(driver), p_plan: 'auto', p_session: sprint ? 'sprint' : 'carrera' }), `${name}: estrategia automática${sprint ? ' en la sprint' : ''}.`)}>Dejar a {name} en automático</button>}
        {locked && <span className="faint">La {sprint ? 'sprint' : 'carrera'} ya está armada: la estrategia quedó fija. En pista mandás a boxes desde el muro de boxes.</span>}
      </div>
    </Block>
  );
}
