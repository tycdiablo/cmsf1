import { can } from '../lib/deleg';
import { useAuth } from '../lib/auth';
import SealedStrategy from './SealedStrategy';
import LongRuns from './LongRuns';
import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useBase } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { useFlags } from '../lib/features';
import SetupEditor from './SetupEditor';
import DriverSuggestionsReview from './DriverSuggestionsReview';
import { TYRE } from '../lib/sim';
import { ErrorBox, Loading, Name } from './ui';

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
export default function TeamManager({ season, teamId, parcActive: parcOn, parc = null, parcUntil, onChange, section = null }) {
  // Parc fermé: cerrado del todo (parcActive) o se puede romper largando desde boxes (pit = sesión que se paga: carrera o sprint)
  const pit = parcOn && parc?.canBreak ? parc.session : null;
  const parcActive = parcOn && !pit;
  const weekend = !!parc?.weekend;
  // section: muestra sólo esa parte ('desarrollo', 'motor', 'finde', 'setups'); sin section, todo junto (como antes)
  const show = (k) => !section || section === k;
  const { me } = useAuth();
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
      supabase.from('settings').select('race_distance_pct, parc_ferme_hours, pu_limit, pu_grid_penalty, pu_unit_price, chassis_part_price, tyre_allocation').single().then(must),
      supabase.from('repair_reports').select('*').eq('season_id', season.id).eq('team_id', teamId).order('created_at', { ascending: false }).limit(20).then(must).catch(() => []),
      supabase.from('team_engines').select('price_paid, assigned_at, engines(name, durability)').eq('season_id', season.id).eq('team_id', teamId).maybeSingle().then(must).catch(() => null),
      supabase.from('team_finances').select('pu_used').eq('season_id', season.id).eq('team_id', teamId).maybeSingle().then(must).catch(() => null),
      supabase.from('car_attributes').select('reliability').eq('season_id', season.id).eq('team_id', teamId).maybeSingle().then(must).catch(() => null),
    ]);
    // Unidades de potencia cambiadas por auto (reparaciones aprobadas de cada piloto)
    const next = races.find((r) => r.status !== 'terminada');
    const [puRepairs, pu, ch, nextData] = await Promise.all([
    supabase.from('repair_reports').select('driver_id, pu_part, race_id, status').eq('season_id', season.id).eq('team_id', teamId).not('pu_part', 'is', null).then(must).catch(() => []),
    // Componentes de la unidad de potencia de cada auto (desgaste e historial de cambios)
    supabase.from('pu_units').select('*').eq('season_id', season.id).eq('team_id', teamId).order('fitted_at').then(must).catch(() => []),
    // Piezas del chasis y la aerodinámica de cada auto (desgaste e historial)
    supabase.from('chassis_units').select('*').eq('season_id', season.id).eq('team_id', teamId).order('fitted_at').then(must).catch(() => []),
    next ? Promise.all([
      supabase.from('race_sessions').select('session, starts_at').eq('race_id', next.id).then(must),
      supabase.from('car_setups').select('*').eq('race_id', next.id).eq('team_id', teamId).then(must).catch(() => []),
      supabase.from('session_plans').select('*').eq('race_id', next.id).eq('team_id', teamId).then(must),
      supabase.from('race_strategies').select('*').eq('race_id', next.id).eq('team_id', teamId).then(must),
      supabase.from('tyre_usage').select('driver_id, session, new_left, used, saved_at, race_sims!inner(status)').eq('race_id', next.id).neq('race_sims.status', 'anulada').order('saved_at').then(must).catch(() => []),
      supabase.rpc('my_tyre_choices', { p_race: next.id }).then(must).catch(() => null),
      supabase.from('race_sims').select('id, session, status').eq('race_id', next.id).in('session', ['carrera', 'sprint']).neq('status', 'anulada').then(must).catch(() => []),
    ]) : [[], [], [], [], [], null, []],
    ]);
    const [sessions, setups, plans, strategies, tyres, myChoice, raceSims] = nextData;
    const alloc = settings.tyre_allocation;
    // La estrategia se puede cambiar hasta que se arma la sesión de la carrera (también en parc fermé)
    // Cada estrategia se bloquea cuando se arma su sesión (la de la sprint no bloquea la de la carrera)
    const stratLocked = raceSims.some((x) => x.session === 'carrera');
    const sprintLocked = raceSims.some((x) => x.session === 'sprint');
    const simOf = (k) => raceSims.find((x) => x.session === k && x.status !== 'terminada')?.id ?? null;
    return { raceSim: simOf('carrera'), sprintSim: simOf('sprint'), pu, ch, puRepairs, projects, catalog, units, entries, next, sessions, setups, plans, strategies, settings, tyres, alloc, myChoice, races, stratLocked, sprintLocked, repairs, engine, fin, car, raceNames: Object.fromEntries(races.map((r) => [r.id, r.name])) };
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
  if (!q.data) return q.error ? <ErrorBox error={q.error} /> : null;
  const d = q.data, b = base.data;
  const any = ['upgrade_toggle', 'parts', 'setups', 'session_control', 'tow', 'race_strategy'].some(f) || !!d.next || (d.repairs?.length > 0);
  if (!any && section !== 'motor' && section !== 'desgaste') return null;
  // Un piloto con permisos prestados sólo ve los autos que el jefe le dejó tocar en esa sección
  const need = section === 'finde' ? 'estrategia' : section === 'setups' ? 'setup' : null;
  // El que cambió de equipo sigue inscripto con los dos (para la historia): acá van sólo los que hoy son de este equipo
  const drivers = d.entries.map((e) => b.driver[e.driver_id]).filter(Boolean).filter((x) => x.team_id == null || x.team_id === teamId).filter((x) => !need || can(me, need, x.id));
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
                        onChange={(e) => pitOk(pit, 'el auto que gana o pierde esta mejora') && call(() => supabase.rpc('rd_assign', { p_project: p.id, p_driver: e.target.value ? Number(e.target.value) : null, ...brk(pit) }), e.target.value ? `Mejora puesta sólo en el auto de ${drivers.find((x) => x.id === Number(e.target.value))?.name}.` : 'Mejora puesta en los dos autos.')}>
                        <option value="">🚗🚗 En los dos autos</option>
                        {drivers.map((x) => <option key={x.id} value={x.id}>🚗 Sólo en el auto de {x.name}</option>)}
                      </select>
                      {f('upgrade_toggle') && <label className="switch"><input type="checkbox" checked={p.active} disabled={busy || parcActive} onChange={(e) => pitOk(pit, p.driver_id ? `el auto de ${drivers.find((x) => x.id === p.driver_id)?.name ?? 'ese piloto'}` : 'los dos autos') && call(() => supabase.rpc('rd_toggle', { p_project: p.id, p_active: e.target.checked, ...brk(pit) }), e.target.checked ? 'Mejora activada.' : 'Mejora desactivada.')} /><span>{p.active ? 'En uso' : 'Apagada'}</span></label>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Block>
        )}

        {section === 'motor' && <PuWear mode="resumen" d={d} drivers={drivers} busy={busy} parcActive={parcActive} call={call} pit={pit} weekend={weekend} wearOn={f('pu_wear')} />}
        {section === 'motor' && <ChassisWear mode="resumen" d={d} drivers={drivers} busy={busy} parcActive={parcActive} call={call} pit={pit} wearOn={f('chassis_wear')} />}
        {section === 'desgaste' && <PuWear mode="detalle" d={d} drivers={drivers} busy={busy} parcActive={parcActive} call={call} pit={pit} weekend={weekend} wearOn={f('pu_wear')} />}
        {section === 'desgaste' && <ChassisWear mode="detalle" d={d} drivers={drivers} busy={busy} parcActive={parcActive} call={call} pit={pit} wearOn={f('chassis_wear')} />}
        {show('motor') && <PowerUnitBlock d={d} raceNames={d.raceNames} drivers={drivers} />}
        {show('desarrollo') && f('parts') && <PartsBlock d={d} canMake={canMake} cat={cat} busy={busy} parcActive={parcActive} pit={pit} call={call} drivers={drivers} />}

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

