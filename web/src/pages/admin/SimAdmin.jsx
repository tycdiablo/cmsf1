import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { fmtDateTime } from '../../lib/format';
import { ErrorBox, Loading } from '../../components/ui';
import { useSaver, Field } from './shared';

const STATUS = { programada: 'Lista, por empezar', en_vivo: 'En vivo', terminada: 'Terminada', anulada: 'Anulada' };
const LABEL = { practica1: 'Práctica 1', practica2: 'Práctica 2', practica3: 'Práctica 3', practica4: 'Práctica 4', practica5: 'Práctica 5', clasificacion_sprint: 'Clasificación sprint', sprint: 'Sprint', clasificacion: 'Clasificación', carrera: 'Carrera' };
const ALL = ['practica1', 'practica2', 'practica3', 'practica4', 'practica5', 'clasificacion_sprint', 'sprint', 'clasificacion', 'carrera'];
const baseSessions = (r) => (r.sprint ? ['practica1', 'clasificacion_sprint', 'sprint', 'clasificacion', 'carrera'] : ['practica1', 'practica2', 'practica3', 'clasificacion', 'carrera']);
/** Las sesiones del fin de semana: las de siempre + las que los admins agregaron (por ejemplo una Práctica 4) */
const sessionsOf = (r, rows, extra = []) => {
  const have = new Set([...baseSessions(r), ...rows.filter((x) => x.race_id === r.id).map((x) => x.session), ...extra]);
  return ALL.filter((k) => have.has(k));
};
const isRace = (x) => x === 'carrera' || x === 'sprint';
// Los inputs datetime-local se interpretan siempre en hora argentina (UTC-3).
const toArg = (iso) => (iso ? new Date(new Date(iso).getTime() - 3 * 3600000).toISOString().slice(0, 16) : '');
const fromArg = (v) => (v ? new Date(`${v}:00-03:00`).toISOString() : null);

