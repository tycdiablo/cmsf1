import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { fmtDateTime } from '../../lib/format';
import { Loading } from '../../components/ui';
import { useSaver, Field } from './shared';

const STATUS = { programada: 'Sellada, por largar', en_vivo: 'En vivo', terminada: 'Terminada', anulada: 'Anulada' };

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

export default function SimAdmin() {
  const base = useBase();
  const s = useSaver();
  const [test, setTest] = useState({ circuit_id: '', minutes: 3, laps: 7, show_live: true });
  const [cancel, setCancel] = useState(null);
  const q = useQuery('admin:sims', async () => {
    const [races, sims] = await Promise.all([
      supabase.from('races').select('*').eq('season_id', base.data.current.id).order('round').then(must),
      supabase.from('race_sims').select('id, race_id, session, status, starts_at, ends_at, input_hash, created_by_name, cancel_reason, races!inner(name, season_id, seasons!inner(hidden))')
        .order('created_at', { ascending: false }).limit(30).then(must),
    ]);
    return { races, sims };
  }, [base.data?.current?.id]);
  if (!base.data || !q.data) return <Loading />;
  const b = base.data;
  const active = (raceId, session) => q.data.sims.find((x) => x.race_id === raceId && x.session === session && x.status !== 'anulada');

  const seal = async (race, session) => {
    const r = await s.run(() => invoke({ race_id: race.id, session }), 'Carrera simulada y sellada. El hash ya es público.');
    if (r) q.reload();
  };
  const runTest = async (e) => {
    e.preventDefault();
    const r = await s.run(() => invoke({ action: 'test', circuit_id: Number(test.circuit_id), minutes: Number(test.minutes), laps: Number(test.laps), show_live: test.show_live }), 'Carrera de prueba lista.');
    if (r) { q.reload(); window.open(`/vivo?sim=${r.sim_id}`, '_blank', 'noopener'); }
  };
  const doCancel = async (e) => {
    e.preventDefault();
    const ok = await s.run(() => supabase.rpc('cancel_race_sim', { p_sim: cancel.id, p_reason: cancel.reason }), 'Simulación anulada. Queda en el registro con el motivo y su semilla.');
    if (ok) { setCancel(null); q.reload(); }
  };

  const sessions = (r) => (r.sprint ? ['sprint', 'carrera'] : ['carrera']);

  return (
    <div className="grid">
      {s.msg}
      <section className="panel pad">
        <h2 className="h3">Carreras de la {b.current.name}</h2>
        <p className="faint" style={{ margin: '4px 0 12px' }}>
          "Simular y sellar" congela pilotos, valoraciones, autos y clima, simula la carrera completa y publica el hash. Nadie (tampoco vos) puede ver el resultado antes de la transmisión.
          Conviene hacerlo después del parc fermé. Se puede anular hasta 5 minutos antes de largar, con motivo, y queda registrado.
        </p>
        {!q.data.races.length ? <p className="muted">No hay carreras cargadas en el calendario.</p> : (
          <div className="list-admin">
            {q.data.races.map((r) => sessions(r).map((session) => {
              const sim = active(r.id, session);
              const when = session === 'sprint' ? r.sprint_at : r.starts_at;
              const ready = r.circuit_id && when && new Date(when) > Date.now() + 60000 && r.status === 'programada';
              return (
                <div key={r.id + session}>
                  <span>
                    <strong>{r.round}. {r.name}{session === 'sprint' ? ' · Sprint' : ''}</strong>
                    <span className="faint" style={{ display: 'block', fontSize: '0.85rem' }}>
                      {when ? fmtDateTime(when) : 'Sin horario'} · {b.circuit[r.circuit_id]?.name ?? 'sin circuito'}
                      {sim ? ` · ${STATUS[sim.status]}` : ''}
                    </span>
                  </span>
                  <span className="btn-row">
                    {sim ? (
                      <>
                        <Link className="btn small ghost" to={`/vivo?sim=${sim.id}`}>{sim.status === 'terminada' ? 'Minuto a minuto' : 'Transmisión'}</Link>
                        <Link className="btn small ghost" to={`/verificar?sim=${sim.id}`}>Hash</Link>
                        {sim.status === 'programada' && <button className="btn small ghost" onClick={() => setCancel({ id: sim.id, name: r.name, reason: '' })}>Anular</button>}
                      </>
                    ) : (
                      <button className="btn small" disabled={!ready || s.busy} onClick={() => seal(r, session)} title={ready ? '' : 'Necesita circuito y horario futuro'}>Simular y sellar</button>
                    )}
                  </span>
                </div>
              );
            }))}
          </div>
        )}
      </section>

      {cancel && (
        <form className="panel pad form" onSubmit={doCancel}>
          <h2 className="h3">Anular la simulación de {cancel.name}</h2>
          <Field id="cr" label="Motivo (público)" hint="Se publica junto con la semilla de la carrera anulada."><input id="cr" required minLength={5} value={cancel.reason} onChange={(e) => setCancel({ ...cancel, reason: e.target.value })} /></Field>
          <div className="btn-row"><button className="btn" disabled={s.busy}>Anular</button><button type="button" className="btn ghost" onClick={() => setCancel(null)}>Volver</button></div>
        </form>
      )}

      <form className="panel pad form" onSubmit={runTest}>
        <h2 className="h3">Carrera de prueba</h2>
        <p className="faint" style={{ margin: 0 }}>Se corre en la temporada oculta "Pruebas" con la parrilla de la Temporada 3. No suma puntos ni aparece en tablas ni calendario. Sirve para ver cómo se ve una transmisión.</p>
        <div className="form-row">
          <Field id="tc" label="Circuito">
            <select id="tc" required value={test.circuit_id} onChange={(e) => setTest({ ...test, circuit_id: e.target.value })}>
              <option value="">Elegí…</option>
              {b.circuits.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field id="tm" label="Larga en (minutos)"><input id="tm" type="number" min="2" max="120" value={test.minutes} onChange={(e) => setTest({ ...test, minutes: e.target.value })} /></Field>
          <Field id="tl" label="Vueltas" hint={`Unos ${Math.round(test.laps * 1.6)} minutos: cada vuelta dura lo mismo que en la realidad.`}><input id="tl" type="number" min="3" max="30" value={test.laps} onChange={(e) => setTest({ ...test, laps: e.target.value })} /></Field>
        </div>
        <label className="check"><input type="checkbox" checked={test.show_live} onChange={(e) => setTest({ ...test, show_live: e.target.checked })} /> Mostrarla en la página (inicio y En vivo) mientras se corre</label>
        <div><button className="btn" disabled={s.busy}>{s.busy ? 'Simulando…' : 'Simular carrera de prueba'}</button></div>
      </form>

      <section>
        <h2 className="h3" style={{ marginBottom: 8 }}>Últimas simulaciones</h2>
        <div className="list-admin">
          {q.data.sims.map((x) => (
            <div key={x.id}>
              <span><strong>{x.races.name}</strong>{x.races.seasons.hidden && <span className="tag" style={{ marginLeft: 6 }}>prueba</span>}
                <span className="faint" style={{ display: 'block', fontSize: '0.85rem' }}>{STATUS[x.status]} · {fmtDateTime(x.starts_at)} · por {x.created_by_name ?? '—'}{x.cancel_reason ? ` · ${x.cancel_reason}` : ''}</span>
              </span>
              <span className="btn-row">
                <Link className="btn small ghost" to={`/vivo?sim=${x.id}`}>Ver</Link>
                <Link className="btn small ghost" to={`/verificar?sim=${x.id}`}>Verificar</Link>
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
