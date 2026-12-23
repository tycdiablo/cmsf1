import { RedeemDelegation } from '../components/Delegation';
import { useEffect, useMemo, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useBase } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtDateTime, teamVars } from '../lib/format';
import { TYRE } from '../lib/sim';
import { SESSION_LABEL, SUGGESTION_STATUS, TYRE_LABEL, suggestionLines } from '../lib/suggestions';
import { Empty, ErrorBox, Loading, LogoPlate } from '../components/ui';

const DRY = ['S', 'M', 'H'];
const STATUS_CLASS = { aprobada: 'ok', rechazada: 'red', retirada: '', pendiente: '' };

function SuggestionEditor({ race, sessions, entries, drivers, suggestions, settings, circuit, onSaved }) {
  const future = sessions.filter((s) => SESSION_LABEL[s.session] && ['practica1', 'practica2', 'practica3', 'practica4', 'practica5', 'clasificacion', 'clasificacion_sprint'].includes(s.session) && new Date(s.starts_at) > Date.now());
  const strategySessions = ['carrera', ...(sessions.some((s) => s.session === 'sprint') ? ['sprint'] : [])];
  const [kind, setKind] = useState('plan');
  const [session, setSession] = useState(future[0]?.session ?? 'carrera');
  const [mode, setMode] = useState('auto');
  const [runs, setRuns] = useState([]);
  const [towFor, setTowFor] = useState('');
  const [towSeg, setTowSeg] = useState(3);
  const [start, setStart] = useState('M');
  const [startSet, setStartSet] = useState('new');
  const [stops, setStops] = useState([{ pct: 0.48, tyre: 'H', set: 'new' }]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const current = suggestions.find((s) => s.race_id === race.id && s.status === 'pendiente' && s.kind === kind && s.session === session);
  const meDriver = drivers.find((d) => d.id === entries.find((e) => e.mine)?.driver_id);
  const mates = drivers.filter((d) => d.id !== meDriver?.id);
  const quali = session.startsWith('clasificacion');

  useEffect(() => {
    const p = current?.payload ?? {};
    setNote(current?.note ?? '');
    if (kind === 'plan') {
      setMode(p.mode ?? 'auto');
      setRuns(p.runs ?? []);
      setTowFor(p.tow_for ?? '');
      setTowSeg(p.tow_seg ?? 3);
    } else {
      setMode(p.mode ?? 'custom');
      setStart(p.start ?? 'M');
      setStartSet(p.start_set ?? 'new');
      setStops(p.stops?.length ? p.stops.map((x) => ({ ...x, set: x.set ?? 'new' })) : [{ pct: 0.48, tyre: 'H', set: 'new' }]);
    }
  }, [kind, session, current?.id, current?.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps

  const chooseKind = (next) => {
    setKind(next);
    setMsg(null);
    setSession(next === 'plan' ? (future[0]?.session ?? '') : strategySessions[0]);
  };
  const updateRun = (i, key, value) => setRuns(runs.map((r, j) => (j === i ? { ...r, [key]: value } : r)));
  const updateStop = (i, key, value) => setStops(stops.map((s, j) => (j === i ? { ...s, [key]: value } : s)));
  const total = race.laps ?? Math.max(5, Math.round(((circuit?.laps ?? 57) * Number(settings?.race_distance_pct ?? 100)) / 100));
  const lapOf = (pct) => Math.max(1, Math.round(total * pct));
  const ordered = stops.every((s, i) => s.pct > (i ? stops[i - 1].pct + 0.05 : 0.05) && s.pct <= 0.92);
  const stints = useMemo(() => {
    if (kind !== 'estrategia' || mode !== 'custom') return [];
    let tyre = start, previous = 0;
    const out = [];
    for (const stop of stops) {
      out.push([tyre, previous + 1, lapOf(stop.pct)]);
      tyre = stop.tyre;
      previous = lapOf(stop.pct);
    }
    out.push([tyre, previous + 1, total]);
    return out;
  }, [kind, mode, start, stops, total]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (e) => {
    e.preventDefault();
    if (!session) return;
    setBusy(true); setMsg(null);
    const payload = kind === 'plan'
      ? { mode, runs: mode === 'manual' ? runs : [], tow_for: towFor ? Number(towFor) : null, tow_seg: Number(towSeg) }
      : { mode, start, start_set: startSet, stops: stops.map((s) => ({ pct: Number(s.pct), tyre: s.tyre, set: s.set ?? 'new' })) };
    const { error } = await supabase.rpc('suggest_to_boss', { p_race: race.id, p_session: session, p_kind: kind, p_payload: payload, p_note: note.trim() || null });
    setBusy(false);
    if (error) { setMsg({ err: true, t: error.message }); return; }
    setMsg({ t: current ? 'Actualizamos tu sugerencia pendiente.' : 'Sugerencia enviada. Tu jefe la va a ver en Mi equipo.' });
    onSaved();
  };

  return (
    <form className="panel pad form" aria-labelledby="suggest-h" onSubmit={submit}>
      <div>
        <h2 id="suggest-h" className="h2" style={{ marginTop: 0 }}>Proponerle un plan al jefe</h2>
        <p className="muted">Elegí qué te gustaría hacer. No cambia la simulación hasta que el jefe lo revise y lo apruebe.</p>
      </div>
      <div className="seg" role="tablist" aria-label="Tipo de sugerencia">
        <button type="button" role="tab" aria-selected={kind === 'plan'} className={kind === 'plan' ? 'on' : ''} onClick={() => chooseKind('plan')}>Prácticas y clasificación</button>
        <button type="button" role="tab" aria-selected={kind === 'estrategia'} className={kind === 'estrategia' ? 'on' : ''} onClick={() => chooseKind('estrategia')}>Estrategia de carrera</button>
      </div>
      <div className="field">
        <label htmlFor="ds-session">Sesión de {race.name}</label>
        <select id="ds-session" value={session} onChange={(e) => setSession(e.target.value)}>
          {kind === 'plan'
            ? future.map((s) => <option key={s.session} value={s.session}>{SESSION_LABEL[s.session]} · {fmtDateTime(s.starts_at)}</option>)
            : strategySessions.map((s) => <option key={s} value={s}>{SESSION_LABEL[s]}</option>)}
        </select>
        {kind === 'plan' && !future.length && <span className="hint">No quedan prácticas ni clasificaciones por empezar en este fin de semana.</span>}
      </div>

      {kind === 'plan' && session && (
        <>
          <div className="seg" role="group" aria-label="Quién propone las salidas">
            <button type="button" className={mode === 'auto' ? 'on' : ''} aria-pressed={mode === 'auto'} onClick={() => setMode('auto')}>Que decida la IA</button>
            <button type="button" className={mode === 'manual' ? 'on' : ''} aria-pressed={mode === 'manual'} onClick={() => { setMode('manual'); if (!runs.length) setRuns([{ seg: 1, at: 0.2, laps: 3, tyre: 'S' }]); }}>Quiero proponer mis salidas</button>
          </div>
          {mode === 'manual' && (
            <div className="grid">
              {runs.map((r, i) => (
                <div key={i} className="run-row">
                  <strong>Salida {i + 1}</strong>
                  {quali && <label>Tanda<select value={r.seg} onChange={(e) => updateRun(i, 'seg', Number(e.target.value))}>{[1, 2, 3].map((q) => <option key={q} value={q}>Q{q}</option>)}</select></label>}
                  <label>Salir a los {Math.round(r.at * 100)} %<input type="range" min="0" max="100" value={Math.round(r.at * 100)} onChange={(e) => updateRun(i, 'at', Number(e.target.value) / 100)} /></label>
                  {!quali && <label>Vueltas<input type="number" min="1" max="8" value={r.laps} onChange={(e) => updateRun(i, 'laps', Number(e.target.value))} /></label>}
                  <label>Neumático<select value={r.tyre} onChange={(e) => updateRun(i, 'tyre', e.target.value)}>{DRY.map((t) => <option key={t} value={t}>{TYRE[t].name}</option>)}</select></label>
                  <button type="button" className="btn small ghost" onClick={() => setRuns(runs.filter((_, j) => j !== i))}>Quitar</button>
                </div>
              ))}
              {runs.length < 6 && <div><button type="button" className="btn small dark" onClick={() => setRuns([...runs, { seg: 1, at: 0.5, laps: 3, tyre: 'M' }])}>Agregar otra salida</button></div>}
            </div>
          )}
          {quali && mates.length > 0 && (
            <div className="form-row">
              <div className="field"><label htmlFor="ds-tow">¿Le das rebufo a un compañero?</label><select id="ds-tow" value={towFor} onChange={(e) => setTowFor(e.target.value)}><option value="">No</option>{mates.map((d) => <option key={d.id} value={d.id}>Sí, a {d.name}</option>)}</select></div>
              {towFor && <div className="field"><label htmlFor="ds-towseg">En qué tanda</label><select id="ds-towseg" value={towSeg} onChange={(e) => setTowSeg(Number(e.target.value))}>{[1, 2, 3].map((q) => <option key={q} value={q}>Q{q}</option>)}</select></div>}
            </div>
          )}
        </>
      )}

      {kind === 'estrategia' && (
        <>
          <div className="seg" role="group" aria-label="Modo de estrategia">
            <button type="button" className={mode === 'auto' ? 'on' : ''} aria-pressed={mode === 'auto'} onClick={() => setMode('auto')}>Automática (IA)</button>
            <button type="button" className={mode === 'custom' ? 'on' : ''} aria-pressed={mode === 'custom'} onClick={() => setMode('custom')}>Proponer neumáticos y paradas</button>
          </div>
          {mode === 'custom' && (
            <div className="grid">
              <div className="strat-bar" role="img" aria-label={stints.map(([t, a, z]) => `${TYRE_LABEL[t]} vueltas ${a} a ${z}`).join(', ')}>
                {stints.map(([t, a, z], i) => <span key={i} style={{ flex: Math.max(1, z - a + 1), background: TYRE[t].color }}><b>{TYRE[t].short}</b><small>{Math.max(0, z - a + 1)}v</small></span>)}
              </div>
              <div className="strat-scale faint"><span>V1</span><span>V{Math.round(total / 2)}</span><span>V{total}</span></div>
              <div className="run-row"><strong>Largada</strong>
                <label>Neumático<select value={start} onChange={(e) => setStart(e.target.value)}>{DRY.map((t) => <option key={t} value={t}>{TYRE[t].name}</option>)}</select></label>
                <label>Juego<select value={startSet} onChange={(e) => setStartSet(e.target.value)}><option value="new">Nuevo</option><option value="used">Usado</option></select></label>
              </div>
              {stops.map((s, i) => (
                <div key={i} className="run-row"><strong>Parada {i + 1}</strong>
                  <label>En la vuelta <b>{lapOf(s.pct)}</b><input type="range" min="5" max="92" value={Math.round(s.pct * 100)} onChange={(e) => updateStop(i, 'pct', Number(e.target.value) / 100)} /></label>
                  <label>Pone<select value={s.tyre} onChange={(e) => updateStop(i, 'tyre', e.target.value)}>{DRY.map((t) => <option key={t} value={t}>{TYRE[t].name}</option>)}</select></label>
                  <label>Juego<select value={s.set ?? 'new'} onChange={(e) => updateStop(i, 'set', e.target.value)}><option value="new">Nuevo</option><option value="used">Usado</option></select></label>
                  <button type="button" className="btn small ghost" disabled={stops.length < 2} onClick={() => setStops(stops.filter((_, j) => j !== i))}>Quitar</button>
                </div>
              ))}
              {stops.length < 3 && <div><button type="button" className="btn small dark" onClick={() => setStops([...stops, { pct: Math.min(0.9, (stops[stops.length - 1]?.pct ?? 0.3) + 0.2), tyre: 'S', set: 'new' }])}>Agregar parada</button></div>}
              {!ordered && <p className="msg err" style={{ margin: 0 }}>Las paradas tienen que ir en orden y separadas al menos un 5 % de la carrera.</p>}
              {new Set(stints.map(([t]) => t)).size < 2 && <p className="faint" style={{ margin: 0 }}>Usás un solo compuesto en seco: si no llueve, el equipo puede agregar una parada para cumplir el reglamento.</p>}
            </div>
          )}
        </>
      )}

      <div className="field"><label htmlFor="ds-note">Por qué te gustaría este plan (opcional)</label><textarea id="ds-note" rows={3} maxLength={1500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej.: quiero probar tanda larga con medio porque me siento más cómodo con mucha carga." /></div>
      {current && <p className="msg ok" style={{ margin: 0 }}>Ya tenés una sugerencia pendiente para esta sesión. Si la enviás de nuevo, se actualiza.</p>}
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      <div><button className="btn" disabled={busy || !session || (kind === 'estrategia' && mode === 'custom' && !ordered)}>{busy ? 'Enviando…' : current ? 'Actualizar sugerencia' : 'Enviar sugerencia al jefe'}</button></div>
    </form>
  );
}

export default function DriverRoom() {
  const { session, me, loading } = useAuth();
  const base = useBase();
  const season = base.data?.current;
  const q = useQuery(me?.role === 'piloto' && me?.driver_id && season ? `driver-room:${me.driver_id}:${season.id}` : null, async () => {
    const [races, entries, suggestions, settings] = await Promise.all([
      supabase.from('races').select('id, name, round, starts_at, status, laps, circuit_id').eq('season_id', season.id).order('round').then(must),
      supabase.from('season_entries').select('driver_id, team_id').eq('season_id', season.id).then(must),
      supabase.from('driver_suggestions').select('*').eq('created_by', session.user.id).order('updated_at', { ascending: false }).limit(80).then(must),
      supabase.from('settings').select('race_distance_pct').single().then(must),
    ]);
    const next = races.find((r) => r.status !== 'terminada');
    const sessions = next ? await supabase.from('race_sessions').select('session, starts_at').eq('race_id', next.id).order('starts_at').then(must) : [];
    return { races, next, sessions, entries, suggestions, settings };
  }, [me?.driver_id, season?.id, session?.user?.id]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  if (loading) return <div className="wrap section"><Loading /></div>;
  if (!session) return <Navigate to="/cuenta" replace />;
  if (me?.role !== 'piloto' || !me?.driver_id) return <div className="wrap section"><h1 className="h1">Mi piloto</h1><p className="muted">Esta pantalla es para cuentas de piloto. Si sos piloto y no la podés ver, pedile a un admin que vincule tu cuenta.</p></div>;
  if (base.error || q.error) return <div className="wrap section"><ErrorBox error={base.error || q.error} /></div>;
  if (!base.data || !q.data) return <div className="wrap section"><Loading rows={6} /></div>;

  const driver = base.data.driver[me.driver_id];
  const myEntry = q.data.entries.find((e) => e.driver_id === me.driver_id);
  const team = base.data.team[myEntry?.team_id ?? driver?.team_id];
  const entries = q.data.entries.filter((e) => e.team_id === team?.id).map((e) => ({ ...e, mine: e.driver_id === me.driver_id }));
  const drivers = entries.map((e) => base.data.driver[e.driver_id]).filter(Boolean);
  const suggestions = q.data.suggestions;
  const raceNames = Object.fromEntries(q.data.races.map((r) => [r.id, r.name]));

  const withdraw = async (id) => {
    setBusy(true); setMsg(null);
    const { error } = await supabase.rpc('withdraw_driver_suggestion', { p_id: id });
    setBusy(false);
    setMsg(error ? { err: true, t: error.message } : { t: 'Sugerencia retirada. Quedó en tu historial.' });
    if (!error) q.reload();
  };

  return (
    <div style={teamVars(team)}>
      <header className="team-hero">
        <div className="wrap"><div><p className="kicker" style={{ color: '#a3a3b5' }}>Mi piloto · {team?.name ?? 'Sin equipo'}</p><h1 className="h1">{driver?.name}</h1><p style={{ color: '#c9c9d6', marginBottom: 0 }}>Propuestas para {q.data.next?.name ?? 'el próximo fin de semana'}</p></div>{team && <LogoPlate team={team} />}</div>
      </header>
      <div className="wrap section" style={{ paddingTop: 20 }}>
        <p className="lede">Acá le decís al jefe cómo te gustaría encarar cada sesión. La última palabra la tiene el equipo: recién lo aprobado se guarda como plan oficial.</p>
        {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
        <RedeemDelegation name={(id) => base.data.driver[id]?.name ?? 'Otro piloto'} />
        {!q.data.next ? <Empty title="No hay una próxima carrera cargada">Cuando el calendario tenga un nuevo fin de semana, acá vas a poder mandar tus sugerencias.</Empty> : (
          <div className="grid side" style={{ alignItems: 'start' }}>
            <SuggestionEditor race={q.data.next} sessions={q.data.sessions} entries={entries} drivers={drivers} suggestions={suggestions} settings={q.data.settings} circuit={base.data.circuit[q.data.next.circuit_id]} onSaved={q.reload} />
            <section>
              <h2 className="h2">Tus sugerencias</h2>
              {!suggestions.length ? <Empty title="Todavía no mandaste ninguna">Elegí una sesión y armá tu primera propuesta.</Empty> : (
                <div className="suggestion-list">
                  {suggestions.map((s) => (
                    <article key={s.id} className="panel pad suggestion-card">
                      <div className="suggestion-head"><div><strong>{SESSION_LABEL[s.session]}</strong><span className="faint"> · {s.kind === 'plan' ? 'plan de salidas' : 'estrategia'}{raceNames[s.race_id] && s.race_id !== q.data.next?.id ? ` · ${raceNames[s.race_id]}` : ''}</span></div><span className={'tag ' + STATUS_CLASS[s.status]}>{SUGGESTION_STATUS[s.status]}</span></div>
                      <ul className="suggestion-summary">{suggestionLines(s).map((line, i) => <li key={i}>{line}</li>)}</ul>
                      {s.note && <p className="suggestion-note">«{s.note}»</p>}
                      <p className="faint" style={{ fontSize: '0.8rem' }}>Enviada {fmtDateTime(s.created_at)}{s.reviewed_by_name ? ` · revisada por ${s.reviewed_by_name}` : ''}</p>
                      {s.review_note && <p className="suggestion-reply"><strong>Respuesta del jefe:</strong> {s.review_note}</p>}
                      {s.status === 'pendiente' && <button className="btn small ghost" disabled={busy} onClick={() => withdraw(s.id)}>Retirar sugerencia</button>}
                    </article>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
        <p className="faint" style={{ marginTop: 24 }}>¿También manejás un equipo? Tus herramientas de jefe están en <Link to="/mi-equipo">Mi equipo</Link>.</p>
      </div>
    </div>
  );
}