/** Fila editable de una sesión: horario, modo, duración y si se simula sola. */
function SessionRow({ race, session, row, sim, onSaved, onSeal, onCancel, busy, saver }) {
  const raceStart = session === 'carrera' ? race.starts_at : session === 'sprint' ? race.sprint_at : null;
  const [f, setF] = useState({
    starts_at: toArg(row?.starts_at ?? raceStart), mode: row?.mode ?? 'progresiva', auto: row?.auto ?? false,
    lead_minutes: row?.lead_minutes ?? 15, duration_min: row?.duration_min ?? (session.startsWith('practica') ? 20 : session.startsWith('clasificacion') ? 18 : ''),
    q1_min: row?.q1_min ?? '', q2_min: row?.q2_min ?? '', q3_min: row?.q3_min ?? '',
  });
  const isQuali = session.startsWith('clasificacion');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const save = async () => {
    const starts = fromArg(f.starts_at);
    if (!starts) { saver.setMsg({ err: true, t: 'Poné fecha y hora.' }); return; }
    const ok = await saver.run(async () => {
      const r = await supabase.from('race_sessions').upsert({
        race_id: race.id, session, starts_at: starts, mode: isRace(session) ? 'progresiva' : f.mode, auto: f.auto,
        lead_minutes: Number(f.lead_minutes) || 15, duration_min: isRace(session) ? null : Number(f.duration_min) || null,
        ...(isQuali ? { q1_min: Number(f.q1_min) || null, q2_min: Number(f.q2_min) || null, q3_min: Number(f.q3_min) || null } : {}),
      });
      if (r.error) throw r.error;
      if (isRace(session)) {
        const u = await supabase.from('races').update(session === 'carrera' ? { starts_at: starts } : { sprint_at: starts }).eq('id', race.id);
        if (u.error) throw new Error(`El horario de la sesión se guardó, pero el del calendario no (${u.error.message}). Volvé a guardar.`);
      }
    }, `${LABEL[session]} guardada.`);
    if (ok) onSaved();
  };
  const sealed = !!sim;
  const makeNews = async () => {
    let serverData = null;
    const ok = await saver.run(async () => {
      const { data, error } = await supabase.functions.invoke('generate-news', { body: { sim_id: sim.id, kind: 'sesion' } });
      if (error) {
        let detail = error.message;
        try { detail = (await error.context?.json())?.error ?? detail; } catch { /* sin detalle */ }
        throw new Error(detail);
      }
      if (data?.error) throw new Error(data.error);
      serverData = data;
      if (data?.skipped && !data?.image_url) throw new Error(data?.image_error ? `Ya existe la noticia; la foto falló: ${data.image_error}` : 'Ya existe la noticia de esta sesión (queda pendiente en Noticias).');
      return data;
    }, 'Noticia de la sesión creada: queda pendiente de aprobación en Noticias.');
    if (serverData?.image_error) saver.setMsg({ err: true, t: `Noticia creada, pero sin foto: ${serverData.image_error}` });
    else if (ok && serverData?.skipped) saver.setMsg({ t: 'La noticia ya existía: se le agregó la foto.' });
    if (ok) onSaved();
  };
  return (
    <tr>
      <th scope="row">{LABEL[session]}</th>
      <td><input type="datetime-local" value={f.starts_at} onChange={set('starts_at')} disabled={sealed} aria-label={`Horario de ${LABEL[session]}`} /></td>
      <td>{isRace(session) ? <span className="faint">En vivo</span> : (
        <select value={f.mode} onChange={set('mode')} disabled={sealed} aria-label="Modo">
          <option value="progresiva">En vivo (progresiva)</option><option value="instantanea">De una (instantánea)</option>
        </select>)}</td>
      <td>{!isRace(session) && <input type="number" min="5" max="120" value={f.duration_min} onChange={set('duration_min')} disabled={sealed} style={{ width: 70 }} aria-label="Duración en minutos" />}
        {isQuali && (
          <div style={{ display: 'flex', gap: 4, marginTop: 4, flexWrap: 'wrap' }} title="Minutos de cada tanda. Vacío: se reparte la duración de la sesión.">
            {['q1_min', 'q2_min', 'q3_min'].map((k, i) => (
              <label key={k} className="faint" style={{ fontSize: '0.75rem' }}>Q{i + 1} <input type="number" min="1" max="60" step="0.5" value={f[k]} onChange={set(k)} disabled={sealed} style={{ width: 52 }} aria-label={`Minutos de la Q${i + 1}`} /></label>
            ))}
          </div>
        )}</td>
      <td>
        <label className="check"><input type="checkbox" checked={f.auto} onChange={set('auto')} disabled={sealed} /> Sola</label>
        {f.auto && f.mode === 'progresiva' && <span className="faint" style={{ fontSize: '0.8rem' }}><input type="number" min="2" max="1440" value={f.lead_minutes} onChange={set('lead_minutes')} disabled={sealed} style={{ width: 60 }} aria-label="Minutos antes" /> min antes</span>}
        {row?.last_auto_error && !sim && <div className="msg err" style={{ fontSize: '0.8rem', padding: '4px 6px' }}>{row.last_auto_error}</div>}
      </td>
      <td className="btn-row" style={{ flexWrap: 'nowrap' }}>
        {sim ? (
          <>
            <span className="tag">{STATUS[sim.status]}</span>
            <Link className="btn small ghost" to={`/vivo?sim=${sim.id}`}>Ver</Link>
            {sim.status === 'terminada' && session !== 'carrera' && <button type="button" className="btn small ghost" onClick={makeNews}>Noticia</button>}
            {sim.status === 'programada' && <button className="btn small ghost" onClick={() => onCancel(sim, `${race.name} · ${LABEL[session]}`)}>Anular</button>}
            {!(isRace(session) && sim.status === 'terminada') && <RepeatSession race={race} session={session} saver={saver} onSaved={onSaved} />}
          </>
        ) : (
          <>
            <button className="btn small ghost" disabled={busy} onClick={save}>Guardar</button>
            <button className="btn small" disabled={busy || !row} title={row ? '' : 'Guardá el horario primero'} onClick={() => onSeal(race, session)}>{f.mode === 'instantanea' && !isRace(session) ? 'Simular' : 'Simular y sellar'}</button>
          </>
        )}
      </td>
    </tr>
  );
}