// ───────────── Romper el parc fermé: se puede tocar el auto, pero larga desde la calle de boxes (mig 128)
const sesName = (pit) => (pit === 'sprint' ? 'la sprint' : 'la carrera');
const pitText = (pit, name) => (pit ? `\n\n🚧 El parc fermé está cerrado: si lo cambiás, ${name} larga ${sesName(pit)} desde la calle de boxes. No se puede deshacer.` : '');
const pitOk = (pit, cars) => !pit || window.confirm(`🚧 El parc fermé está cerrado.\n\nSi seguís, ${cars}: larga ${sesName(pit)} desde la calle de boxes. No se puede deshacer. ¿Lo cambiás igual?`);
const brk = (pit) => (pit ? { p_break: true } : {});
/** Componentes usados de un auto que se pueden volver a montar: gratis y sin contar para el límite */
function UsedUnits({ units, rpc, label, name, pit, disabled, call }) {
  const used = units.filter((u) => u.status === 'retirada').sort((a, b) => a.broken - b.broken || Number(a.wear) - Number(b.wear));
  if (!used.length) return null;
  return (
    <div style={{ marginTop: 12 }}>
      <h4 style={{ margin: '0 0 6px' }}>♻️ Usados en el depósito</h4>
      <p className="faint" style={{ fontSize: '0.85rem', margin: '0 0 6px' }}>Volver a montar uno usado es gratis y no cuenta como componente nuevo. Vuelve con el desgaste que tenía; el que sacás queda guardado acá.</p>
      <ul className="toggles">
        {used.map((u) => (
          <li key={u.id}>
            <span><strong>{label(u.part)}</strong> <small className="faint">{Math.round(Number(u.wear))} % de desgaste · retirado el {fmtDay(u.retired_at)}</small> {u.broken && <span className="tag red">Roto</span>}</span>
            {!u.broken && <ReuseBtn {...{ u, rpc, label, name, pit, disabled, call }} />}
          </li>
        ))}
      </ul>
    </div>
  );
}
function ReuseBtn({ u, rpc, label, name, pit, disabled, call }) {
  return <button type="button" className="btn small ghost" disabled={disabled} onClick={() => {
    if (window.confirm(`¿Volver a montar en el auto de ${name} este componente usado: ${label(u.part)} (${Math.round(Number(u.wear))} % de desgaste)?\n\nEs gratis y no cuenta para el límite.${pitText(pit, name)}`)) {
      call(() => supabase.rpc(rpc, { p_unit: u.id, ...brk(pit) }), `${label(u.part)}: volvió el usado al auto de ${name}.`);
    }
  }}>Usar el viejo ({Math.round(Number(u.wear))} %)</button>;
}
/** El usado con menos desgaste, si está mejor que el que tiene puesto */
const bestUsed = (units, drv, part, w) => units.filter((u) => u.driver_id === drv && u.part === part && u.status === 'retirada' && !u.broken && Number(u.wear) < w).sort((a, b) => Number(a.wear) - Number(b.wear))[0];

// ───────────── Desgaste de la unidad de potencia (pu_units)
const PU_PARTS = [['motor de combustión', 'Motor de combustión', 'El motor en sí: genera casi toda la potencia. Es el que más se gasta.'],
  ['turbo', 'Turbo', 'Comprime el aire que entra al motor. Se gasta igual que el motor.'],
  ['ERS (MGU-K)', 'ERS (MGU-K)', 'El motor eléctrico que recupera energía en las frenadas y la devuelve en las rectas.'],
  ['batería', 'Batería', 'Guarda la energía del ERS. Es la que más dura.']];
