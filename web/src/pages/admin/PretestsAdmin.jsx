import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useBase, teamIn } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { fmtDateTime } from '../../lib/format';
import { TEST_COLS, testSim, testStatus, testStatusLabel } from '../../lib/upcoming';
import { Loading } from '../../components/ui';
import { useSaver, Field } from './shared';

// Los inputs datetime-local se interpretan siempre en hora argentina (UTC-3).
const toArg = (iso) => (iso ? new Date(new Date(iso).getTime() - 3 * 3600000).toISOString().slice(0, 16) : '');
const fromArg = (v) => (v ? new Date(`${v}:00-03:00`).toISOString() : null);

const SIM_STATUS = { programada: 'Sellado, por empezar', en_vivo: 'En vivo', terminada: 'Terminado' };

async function invoke(body) {
  const { data, error } = await supabase.functions.invoke('simulate-race', { body });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error ?? msg; } catch { /* sin cuerpo */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

/** Arma lo que espera save_pretest a partir de un test ya cargado. */
const payloadOf = (t, sess, over = {}) => ({
  id: t.id, season_id: t.season_id, name: t.name, circuit_id: t.circuit_id, starts_at: t.starts_at, duration_min: t.duration_min,
  mode: sess?.mode ?? 'progresiva', auto: sess?.auto ?? false, lead_minutes: sess?.lead_minutes ?? 15, notes: t.notes,
  drivers: t.pretest_drivers.map((d) => ({ driver_id: d.driver_id, team_id: d.team_id })), ...over,
});

export default function PretestsAdmin() {
  const base = useBase();
  const [sid, setSid] = useState(null);
  const [edit, setEdit] = useState(null);
  const [cancel, setCancel] = useState(null);
  const s = useSaver();
  const b = base.data;
  const season = sid ?? b?.current?.id;

  const q = useQuery(season ? `admin:pretests:${season}` : null, async () => {
    const tests = await supabase.from('pretests').select(TEST_COLS).eq('season_id', season).order('starts_at').then(must);
    const raceIds = tests.map((t) => t.race_id);
    const [sessions, entries] = await Promise.all([
      raceIds.length ? supabase.from('race_sessions').select('*').in('race_id', raceIds).eq('session', 'practica1').then(must) : [],
      supabase.from('season_entries').select('driver_id, team_id').eq('season_id', season).then(must),
    ]);
    return { tests, sessions, entries };
  }, [season]);

  if (!b || !q.data) return <Loading />;
  const seasonNumber = b.season[season]?.number;
  const sessOf = (t) => q.data.sessions.find((x) => x.race_id === t.race_id);
  const reload = () => q.reload();

  // Pilotos que se pueden elegir: los inscriptos en la temporada y, además, cualquier piloto activo con equipo.
  const cand = [];
  const seen = new Set();
  for (const e of q.data.entries) { if (b.driver[e.driver_id] && !seen.has(e.driver_id)) { seen.add(e.driver_id); cand.push({ driver_id: e.driver_id, team_id: e.team_id }); } }
  for (const d of b.drivers) { if (d.active && d.team_id && !seen.has(d.id)) { seen.add(d.id); cand.push({ driver_id: d.id, team_id: d.team_id }); } }
  const groups = [];
  for (const c of cand) {
    let g = groups.find((x) => x.team_id === c.team_id);
    if (!g) { g = { team_id: c.team_id, team: teamIn(b.team[c.team_id], seasonNumber), rows: [] }; groups.push(g); }
    g.rows.push(c);
  }
  groups.sort((x, y) => (x.team?.name ?? '').localeCompare(y.team?.name ?? '', 'es'));
  groups.forEach((g) => g.rows.sort((x, y) => (b.driver[x.driver_id]?.name ?? '').localeCompare(b.driver[y.driver_id]?.name ?? '', 'es')));

  const set = (k) => (e) => setEdit({ ...edit, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const togglePilot = (c) => {
    const sel = { ...edit.sel };
    if (sel[c.driver_id]) delete sel[c.driver_id]; else sel[c.driver_id] = c.team_id;
    setEdit({ ...edit, sel });
  };
  const toggleTeam = (g) => {
    const sel = { ...edit.sel };
    const all = g.rows.every((c) => sel[c.driver_id]);
    for (const c of g.rows) { if (all) delete sel[c.driver_id]; else sel[c.driver_id] = c.team_id; }
    setEdit({ ...edit, sel });
  };
  const setAll = (on) => setEdit({ ...edit, sel: on ? Object.fromEntries(cand.map((c) => [c.driver_id, c.team_id])) : {} });
  const nSel = edit ? Object.keys(edit.sel).length : 0;

  const startNew = () => setEdit({
    name: '', circuit_id: '', starts_at: '', duration_min: 20, mode: 'progresiva', auto: false, lead_minutes: 15, notes: '',
    sel: Object.fromEntries(cand.map((c) => [c.driver_id, c.team_id])),
  });
  const startEdit = (t) => {
    const sess = sessOf(t);
    setEdit({
      id: t.id, name: t.name, circuit_id: t.circuit_id ?? '', starts_at: toArg(t.starts_at), duration_min: t.duration_min,
      mode: sess?.mode ?? 'progresiva', auto: sess?.auto ?? false, lead_minutes: sess?.lead_minutes ?? 15, notes: t.notes ?? '',
      sel: Object.fromEntries(t.pretest_drivers.map((d) => [d.driver_id, d.team_id])),
    });
  };
  const pickCircuit = (e) => {
    const c = b.circuit[e.target.value];
    setEdit({ ...edit, circuit_id: e.target.value, name: edit.name || (c ? c.name : '') });
  };

  const save = async (e) => {
    e.preventDefault();
    const starts = fromArg(edit.starts_at);
    if (!starts) { s.setMsg({ err: true, t: 'Poné fecha y hora.' }); return; }
    if (!nSel) { s.setMsg({ err: true, t: 'Elegí al menos un piloto.' }); return; }
    const ok = await s.run(() => supabase.rpc('save_pretest', {
      p: {
        id: edit.id ?? null, season_id: season, name: edit.name, circuit_id: Number(edit.circuit_id), starts_at: starts,
        duration_min: Number(edit.duration_min), mode: edit.mode, auto: !!edit.auto, lead_minutes: Number(edit.lead_minutes) || 15,
        notes: edit.notes, drivers: Object.entries(edit.sel).map(([driver_id, team_id]) => ({ driver_id: Number(driver_id), team_id })),
      },
    }), 'Test guardado.');
    if (ok) { setEdit(null); reload(); }
  };

  const seal = async (t) => {
    const ok = await s.run(() => invoke({ race_id: t.race_id, session: 'practica1' }), 'Test simulado y sellado. El hash ya es público.');
    if (ok) reload();
  };
  // Empezar ahora: lo adelanta (2 minutos si es en vivo, de una si es instantáneo) y lo sella.
  const startNow = async (t) => {
    const sess = sessOf(t);
    const instant = sess?.mode === 'instantanea';
    if (!confirm(instant ? `¿Simular ahora "${t.name}"? El resultado sale de una.` : `¿Empezar "${t.name}" ahora? Arranca en 2 minutos y se transmite en vivo ${t.duration_min} minutos.`)) return;
    const at = new Date(Date.now() + (instant ? 0 : 120000)).toISOString();
    const ok = await s.run(async () => {
      const r = await supabase.rpc('save_pretest', { p: payloadOf(t, sess, { starts_at: at, auto: false }) });
      if (r.error) throw r.error;
      return invoke({ race_id: t.race_id, session: 'practica1' });
    }, instant ? 'Test simulado.' : 'El test empieza en 2 minutos. Ya está en En vivo.');
    if (ok) reload();
  };
  const toggleCancelled = async (t) => {
    const on = !t.cancelled;
    if (on && !confirm(`¿Cancelar "${t.name}"? Deja de aparecer en la cuenta regresiva.`)) return;
    const ok = await s.run(() => supabase.rpc('set_pretest_cancelled', { p_id: t.id, p_cancelled: on }), on ? 'Test cancelado.' : 'Test reactivado.');
    if (ok) reload();
  };
  const del = async (t) => {
    if (!confirm(`¿Borrar "${t.name}"? No se puede deshacer.`)) return;
    const ok = await s.run(() => supabase.rpc('delete_pretest', { p_id: t.id }), 'Test borrado.');
    if (ok) reload();
  };
  const doCancelSim = async (e) => {
    e.preventDefault();
    const ok = await s.run(() => supabase.rpc('cancel_race_sim', { p_sim: cancel.id, p_reason: cancel.reason }), 'Simulación anulada. Queda en el registro con el motivo y su semilla.');
    if (ok) { setCancel(null); reload(); }
  };

  return (
    <div className="grid side">
      <div className="grid">
        <div className="btn-row" style={{ alignItems: 'center' }}>
          <select className="inline" value={season} onChange={(e) => { setSid(Number(e.target.value)); setEdit(null); }} aria-label="Temporada">
            {b.seasons.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          <button className="btn" onClick={startNew}>Agregar test</button>
        </div>
        <p className="faint" style={{ margin: 0 }}>
          Un test es una sesión de práctica en vivo con los pilotos que elijas y la duración que quieras. Podés cargar varios, en distintos circuitos.
          La cuenta regresiva de la página apunta al test cuando está más cerca que la próxima sesión. No suma puntos ni plata.
          Con "Sola" el servidor lo sella solo unos minutos antes; con "Empezar ahora" arranca en 2 minutos.
        </p>
        {s.msg}
        {!q.data.tests.length ? <p className="muted">Todavía no hay tests cargados en esta temporada.</p> : (
          <div className="list-admin">
            {q.data.tests.map((t) => {
              const sess = sessOf(t);
              const sim = testSim(t);
              const st = testStatus(t);
              const c = b.circuit[t.circuit_id];
              return (
                <div key={t.id}>
                  <span>
                    <strong>{t.name}</strong> <span className="tag">Test</span> <span className={'status ' + st}>{testStatusLabel[st]}</span>
                    <span className="faint" style={{ display: 'block', fontSize: '0.85rem' }}>
                      {c?.name ?? 'Sin circuito'} · {fmtDateTime(t.starts_at)} · {t.duration_min} min · {t.pretest_drivers.length} pilotos
                      {sess ? ` · ${sess.mode === 'instantanea' ? 'de una' : 'en vivo'}${sess.auto ? ' · sola' : ''}` : ''}
                      {sim ? ` · ${SIM_STATUS[sim.status] ?? sim.status}` : ''}
                    </span>
                    {sess?.last_auto_error && !sim && <span className="msg err" style={{ display: 'block', fontSize: '0.8rem', padding: '4px 6px' }}>{sess.last_auto_error}</span>}
                  </span>
                  <span className="btn-row">
                    <Link className="btn small ghost" to={`/tests/${t.id}`}>Ver</Link>
                    {sim && <Link className="btn small ghost" to={`/vivo?sim=${sim.id}`}>Transmisión</Link>}
                    {!sim && !t.cancelled && <button className="btn small dark" disabled={s.busy} onClick={() => startEdit(t)}>Editar</button>}
                    {!sim && !t.cancelled && <button className="btn small" disabled={s.busy} onClick={() => startNow(t)}>Empezar ahora</button>}
                    {!sim && !t.cancelled && <button className="btn small ghost" disabled={s.busy} onClick={() => seal(t)}>{sess?.mode === 'instantanea' ? 'Simular' : 'Simular y sellar'}</button>}
                    {sim?.status === 'programada' && <button className="btn small ghost" disabled={s.busy} onClick={() => setCancel({ id: sim.id, name: t.name, reason: '' })}>Anular simulación</button>}
                    {!sim && <button className="btn small ghost" disabled={s.busy} onClick={() => toggleCancelled(t)}>{t.cancelled ? 'Reactivar' : 'Cancelar'}</button>}
                    {!sim && <button className="btn small ghost" disabled={s.busy} onClick={() => del(t)}>Borrar</button>}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {cancel && (
        <form className="panel pad form" onSubmit={doCancelSim}>
          <h2 className="h3">Anular la simulación de {cancel.name}</h2>
          <Field id="tcr" label="Motivo (público)" hint="Se publica junto con la semilla. Después podés editar el test y volver a sellarlo."><input id="tcr" required minLength={5} value={cancel.reason} onChange={(e) => setCancel({ ...cancel, reason: e.target.value })} /></Field>
          <div className="btn-row"><button className="btn" disabled={s.busy}>Anular</button><button type="button" className="btn ghost" onClick={() => setCancel(null)}>Volver</button></div>
        </form>
      )}

      {edit && (
        <form className="panel pad form" onSubmit={save}>
          <h2 className="h3">{edit.id ? `Editar ${edit.name}` : 'Nuevo test de pretemporada'}</h2>
          <Field id="tcirc" label="Circuito">
            <select id="tcirc" required value={edit.circuit_id} onChange={pickCircuit}>
              <option value="">Elegí…</option>
              {b.circuits.map((c) => <option key={c.id} value={c.id}>{c.name}{c.country ? ` (${c.country})` : ''}</option>)}
            </select>
          </Field>
          <Field id="tname" label="Nombre"><input id="tname" required value={edit.name} onChange={set('name')} /></Field>
          <div className="form-row">
            <Field id="tstart" label="Empieza (hora Argentina)"><input id="tstart" type="datetime-local" required value={edit.starts_at} onChange={set('starts_at')} /></Field>
            <Field id="tdur" label="Duración (min)" hint="De 5 a 120."><input id="tdur" type="number" min="5" max="120" required value={edit.duration_min} onChange={set('duration_min')} /></Field>
          </div>
          <div className="form-row">
            <Field id="tmode" label="Modo">
              <select id="tmode" value={edit.mode} onChange={set('mode')}>
                <option value="progresiva">En vivo (progresiva)</option>
                <option value="instantanea">De una (instantánea)</option>
              </select>
            </Field>
            <Field id="tauto" label="Simulación automática">
              <label className="check"><input id="tauto" type="checkbox" checked={!!edit.auto} onChange={set('auto')} /> Sola</label>
              {edit.auto && edit.mode === 'progresiva' && (
                <span className="faint" style={{ fontSize: '0.85rem' }}>
                  <input type="number" min="2" max="1440" value={edit.lead_minutes} onChange={set('lead_minutes')} style={{ width: 70 }} aria-label="Minutos antes" /> min antes
                </span>
              )}
            </Field>
          </div>
          <Field id="tnotes" label="Notas (opcional)"><input id="tnotes" value={edit.notes} onChange={set('notes')} /></Field>

          <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend style={{ fontWeight: 700 }}>Pilotos que participan ({nSel} de {cand.length})</legend>
            <div className="btn-row" style={{ margin: '6px 0' }}>
              <button type="button" className="btn small ghost" onClick={() => setAll(true)}>Todos</button>
              <button type="button" className="btn small ghost" onClick={() => setAll(false)}>Ninguno</button>
            </div>
            {groups.map((g) => (
              <div key={g.team_id} style={{ margin: '8px 0' }}>
                <label className="check"><input type="checkbox" checked={g.rows.every((c) => edit.sel[c.driver_id])} onChange={() => toggleTeam(g)} /> <strong>{g.team?.name ?? 'Sin equipo'}</strong></label>
                <div style={{ paddingLeft: 24, display: 'grid', gap: 2 }}>
                  {g.rows.map((c) => (
                    <label key={c.driver_id} className="check"><input type="checkbox" checked={!!edit.sel[c.driver_id]} onChange={() => togglePilot(c)} /> {b.driver[c.driver_id]?.name}</label>
                  ))}
                </div>
              </div>
            ))}
            {!cand.length && <p className="muted">No hay pilotos con equipo para elegir. Cargalos en Panel → Pilotos.</p>}
          </fieldset>

          <div className="btn-row"><button className="btn" disabled={s.busy}>Guardar</button><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Cancelar</button></div>
        </form>
      )}
    </div>
  );
}