/**
 * Repetir una sesión que salió mal: la actual queda anulada (motivo público) y se vuelve a programar para el
 * horario elegido; se arma sola. Una carrera o sprint ya terminada no se puede repetir (ya repartió puntos y premios).
 */
function RepeatSession({ race, session, saver, onSaved }) {
  const [open, setOpen] = useState(false);
  const [when, setWhen] = useState('');
  const [reason, setReason] = useState('');
  if (!open) return <button type="button" className="btn small ghost" onClick={() => setOpen(true)}>Repetir</button>;
  const go = async () => {
    const at = fromArg(when);
    if (!at) { saver.setMsg({ err: true, t: 'Elegí fecha y hora (hora argentina).' }); return; }
    const ok = await saver.run(async () => {
      const { error } = await supabase.rpc('admin_repeat_session', { p_race: race.id, p_session: session, p_starts_at: at, p_reason: reason });
      if (error) throw error;
    }, `${LABEL[session]} reprogramada: se arma sola para el nuevo horario.`);
    if (ok) { setOpen(false); onSaved(); }
  };
  return (
    <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
      <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} aria-label="Nuevo horario (hora argentina)" />
      <input placeholder="Motivo (público)" value={reason} onChange={(e) => setReason(e.target.value)} minLength={5} style={{ width: 150 }} aria-label="Motivo" />
      <button type="button" className="btn small" disabled={saver.busy} onClick={go}>Repetir sesión</button>
      <button type="button" className="btn small ghost" onClick={() => setOpen(false)}>Cancelar</button>
    </span>
  );
}