const PU_PART_F = { 'ERS (MGU-K)': 0.9, batería: 0.75 };
const ORIGIN = { original: 'Original de la temporada', rotura: 'Cambio por rotura', mejora: 'Mejora de I+D instalada', cambio: 'Cambio pedido por el equipo' };
const fmtDay = (iso) => new Date(iso).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' });
function puState(w) {
  if (w >= 100) return ['Pasado de vida', 'red', 'Hay que cambiarlo ya: está gastado del todo.'];
  if (w >= 85) return ['Cambiar ya', 'red', 'Le queda menos de un fin de semana.'];
  if (w >= 60) return ['Conviene cambiar pronto', '', 'Ya está gastado: si sigue, rompe más seguido.'];
  return ['Bien', 'ok', 'Todavía le queda vida.'];
}
// Mismo cálculo que la simulación (live.js → puRiskMul): hasta 60 % no cambia; al 100 %, el doble.
function puRisk(ws) {
  let x = 0;
  for (const n of ws) { if (n > 60) x += (Math.min(n, 100) - 60) / 40; if (n > 100) x += (n - 100) / 20; }
  return Math.min(6, 1 + x);
}

function PuWear({ mode, d, drivers, busy, parcActive, call, pit, weekend, wearOn }) {
  const lim = d.settings?.pu_limit ?? 4;
  const pen = d.settings?.pu_grid_penalty ?? 0;
  const price = Number(d.settings?.pu_unit_price ?? 1500000);
  const dur = Number(d.engine?.engines?.durability ?? 50);
  const ef = 1.25 - dur / 200;
  const perWeekend = (part) => 16.5 * (PU_PART_F[part] ?? 1) * ef; // carrera 12 + 3 prácticas + clasificación
  const pu = d.pu ?? [];
  const cur = (drv, part) => pu.find((u) => u.driver_id === drv && u.part === part && u.status === 'en_uso');
  const count = (drv, part) => pu.filter((u) => u.driver_id === drv && u.part === part).length;
  const who = (id) => drivers.find((x) => x.id === id)?.name ?? 'otro piloto';
  const label = (part) => PU_PARTS.find((x) => x[0] === part)?.[1] ?? part;
  const raceName = (id) => d.races?.find((r) => r.id === id)?.name;

  const replace = (drv, part) => {
    const n = count(drv, part) + 1;
    const extra = n > lim && weekend ? `\n\n⚠️ Sería el n.º ${n} de este componente en el auto (el límite es ${lim}): como ya empezó el fin de semana, ${who(drv)} larga la carrera desde la calle de boxes.` : n > lim && pen > 0 ? `\n\n⚠️ Sería el n.º ${n} de este componente en el auto (el límite es ${lim}): ${who(drv)} larga ${pen} lugares más atrás en la próxima carrera.` : `\n\nSería el n.º ${n} de ${lim} permitidos en la temporada.`;
    if (!window.confirm(`¿Poner un ${label(part).toLowerCase()} nuevo en el auto de ${who(drv)}?\n\nCuesta $ ${(price / 1e6).toLocaleString('es-AR')} M y arranca con 0 % de desgaste.${extra}${pitText(pit, who(drv))}`)) return;
    call(() => supabase.rpc('pu_replace', { p_driver: drv, p_part: part, ...brk(pit) }), `${label(part)} nuevo en el auto de ${who(drv)}.`);
  };
  const btn = (drv, part) => (
    <button type="button" className="btn small" disabled={busy || parcActive} onClick={() => replace(drv, part)}
      title={parcActive ? 'En parc fermé no se puede cambiar nada' : undefined}>Cambiar · $ {(price / 1e6).toLocaleString('es-AR')} M</button>
  );
  const bar = (w) => (
    <span className="bar" style={{ width: 110, display: 'inline-block', verticalAlign: 'middle' }} aria-label={`Desgaste ${Math.round(w)} %`}>
      <i style={{ width: `${Math.min(100, w)}%`, background: w >= 85 ? 'var(--red)' : w >= 60 ? '#f2b84b' : 'var(--ok, #3ad37c)' }} />
    </span>
  );

  if (!pu.length) {
    return <Block title="Desgaste del motor" hint="">
      <p className="muted" style={{ margin: 0 }}>Todavía no hay datos de desgaste para esta temporada.</p>
    </Block>;
  }

  if (mode === 'resumen') {
    const todo = [];
    for (const x of drivers) for (const [part] of PU_PARTS) { const u = cur(x.id, part); if (u && Number(u.wear) >= 60) todo.push({ x, part, w: Number(u.wear) }); }
    todo.sort((a, b) => b.w - a.w);
    return (
      <Block title="Qué hay que cambiar en el motor" hint={`Cada componente de la unidad de potencia se gasta en cada sesión que el auto sale a pista. Desde el 60 % ${wearOn ? 'rompe más seguido en carrera (al 100 %, el doble)' : 'conviene cambiarlo (cuando se active el desgaste en la simulación, va a romper más seguido)'}. Al cambiarlo comprás uno nuevo ($ ${(price / 1e6).toLocaleString('es-AR')} M) y cuenta para el límite de ${lim} por auto. El detalle de cada pieza y el historial están en la pestaña «Desgaste».`}>
        {todo.length ? (
          <ul className="toggles">
            {todo.map(({ x, part, w }) => {
              const [st, cls] = puState(w);
              return (
                <li key={`${x.id}-${part}`}>
                  <span><strong>{label(part)}</strong> · auto de {x.name} {bar(w)} <small className="faint">{Math.round(w)} %</small> <span className={'tag ' + cls}>{st}</span>
                    <small className="faint" style={{ display: 'block' }}>Lleva {count(x.id, part)} de {lim} en la temporada{count(x.id, part) + 1 > lim ? ` · el próximo cambio se sanciona con ${pen} lugares` : ''}.</small></span>
                  <span className="btn-row">{bestUsed(pu, x.id, part, w) && <ReuseBtn u={bestUsed(pu, x.id, part, w)} rpc="pu_reuse" label={label} name={x.name} pit={pit} disabled={busy || parcActive} call={call} />}{btn(x.id, part)}</span>
                </li>
              );
            })}
          </ul>
        ) : <p className="muted" style={{ margin: 0 }}>Nada para cambiar por ahora: todos los componentes están por debajo del 60 % de desgaste.</p>}
        {parcActive && <p className="faint" style={{ fontSize: '0.85rem', margin: '8px 0 0' }}>En parc fermé no se puede cambiar nada: esperá a que termine la carrera.</p>}
      </Block>
    );
  }

  const history = [...pu].sort((a, b) => new Date(b.fitted_at) - new Date(a.fitted_at));
  return (
    <>
      <Block title="Cómo funciona el desgaste del motor" hint="">
        <ul style={{ margin: 0, paddingLeft: '1.2em', lineHeight: 1.6 }}>
          <li><strong>La unidad de potencia tiene 4 componentes</strong> y cada auto tiene los suyos: motor de combustión, turbo, ERS (MGU-K) y batería.</li>
          <li><strong>Se gastan cada vez que el auto sale a pista:</strong> una carrera gasta 12 %, una sprint 4 %, una clasificación 1,5 % y una práctica 1 %. Un fin de semana normal, unos {Math.round(perWeekend('motor de combustión'))} % del motor. El ERS se gasta un 10 % menos y la batería un 25 % menos.</li>
          <li><strong>Tu proveedor ({d.engine?.engines?.name ?? 'sin asignar'}) influye:</strong> con durabilidad {dur}, tus componentes se gastan {ef < 1 ? `un ${Math.round((1 - ef) * 100)} % menos` : ef > 1 ? `un ${Math.round((ef - 1) * 100)} % más` : 'lo normal'} que con un motor promedio.</li>
          <li><strong>Hasta el 60 % no pasa nada.</strong> Desde ahí {wearOn ? 'rompe más seguido en carrera: al 80 % una vez y media más, al 100 % el doble y pasado de 100 % mucho más' : 'conviene cambiarlo: cuando los admins activen el desgaste en la simulación, un componente gastado va a romper más seguido en carrera (al 100 %, el doble)'}.</li>
          <li><strong>Para cambiar uno</strong> tocá «Cambiar»: comprás uno nuevo (${(price / 1e6).toLocaleString('es-AR')} M) que arranca en 0 %. En parc fermé también se puede, pero ese auto larga desde la calle de boxes.</li>
          <li><strong>También podés volver a montar uno usado</strong> del depósito: es gratis y no cuenta como cambio. Los que se rompieron no sirven más.</li>
          <li><strong>Límite: {lim} de cada componente por auto en la temporada</strong> (el original cuenta como 1). Si un auto usa uno más entre fechas o por una rotura, ese piloto larga {pen} lugares más atrás en la carrera siguiente; si lo cambiás con el fin de semana ya empezado, larga desde la calle de boxes. Cuentan también los cambios por rotura y las mejoras de I+D del motor, que traen un componente nuevo.</li>
        </ul>
      </Block>

      {drivers.map((x) => {
        const ws = PU_PARTS.map(([p]) => Number(cur(x.id, p)?.wear ?? 0));
        const risk = puRisk(ws);
        return (
          <Block key={x.id} title={`🚗 Auto de ${x.name}`} hint="">
            <div className="table-scroll">
              <table className="tower wear-table">
                <thead><tr><th scope="col">Componente</th><th scope="col">Desgaste</th><th scope="col">Le queda</th><th scope="col" className="num">Usados</th><th scope="col">Desde</th><th scope="col" /></tr></thead>
                <tbody>
                  {PU_PARTS.map(([part, name, desc]) => {
                    const u = cur(x.id, part);
                    const w = Number(u?.wear ?? 0);
                    const [st, cls, why] = puState(w);
                    const left = Math.max(0, (100 - w) / perWeekend(part));
                    const n = count(x.id, part);
                    return (
                      <tr key={part}>
                        <td><strong>{name}</strong><small className="faint" style={{ display: 'block', maxWidth: 260 }}>{desc}</small></td>
                        <td>{bar(w)} <b>{Math.round(w)} %</b><br /><span className={'tag ' + cls} title={why}>{st}</span></td>
                        <td>{w >= 100 ? 'Nada' : `≈ ${left.toLocaleString('es-AR', { maximumFractionDigits: 1 })} fin${left >= 1.95 ? 'es' : ''} de semana`}</td>
                        <td className="num"><span className={n > lim ? 'tag red' : n === lim ? 'tag' : ''}>{n} de {lim}</span></td>
                        <td>{u ? `${fmtDay(u.fitted_at)}${raceName(u.fitted_race_id) ? ` · desde ${raceName(u.fitted_race_id)}` : ''}` : '—'}<small className="faint" style={{ display: 'block' }}>{u ? ORIGIN[u.origin] : ''}</small></td>
                        <td>{btn(x.id, part)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="faint" style={{ fontSize: '0.85rem', margin: '8px 0 0' }}>
              {risk > 1 ? `Con este desgaste, el riesgo de rotura de la unidad de potencia es ${risk.toLocaleString('es-AR', { maximumFractionDigits: 1 })} veces el normal${wearOn ? '' : ' (todavía no cuenta en la simulación)'}.` : 'Con este desgaste el riesgo de rotura es el normal.'}
            </p>
            <UsedUnits units={pu.filter((u) => u.driver_id === x.id)} rpc="pu_reuse" label={label} name={x.name} pit={pit} disabled={busy || parcActive} call={call} />
          </Block>
        );
      })}

      <Block title="Historial de cambios" hint="Cada vez que se puso un componente nuevo en un auto: cuándo, desde qué carrera y por qué.">
        <div className="table-scroll">
          <table className="tower">
            <thead><tr><th scope="col">Fecha</th><th scope="col">Desde la carrera</th><th scope="col">Auto</th><th scope="col">Componente</th><th scope="col">Motivo</th><th scope="col" className="num">Desgaste</th></tr></thead>
            <tbody>
              {history.map((u) => (
                <tr key={u.id}>
                  <td>{fmtDay(u.fitted_at)}</td>
                  <td>{raceName(u.fitted_race_id) ?? '—'}</td>
                  <td>{who(u.driver_id)}</td>
                  <td>{label(u.part)}</td>
                  <td>{ORIGIN[u.origin]}{u.note ? <small className="faint" style={{ display: 'block' }}>{u.note}</small> : null}{u.created_by_name ? <small className="faint" style={{ display: 'block' }}>por {u.created_by_name}</small> : null}</td>
                  <td className="num">{Math.round(Number(u.wear))} %<small className="faint" style={{ display: 'block' }}>{u.status === 'en_uso' ? 'en uso' : `retirado el ${fmtDay(u.retired_at)}`}</small></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Block>
    </>
  );
}

// ───────────── Desgaste del chasis y la aerodinámica (chassis_units)
// Misma cuenta que private.chassis_loss: desde el 40 % se pierde rendimiento, al 100 % lo de la tabla (tope 1,5×)
const CH_PARTS = [
  ['alerón delantero', 'Alerón delantero', 'Da carga adelante y ordena el aire para el resto del auto. Además de gastarse, cada toque en carrera le suma 15 %.', { downforce: 3, grip: 1 }],
  ['alerón trasero', 'Alerón trasero', 'Da carga atrás: estabilidad en curvas rápidas y en las frenadas.', { downforce: 3 }],
  ['piso', 'Piso', 'Genera la mayor parte de la carga del auto. Es la pieza que más se gasta (roza con los pianos).', { downforce: 4, grip: 1 }],
  ['difusor', 'Difusor', 'Saca el aire de abajo del auto y ayuda al piso a pegarse al suelo.', { downforce: 2, grip: 1 }],
  ['suspensión delantera', 'Suspensión delantera', 'Mantiene las gomas apoyadas: gastada, el auto agarra menos y gasta más gomas.', { grip: 2, tyre_wear: 2 }],
  ['suspensión trasera', 'Suspensión trasera', 'Lo mismo atrás: tracción a la salida de las curvas y cuidado de las gomas.', { grip: 2, tyre_wear: 2 }]];
const CH_F = { piso: 1.1, difusor: 0.9, 'suspensión delantera': 0.8, 'suspensión trasera': 0.8 };
const CH_ORIGIN = { original: 'Nueva para todos (arranque del sistema)', reparacion: 'Arreglada en un informe de reparación', mejora: 'Mejora de I+D instalada', cambio: 'Cambio pedido por el equipo' };
const ATTR_ES = { downforce: 'carga', grip: 'agarre', tyre_wear: 'cuidado de gomas' };
function chState(w) {
  if (w >= 100) return ['Destruida', 'red', 'Está perdiendo todo lo que puede perder y un poco más.'];
  if (w >= 70) return ['Cambiar ya', 'red', 'Ya le saca bastante rendimiento al auto.'];
  if (w >= 40) return ['Perdiendo rendimiento', '', 'Desde el 40 % el auto empieza a andar menos.'];
  return ['Bien', 'ok', 'No le saca nada al auto.'];
}
function chLoss(units) {
  const out = {};
  for (const u of units) {
    const k = Math.min(1.5, Math.max(0, (Number(u.wear) - 40) / 60));
    if (!k) continue;
    const eff = CH_PARTS.find((x) => x[0] === u.part)?.[3] ?? {};
    for (const [a, v] of Object.entries(eff)) out[a] = (out[a] ?? 0) + v * k;
  }
  return out;
}
const lossText = (l) => Object.entries(l).filter(([, v]) => v >= 0.05).map(([a, v]) => `−${v.toLocaleString('es-AR', { maximumFractionDigits: 1 })} de ${ATTR_ES[a] ?? a}`).join(', ');

function ChassisWear({ mode, d, drivers, busy, parcActive, call, pit, wearOn }) {
  const price = Number(d.settings?.chassis_part_price ?? 600000);
  const ch = d.ch ?? [];
  const cur = (drv, part) => ch.find((u) => u.driver_id === drv && u.part === part && u.status === 'en_uso');
  const who = (id) => drivers.find((x) => x.id === id)?.name ?? 'otro piloto';
  const label = (part) => CH_PARTS.find((x) => x[0] === part)?.[1] ?? part;
  const raceName = (id) => d.races?.find((r) => r.id === id)?.name;
  const perWeekend = (part) => 14.5 * (CH_F[part] ?? 1); // carrera 10 + clasificación 1,5 + 3 prácticas
  const priceTxt = `$ ${(price / 1e6).toLocaleString('es-AR')} M`;
  const replace = (drv, part) => {
    if (!window.confirm(`¿Poner un ${label(part).toLowerCase()} nuevo en el auto de ${who(drv)}?\n\nCuesta ${priceTxt}, arranca con 0 % de desgaste y no tiene límite por temporada.${pitText(pit, who(drv))}`)) return;
    call(() => supabase.rpc('chassis_replace', { p_driver: drv, p_part: part, ...brk(pit) }), `${label(part)} nuevo en el auto de ${who(drv)}.`);
  };
  const btn = (drv, part) => (
    <button type="button" className="btn small" disabled={busy || parcActive} onClick={() => replace(drv, part)}
      title={parcActive ? 'En parc fermé no se puede cambiar nada' : undefined}>Cambiar · {priceTxt}</button>
  );
  const bar = (w) => (
    <span className="bar" style={{ width: 110, display: 'inline-block', verticalAlign: 'middle' }} aria-label={`Desgaste ${Math.round(w)} %`}>
      <i style={{ width: `${Math.min(100, w)}%`, background: w >= 70 ? 'var(--red)' : w >= 40 ? '#f2b84b' : 'var(--ok, #3ad37c)' }} />
    </span>
  );
  if (!ch.length) {
    return mode === 'resumen' ? null : <Block title="Desgaste del chasis y la aerodinámica" hint=""><p className="muted" style={{ margin: 0 }}>Todavía no hay datos de desgaste del chasis para esta temporada.</p></Block>;
  }

  if (mode === 'resumen') {
    const todo = [];
    for (const x of drivers) for (const [part] of CH_PARTS) { const u = cur(x.id, part); if (u && Number(u.wear) >= 40) todo.push({ x, part, u, w: Number(u.wear) }); }
    todo.sort((a, b) => b.w - a.w);
    return (
      <Block title="Qué hay que cambiar en el chasis y la aerodinámica" hint={`Alerones, piso, difusor y suspensiones se gastan en cada sesión y con cada toque. No se rompen: desde el 40 % el auto de ese piloto ${wearOn ? 'pierde carga, agarre o cuidado de gomas' : 'perdería rendimiento (ahora está apagado)'}. Cambiar una pieza cuesta ${priceTxt}, sin límite por temporada. El detalle está en la pestaña «Desgaste».`}>
        {todo.length ? (
          <ul className="toggles">
            {todo.map(({ x, part, u, w }) => {
              const [st, cls] = chState(w);
              const l = lossText(chLoss([u]));
              return (
                <li key={`${x.id}-${part}`}>
                  <span><strong>{label(part)}</strong> · auto de {x.name} {bar(w)} <small className="faint">{Math.round(w)} %</small> <span className={'tag ' + cls}>{st}</span>
                    {l && <small className="faint" style={{ display: 'block' }}>Le está sacando {l} al auto.</small>}</span>
                  <span className="btn-row">{bestUsed(ch, x.id, part, w) && <ReuseBtn u={bestUsed(ch, x.id, part, w)} rpc="chassis_reuse" label={label} name={x.name} pit={pit} disabled={busy || parcActive} call={call} />}{btn(x.id, part)}</span>
                </li>
              );
            })}
          </ul>
        ) : <p className="muted" style={{ margin: 0 }}>Nada para cambiar por ahora: todas las piezas están por debajo del 40 % de desgaste.</p>}
      </Block>
    );
  }

  const history = [...ch].filter((u) => u.origin !== 'original' || u.status !== 'en_uso' || Number(u.wear) > 0)
    .sort((a, b) => new Date(b.fitted_at) - new Date(a.fitted_at));
  return (
    <>
      <Block title="Cómo funciona el desgaste del chasis y la aerodinámica" hint="">
        <ul style={{ margin: 0, paddingLeft: '1.2em', lineHeight: 1.6 }}>
          <li><strong>Cada auto tiene 6 piezas que se gastan:</strong> alerón delantero, alerón trasero, piso, difusor, suspensión delantera y suspensión trasera.</li>
          <li><strong>Se gastan cada vez que el auto sale a pista:</strong> una carrera gasta 10 %, una sprint 3,5 %, una clasificación 1,5 % y una práctica 1 %. El piso se gasta un 10 % más; el difusor un 10 % menos y las suspensiones un 20 % menos. Cada toque en carrera le suma 15 % al alerón delantero.</li>
          <li><strong>No se rompen, pero el auto anda menos:</strong> hasta el 40 % no pasa nada. Desde ahí el auto de ese piloto va perdiendo carga, agarre o cuidado de gomas (según la pieza), y al 100 % pierde lo máximo. {wearOn ? '' : 'Por ahora está apagado: no le saca rendimiento a nadie.'}</li>
          <li><strong>Para cambiar una</strong> tocá «Cambiar»: comprás una nueva ({priceTxt}) que arranca en 0 %. No hay límite por temporada. En parc fermé también se puede, pero ese auto larga desde la calle de boxes.</li>
          <li><strong>También podés volver a montar una usada</strong> del depósito, gratis y con el desgaste que tenía.</li>
          <li><strong>También quedan nuevas</strong> cuando un admin aprueba un informe de reparación que incluye esa pieza, o cuando instalás una mejora de I+D de esa pieza.</li>
        </ul>
      </Block>

      {drivers.map((x) => {
        const units = CH_PARTS.map(([p]) => cur(x.id, p)).filter(Boolean);
        const l = lossText(chLoss(units));
        return (
          <Block key={x.id} title={`🏎️ Chasis del auto de ${x.name}`} hint="">
            <div className="table-scroll">
              <table className="tower wear-table">
                <thead><tr><th scope="col">Pieza</th><th scope="col">Desgaste</th><th scope="col">Hasta el 40 %</th><th scope="col">Qué pierde al 100 %</th><th scope="col">Desde</th><th scope="col" /></tr></thead>
                <tbody>
                  {CH_PARTS.map(([part, name, desc, eff]) => {
                    const u = cur(x.id, part);
                    const w = Number(u?.wear ?? 0);
                    const [st, cls, why] = chState(w);
                    const left = Math.max(0, (40 - w) / perWeekend(part));
                    return (
                      <tr key={part}>
                        <td><strong>{name}</strong><small className="faint" style={{ display: 'block', maxWidth: 260 }}>{desc}</small></td>
                        <td>{bar(w)} <b>{Math.round(w)} %</b><br /><span className={'tag ' + cls} title={why}>{st}</span></td>
                        <td>{w >= 40 ? 'Ya está perdiendo' : `≈ ${left.toLocaleString('es-AR', { maximumFractionDigits: 1 })} fin${left >= 1.95 ? 'es' : ''} de semana`}</td>
                        <td><small>{Object.entries(eff).map(([a, v]) => `−${v} de ${ATTR_ES[a]}`).join(', ')}</small></td>
                        <td>{u ? `${fmtDay(u.fitted_at)}${raceName(u.fitted_race_id) ? ` · desde ${raceName(u.fitted_race_id)}` : ''}` : '—'}<small className="faint" style={{ display: 'block' }}>{u ? CH_ORIGIN[u.origin] : ''}</small></td>
                        <td>{btn(x.id, part)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="faint" style={{ fontSize: '0.85rem', margin: '8px 0 0' }}>
              {l ? `Ahora mismo el desgaste le saca al auto: ${l}${wearOn ? '' : ' (apagado: todavía no cuenta)'}.` : 'Ahora mismo el desgaste no le saca nada al auto.'}
            </p>
            <UsedUnits units={ch.filter((u) => u.driver_id === x.id)} rpc="chassis_reuse" label={label} name={x.name} pit={pit} disabled={busy || parcActive} call={call} />
          </Block>
        );
      })}

      {history.length > 0 && (
        <Block title="Historial de cambios del chasis" hint="Cada vez que se puso una pieza nueva en un auto: cuándo, desde qué carrera y por qué.">
          <div className="table-scroll">
            <table className="tower">
              <thead><tr><th scope="col">Fecha</th><th scope="col">Desde la carrera</th><th scope="col">Auto</th><th scope="col">Pieza</th><th scope="col">Motivo</th><th scope="col" className="num">Desgaste</th></tr></thead>
              <tbody>
                {history.map((u) => (
                  <tr key={u.id}>
                    <td>{fmtDay(u.fitted_at)}</td>
                    <td>{raceName(u.fitted_race_id) ?? '—'}</td>
                    <td>{who(u.driver_id)}</td>
                    <td>{label(u.part)}</td>
                    <td>{CH_ORIGIN[u.origin]}{u.note ? <small className="faint" style={{ display: 'block' }}>{u.note}</small> : null}{u.created_by_name ? <small className="faint" style={{ display: 'block' }}>por {u.created_by_name}</small> : null}</td>
                    <td className="num">{Math.round(Number(u.wear))} %<small className="faint" style={{ display: 'block' }}>{u.status === 'en_uso' ? 'en uso' : `retirada el ${fmtDay(u.retired_at)}`}</small></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Block>
      )}
    </>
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
  const unitsOf = (driverId, part) => (d.pu?.length
    ? d.pu.filter((u) => u.driver_id === driverId && u.part === part).length
    : 1 + (d.puRepairs ?? []).filter((r) => r.status === 'aprobado' && r.pu_part === part && r.driver_id === driverId).length
      + d.projects.filter((p) => p.installed_at && cat(p.catalog_id)?.is_pu && cat(p.catalog_id)?.part === part && (p.driver_id == null || p.driver_id === driverId)).length);
  const fails = (d.puRepairs ?? []).filter((r) => r.status === 'aprobado');
  const who = (id) => drivers.find((x) => x.id === id)?.name ?? 'otro auto';
  return (
    <Block title="Motor y unidades de potencia" hint={`El motor es un contrato con el proveedor por toda la temporada: se paga una sola vez cuando lo asigna un admin (los equipos de fábrica pagan la mitad). Cada auto tiene su propia unidad de potencia y puede usar hasta ${lim} de cada componente en la temporada: si un auto usa uno más, ese piloto larga la carrera siguiente con lugares de penalización. Cada componente se gasta con el uso (el detalle está en la pestaña «Desgaste») y además en cada carrera hay una chance de rotura que depende de la fiabilidad del auto. Si se rompe, se reemplaza esa parte con un informe de reparación que aprueba un admin. Cuentan para el límite: el original, los cambios por rotura, las mejoras de I+D del motor y los cambios que pidas vos.`}>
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

function PartsBlock({ d, canMake, cat, busy, parcActive, pit, call, drivers }) {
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
                      if (pitOk(pit, `el auto de ${who(dId)} (o los dos, si la pieza que sale estaba en los dos)`)) call(() => supabase.rpc('part_use', { p_unit: u.id, p_use: true, p_driver: dId, ...brk(pit) }), `Pieza montada en el auto de ${who(dId)}.`);
                    }}>Montar</button>
                  </span>
                )}
                {st === 'montada' && <button className="btn small ghost" disabled={busy || parcActive} onClick={() => pitOk(pit, u.driver_id ? `el auto de ${who(u.driver_id) ?? 'ese piloto'}` : 'los dos autos') && call(() => supabase.rpc('part_use', { p_unit: u.id, p_use: false, ...brk(pit) }), 'Pieza guardada en el depósito.')}>Sacar</button>}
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
    // Todo junto y una sola recarga; si alguna falla, quedan sin guardar sólo las que faltan
    const left = { ...draft };
    await call(async () => {
      for (const [k, v] of Object.entries(draft)) {
        const [ses, id] = k.split(':');
        const r = await supabase.rpc('approve_auto_tyres', { p_race: d.next.id, p_session: ses, p_driver: Number(id), p_new_sets: Number(v) });
        if (r.error) return r;
        delete left[k];
      }
      return { data: true };
    }, 'Aprobación guardada.');
    setDraft(left); q.reload();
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
  const save = async (ids, from = ids[0]) => {
    setBusy(true); setMsg(null);
    const alloc = cur(from);
    for (const id of ids) {
      const { error } = await supabase.rpc('set_tyre_choice', { p_race: raceId, p_driver: id, p_alloc: alloc });
      if (error) { setBusy(false); setMsg({ err: true, t: error.message }); return; }
    }
    setBusy(false); setDraft((dd) => Object.fromEntries(Object.entries(dd).filter(([k]) => !ids.includes(Number(k))))); setMsg({ t: ids.length > 1 ? 'Guardado para los dos pilotos.' : 'Guardado.' }); q.reload(); onSaved?.();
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
                    {drivers.length > 1 && <button type="button" className="btn small ghost" disabled={busy || n !== total} onClick={() => save(drivers.map((x) => x.id), dr.id)}>Usar lo mismo para los dos</button>}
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
    <Block title="Setup del auto" hint="El setup ideal depende del circuito, del gusto de cada piloto y de un ajuste de esa fecha (las dos últimas cosas son secretas). Arrancá de un preset, probá en las prácticas, pedile su opinión al piloto o ayuda a la IA. Un buen setup mejora el rendimiento; uno malo lo empeora. Se congela cuando arranca la clasificación (parc fermé). También lo podés ajustar desde la página en vivo de las prácticas.">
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
  useEffect(() => { setMode(cur?.mode ?? 'auto'); setRuns(cur?.runs ?? []); setTowFor(cur?.tow_for ?? ''); setTowSeg(cur?.tow_seg ?? 3); }, [driver, session, JSON.stringify(cur ?? null)]); // eslint-disable-line react-hooks/exhaustive-deps -- por contenido: una recarga no pisa lo que estás editando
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
  const simId = sprint ? d.sprintSim : d.raceSim;
  const row = d.strategies.find((s) => s.driver_id === Number(driver));
  const cur = row ? (sprint ? { plan: row.sprint_plan, custom: row.sprint_custom } : row) : null;
  const [start, setStart] = useState('M');
  const [stops, setStops] = useState([{ pct: 0.45, tyre: 'H' }]);
  const [startSet, setStartSet] = useState('new');
  // Sin nada guardado se abre en «Automática», que es lo que va a correr (antes mostraba medio → duro como si estuviera guardado)
  const curKey = JSON.stringify(cur ?? null);
  const [custom, setCustom] = useState(false);
  useEffect(() => {
    const c = cur?.plan === 'custom' ? cur.custom : null;
    setCustom(cur?.plan === 'custom'); setStart(c?.start ?? 'M'); setStartSet(c?.start_set ?? 'new');
    setStops(c ? (c.stops ?? []).map((x) => ({ ...x, set: x.set ?? 'new' })) : sprint ? [] : [{ pct: 0.48, tyre: 'H', set: 'new' }]);
  }, [driver, curKey, sprint]); // eslint-disable-line react-hooks/exhaustive-deps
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
  // ¿Lo que se ve es lo que está guardado?
  const flat = (st, set, l) => JSON.stringify([st, set ?? 'new', (l ?? []).map((x) => [Math.round(x.pct * 1000), x.tyre, x.set ?? 'new'])]);
  const saved = cur?.plan === 'custom' ? flat(cur.custom?.start, cur.custom?.start_set, cur.custom?.stops) : null;
  const unsaved = custom && flat(start, startSet, stops) !== saved;
  const oneCompound = new Set(stints.map(([t]) => t)).size < 2;
  const name = drivers.find((x) => x.id === Number(driver))?.name;
  const mode = cur?.plan ? (cur.plan === 'custom' ? 'armada por vos' : cur.plan === 'auto' ? 'automática (IA)' : `plan ${cur.plan}`) : sprint ? 'automática (medios sin parar)' : 'automática (IA)';
  return (
    <Block title={hasSprint ? 'Estrategia de la sprint y de la carrera' : 'Estrategia de carrera'} hint={sprint
      ? `La sprint tiene ${total} vueltas y su propia estrategia: se puede ir sin parar (no hace falta usar dos compuestos). Se puede cambiar hasta que se arma la sprint. Si no armás nada, larga con medios y no para.`
      : `Se puede cambiar hasta que se arma la carrera (también durante el parc fermé${hasSprint ? ' y después de la sprint' : ''}). La carrera tiene ${total} vueltas. Si no armás nada, la calculan los ingenieros (IA). Con la carrera armada queda fijo el neumático de largada, pero las paradas se siguen pudiendo cambiar.`}>
      {hasSprint && (
        <div className="seg" role="group" aria-label="Sesión" style={{ marginBottom: 10 }}>
          <button type="button" className={sess === 'sprint' ? 'on' : ''} aria-pressed={sess === 'sprint'} onClick={() => setSess('sprint')}>Sprint{d.sprintLocked ? ' (fija)' : ''}</button>
          <button type="button" className={sess === 'carrera' ? 'on' : ''} aria-pressed={sess === 'carrera'} onClick={() => setSess('carrera')}>Carrera{d.stratLocked ? ' (fija)' : ''}</button>
        </div>
      )}
      {locked && simId && (
        <div className="sealed-box">
          <strong>La {sprint ? 'sprint' : 'carrera'} ya está armada, pero las paradas se pueden cambiar</strong>
          <p className="muted" style={{ margin: '4px 0 8px' }}>El neumático de largada queda fijo. Elegí en qué vueltas para cada piloto y con qué goma: el automático lo cumple solo, salvo lluvia, Safety Car, un pinchazo o goma muy gastada. También vale durante la carrera, para las paradas que faltan.</p>
          {drivers.map((x) => <SealedStrategy key={simId + ':' + x.id} simId={simId} driver={x.id} name={x.name} sprint={sprint} />)}
        </div>
      )}
      {locked ? <p className="faint">{simId ? 'La estrategia de antes de armarse ya no se edita.' : `La ${sprint ? 'sprint' : 'carrera'} ya se corrió.`}</p> : <>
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
              <label>En la vuelta <b>{lapOf(s.pct)}</b><input type="range" min="6" max="92" value={Math.round(s.pct * 100)} onChange={(e) => upd(i, 'pct', Number(e.target.value) / 100)} aria-label={`Vuelta de la parada ${i + 1}`} /></label>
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
      {unsaved && <p className="msg err" role="status" style={{ marginTop: 12 }}>Esta estrategia de {name} todavía no está guardada. Si no tocás «Guardar», corre con la {saved ? 'última que guardaste' : sprint ? 'de siempre (medios sin parar)' : 'automática (IA)'}.</p>}
      <div className="btn-row" style={{ marginTop: 12 }}>
        {custom
          ? <button className="btn" disabled={busy || locked || !ordered} onClick={() => call(() => supabase.rpc('set_custom_strategy', { p_race: d.next.id, p_driver: Number(driver), p_start: start, p_stops: stops.map((x) => ({ pct: x.pct, tyre: x.tyre, set: x.set ?? 'new' })), p_start_set: startSet, p_session: sprint ? 'sprint' : 'carrera' }), `Estrategia ${sprint ? 'de la sprint ' : ''}de ${name} guardada.`)}>Guardar estrategia de {name}</button>
          : <button className="btn" disabled={busy || locked} onClick={() => call(() => supabase.rpc('set_strategy', { p_race: d.next.id, p_driver: Number(driver), p_plan: 'auto', p_session: sprint ? 'sprint' : 'carrera' }), `${name}: estrategia automática${sprint ? ' en la sprint' : ''}.`)}>Dejar a {name} en automático</button>}
      </div>
      </>}
    </Block>
  );
}