async function invoke(body) {
  const { data, error } = await supabase.functions.invoke('simulate-race', { body });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error ?? msg; } catch { /* */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

const SIM_COLS = 'id, race_id, session, status, starts_at, ends_at, input_hash, created_by_name, cancel_reason, races!inner(name, season_id, seasons!inner(hidden))';

export default function SimAdmin() {
  const base = useBase();
  const s = useSaver();
  const [test, setTest] = useState({ circuit_id: '', minutes: 3, laps: 7, show_live: true, session: 'carrera', mode: 'progresiva', duration_min: 10, max_drivers: '' });
  const [cancel, setCancel] = useState(null);
  const [extra, setExtra] = useState({}); // sesiones agregadas (todavía sin guardar) por carrera
  const q = useQuery(base.data ? `admin:sims:${base.data.current.id}` : null, async () => {
    const [races, sessions, sims] = await Promise.all([
      supabase.from('races').select('*').eq('season_id', base.data.current.id).order('round').then(must),
      supabase.from('race_sessions').select('*').then(must),
      supabase.from('race_sims').select(SIM_COLS).order('created_at', { ascending: false }).limit(30).then(must),
    ]);
    // Las de la temporada en juego van todas: con el tope de 30, una sesión ya armada podía quedar afuera y figurar como «sin armar»
    const ids = races.filter((r) => r.status !== 'terminada').map((r) => r.id);
    const mine = ids.length ? await supabase.from('race_sims').select(SIM_COLS).in('race_id', ids).neq('status', 'anulada').then(must) : [];
    return { races, sims, sessions, all: [...sims, ...mine.filter((x) => !sims.some((y) => y.id === x.id))] };
  }, [base.data?.current?.id]);
  if (!base.data || !q.data) return (base.error || q.error) ? <ErrorBox error={base.error || q.error} /> : <Loading />;
  const b = base.data;
  const active = (raceId, session) => q.data.all.find((x) => x.race_id === raceId && x.session === session && x.status !== 'anulada');

  const seal = async (race, session) => {
    const r = await s.run(() => invoke({ race_id: race.id, session }), `${LABEL[session]} armada.`);
    if (r) q.reload();
  };
  const runTest = async (e) => {
    e.preventDefault();
    let res = null;
    const r = await s.run(async () => { res = await invoke({ action: 'test', circuit_id: Number(test.circuit_id), minutes: Number(test.minutes), laps: Number(test.laps), show_live: test.show_live, session: test.session, mode: test.mode, duration_min: Number(test.duration_min), max_drivers: Number(test.max_drivers) || undefined }); }, 'Sesión de prueba lista.');
    if (r && res?.sim_id) { q.reload(); window.open(`/vivo?sim=${res.sim_id}`, '_blank', 'noopener'); }
  };
  const doCancel = async (e) => {
    e.preventDefault();
    const ok = await s.run(() => supabase.rpc('cancel_race_sim', { p_sim: cancel.id, p_reason: cancel.reason }), 'Simulación anulada. Queda en el registro con el motivo.');
    if (ok) { setCancel(null); q.reload(); }
  };

  
  return (
    <div className="grid">
      {s.msg}
      <section className="panel pad">
        <h2 className="h3">Carreras de la {b.current.name}</h2>
        <p className="faint" style={{ margin: '4px 0 12px' }}>
          Cada sesión tiene horario y modo. <b>En vivo</b>: se sella antes y se transmite a ritmo real. <b>De una</b>: a la hora indicada se simula y el resultado sale al instante.
          Con "Sola" el servidor la simula automáticamente (las en vivo, los minutos antes que digas; las de una, a la hora). La carrera larga con la grilla de la clasificación, así que se sella después de que termina la qualy.
          Nadie, tampoco los admins, ve el resultado antes de tiempo. Se puede anular hasta 5 minutos antes, con motivo público.
        </p>
        {!q.data.races.length ? <p className="muted">No hay carreras cargadas en el calendario.</p> : q.data.races.map((r) => (
          <details key={r.id} className="race-sessions" open={r.status !== 'terminada' && r === q.data.races.find((x) => x.status !== 'terminada')}>
            <summary><strong>{r.round}. {r.name}</strong> <span className="faint">{b.circuit[r.circuit_id]?.name ?? 'sin circuito'} · {r.starts_at ? fmtDateTime(r.starts_at) : 'sin horario'}</span></summary>
            <div className="table-scroll">
              <table className="sessions-table">
                <thead><tr><th>Sesión</th><th>Horario (ARG)</th><th>Modo</th><th>Min.</th><th>Simulación automática</th><th /></tr></thead>
                <tbody>
                  {sessionsOf(r, q.data.sessions, extra[r.id]).map((session) => (
                    <SessionRow key={session} race={r} session={session} saver={s} busy={s.busy}
                      row={q.data.sessions.find((x) => x.race_id === r.id && x.session === session)}
                      sim={active(r.id, session)} onSaved={q.reload} onSeal={seal}
                      onCancel={(sim, name) => setCancel({ id: sim.id, name, reason: '' })} />
                  ))}
                </tbody>
              </table>
            </div>
            {(() => {
              const missing = ALL.filter((k) => !sessionsOf(r, q.data.sessions, extra[r.id]).includes(k) && !isRace(k));
              if (!missing.length) return null;
              return (
                <p className="btn-row" style={{ marginTop: 8 }}>
                  <label className="faint" htmlFor={`add-${r.id}`} style={{ fontSize: '0.85rem' }}>Agregar sesión:</label>
                  <select id={`add-${r.id}`} defaultValue="" onChange={(e) => { const v = e.target.value; if (v) setExtra({ ...extra, [r.id]: [...(extra[r.id] ?? []), v] }); e.target.value = ''; }}>
                    <option value="">Elegí…</option>
                    {missing.map((k) => <option key={k} value={k}>{LABEL[k]}</option>)}
                  </select>
                  <span className="faint" style={{ fontSize: '0.8rem' }}>Aparece como fila nueva: poné horario, duración y "Guardar".</span>
                </p>
              );
            })()}
          </details>
        ))}
      </section>

      {cancel && (
        <form className="panel pad form" onSubmit={doCancel}>
          <h2 className="h3">Anular la simulación de {cancel.name}</h2>
          <Field id="cr" label="Motivo (público)" hint="Lo ve todo el mundo."><input id="cr" required minLength={5} value={cancel.reason} onChange={(e) => setCancel({ ...cancel, reason: e.target.value })} /></Field>
          <div className="btn-row"><button className="btn" disabled={s.busy}>Anular</button><button type="button" className="btn ghost" onClick={() => setCancel(null)}>Volver</button></div>
        </form>
      )}

      <form className="panel pad form" onSubmit={runTest}>
        <h2 className="h3">Sesión de prueba</h2>
        <p className="faint" style={{ margin: 0 }}>Se corre en la temporada oculta "Pruebas" con la parrilla de la Temporada 3. No suma puntos ni aparece en tablas ni calendario. Sirve para ver cómo se ve una transmisión.</p>
        <div className="form-row">
          <Field id="tc" label="Circuito">
            <select id="tc" required value={test.circuit_id} onChange={(e) => setTest({ ...test, circuit_id: e.target.value })}>
              <option value="">Elegí…</option>
              {b.circuits.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field id="ts" label="Sesión">
            <select id="ts" value={test.session} onChange={(e) => setTest({ ...test, session: e.target.value })}>
              {['carrera', 'clasificacion', 'practica1'].map((x) => <option key={x} value={x}>{LABEL[x]}</option>)}
            </select>
          </Field>
          {test.session !== 'carrera' && (
            <Field id="tmo" label="Modo"><select id="tmo" value={test.mode} onChange={(e) => setTest({ ...test, mode: e.target.value })}><option value="progresiva">En vivo</option><option value="instantanea">De una</option></select></Field>
          )}
          <Field id="tm" label="Empieza en (minutos)"><input id="tm" type="number" min="2" max="120" value={test.minutes} onChange={(e) => setTest({ ...test, minutes: e.target.value })} /></Field>
          {test.session !== 'carrera' ? (
            <Field id="td" label="Duración (min)"><input id="td" type="number" min="5" max="60" value={test.duration_min} onChange={(e) => setTest({ ...test, duration_min: e.target.value })} /></Field>
          ) : <Field id="tl" label="Vueltas" hint={`Unos ${Math.round(test.laps * 1.6)} minutos: cada vuelta dura lo mismo que en la realidad.`}><input id="tl" type="number" min="3" max="30" value={test.laps} onChange={(e) => setTest({ ...test, laps: e.target.value })} /></Field>}
          <Field id="tpd" label="Pilotos" hint="Vacío: todos. Ej. 3 para una prueba corta."><input id="tpd" type="number" min="1" max="30" value={test.max_drivers} onChange={(e) => setTest({ ...test, max_drivers: e.target.value })} /></Field>
        </div>
        <label className="check"><input type="checkbox" checked={test.show_live} onChange={(e) => setTest({ ...test, show_live: e.target.checked })} /> Mostrarla en la página (inicio y En vivo) mientras se corre</label>
        <div><button className="btn" disabled={s.busy}>{s.busy ? 'Simulando…' : 'Simular sesión de prueba'}</button></div>
      </form>

      <section>
        <h2 className="h3" style={{ marginBottom: 8 }}>Últimas simulaciones</h2>
        <div className="list-admin">
          {q.data.sims.map((x) => (
            <div key={x.id}>
              <span><strong>{x.races.name} · {LABEL[x.session] ?? x.session}</strong>{x.races.seasons.hidden && <span className="tag" style={{ marginLeft: 6 }}>prueba</span>}
                <span className="faint" style={{ display: 'block', fontSize: '0.85rem' }}>{STATUS[x.status]} · {fmtDateTime(x.starts_at)} · por {x.created_by_name ?? '—'}{x.cancel_reason ? ` · ${x.cancel_reason}` : ''}</span>
              </span>
              <span className="btn-row">
                <Link className="btn small ghost" to={`/vivo?sim=${x.id}`}>Ver</Link>
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
