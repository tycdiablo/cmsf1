import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { useBase, useRaces } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { ai } from '../../lib/ai';
import { fmtStamp, money } from '../../lib/format';
import { ErrorBox, Loading } from '../../components/ui';
import { SANCTION_KIND, amountText } from '../Sanctions';
import { useSaver, Field } from './shared';

const INCIDENTS = ['Choque / colisión', 'Impeding en clasificación', 'Corte de curva en pelea rueda a rueda', 'Salida de pista con ventaja', 'Exceso de velocidad en boxes',
  'Rompió parc fermé', 'Maniobra peligrosa', 'Conducta antideportiva', 'Otro'];
const UNIT = { multa: 'millones', puntos: 'puntos', tiempo: 'segundos', posiciones_carrera: 'posiciones', grilla: 'posiciones', superlicencia: 'puntos' };
const HINT = {
  puntos: 'Se descuentan del campeonato (queda como ajuste aprobado).', grilla: 'Se carga como penalización de grilla pendiente para la próxima carrera.',
  superlicencia: 'Se suman puntos de penalización a la superlicencia del piloto (12 = suspensión).', multa: 'Se descuenta del presupuesto del equipo.',
  tiempo: 'Queda registrado para aplicarse al resultado.', posiciones_carrera: 'Queda registrado para aplicarse al resultado.',
  descalificacion: 'Queda registrado.', pitlane: 'Queda registrado: sale desde el pitlane en la próxima carrera.', advertencia: 'Sólo queda registrada.',
};

function Apply({ b, season, onDone }) {
  const races = useRaces(season);
  const [f, setF] = useState({ kind: 'advertencia', target: 'driver', driver_id: '', team_id: '', amount: 0, race_id: '', target_race_id: '', incident: INCIDENTS[0], reason: '', ctx: '' });
  const s = useSaver();
  const [tip, setTip] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    const ok = await s.run(() => supabase.rpc('apply_sanction', {
      p_kind: f.kind, p_reason: f.reason, p_season: season, p_driver: f.target === 'driver' ? Number(f.driver_id) : null, p_team: f.target === 'team' ? Number(f.team_id) : null,
      p_amount: Number(f.amount) || 0, p_race: f.race_id ? Number(f.race_id) : null, p_target_race: f.target_race_id ? Number(f.target_race_id) : null, p_incident: f.incident,
    }), 'Sanción aplicada y registrada.');
    if (ok) { setF({ ...f, reason: '', amount: 0 }); setTip(null); onDone(); }
  };
  const advise = async () => {
    try {
      const r = await ai({ kind: 'sanction_advice', incident: f.ctx || f.reason, incident_type: f.incident, driver_id: f.target === 'driver' && f.driver_id ? Number(f.driver_id) : undefined });
      setTip(r.suggestion);
    } catch (x) { setTip({ error: x.message }); }
  };
  const drivers = b.drivers.filter((d) => d.active);
  return (
    <form className="panel pad form" onSubmit={submit}>
      <h2 className="h3">Aplicar una sanción</h2>
      <div className="form-row">
        <Field id="sk" label="Tipo"><select id="sk" value={f.kind} onChange={set('kind')}>{Object.entries(SANCTION_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field id="sa" label={`Cantidad${UNIT[f.kind] ? ` (${UNIT[f.kind]})` : ''}`}><input id="sa" type="number" min="0" step="0.5" value={f.amount} onChange={set('amount')} disabled={!UNIT[f.kind]} /></Field>
      </div>
      <p className="faint" style={{ margin: 0, fontSize: '0.85rem' }}>{HINT[f.kind]}</p>
      <div className="form-row">
        <Field id="st" label="A quién">
          <select id="st" value={f.target} onChange={set('target')}><option value="driver">Piloto</option><option value="team">Equipo</option></select>
        </Field>
        {f.target === 'driver' ? (
          <Field id="sd" label="Piloto"><select id="sd" required value={f.driver_id} onChange={set('driver_id')}><option value="">Elegí…</option>{drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        ) : (
          <Field id="se" label="Equipo"><select id="se" required value={f.team_id} onChange={set('team_id')}><option value="">Elegí…</option>{b.teams.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        )}
      </div>
      <div className="form-row">
        <Field id="sr" label="Carrera del incidente"><select id="sr" value={f.race_id} onChange={set('race_id')}><option value="">Ninguna</option>{(races.data ?? []).map((r) => <option key={r.id} value={r.id}>F{r.round} · {r.name}</option>)}</select></Field>
        <Field id="stg" label="Se cumple en (opcional)"><select id="stg" value={f.target_race_id} onChange={set('target_race_id')}><option value="">Próxima carrera</option>{(races.data ?? []).filter((r) => r.status === 'programada').map((r) => <option key={r.id} value={r.id}>F{r.round} · {r.name}</option>)}</select></Field>
      </div>
      <Field id="si" label="Situación"><select id="si" value={f.incident} onChange={set('incident')}>{INCIDENTS.map((i) => <option key={i}>{i}</option>)}</select></Field>
      <Field id="sctx" label="Qué pasó (para la ayuda de IA)" hint="Opcional: describí el incidente y la IA sugiere una sanción. Decidís vos."><textarea id="sctx" rows={3} value={f.ctx} onChange={set('ctx')} /></Field>
      <div className="btn-row"><button type="button" className="btn small dark" onClick={advise} disabled={!f.ctx.trim()}>Sugerencia de la IA</button></div>
      {tip && (tip.error ? <div className="msg err">{tip.error}</div> : (
        <div className="panel pad ai-box">
          <p><strong>{SANCTION_KIND[tip.kind]}</strong> {tip.amount ? `· ${tip.amount} ${UNIT[tip.kind] ?? ''}` : ''}</p><p className="muted">{tip.reason}</p>
          <button type="button" className="btn small" onClick={() => { setF({ ...f, kind: tip.kind, amount: tip.amount ?? 0, reason: tip.reason }); }}>Usar esta sugerencia</button>
        </div>
      ))}
      <Field id="sm" label="Motivo público" hint="Mínimo 10 caracteres. Lo ve todo el mundo."><textarea id="sm" required minLength={10} rows={3} value={f.reason} onChange={set('reason')} /></Field>
      <div className="btn-row"><button className="btn" disabled={s.busy}>Aplicar sanción</button></div>
      {s.msg}
    </form>
  );
}

function Disqualify({ b, season }) {
  const races = useRaces(season);
  const [raceId, setRaceId] = useState('');
  const [session, setSession] = useState('carrera');
  const [driverId, setDriverId] = useState('');
  const [reason, setReason] = useState('');
  const s = useSaver();
  const resultsQ = useQuery(raceId ? `dsq-results:${raceId}:${session}` : null, async () =>
    supabase.from('race_results').select('driver_id, position, status, points').eq('race_id', Number(raceId)).eq('session', session).order('position').then(must), [raceId, session]);
  const dsqQ = useQuery(`dsq-list:${season}`, async () =>
    supabase.from('race_results').select('driver_id, race_id, session, dsq_position, time_text, races!inner(name, round, season_id)').eq('status', 'dsq').eq('races.season_id', season).order('race_id', { ascending: false }).then(must), [season]);
  const classified = (resultsQ.data ?? []).filter((r) => r.status === 'fin');
  const pick = (r) => classified.find((x) => String(x.driver_id) === String(r));
  const submit = async (e) => {
    e.preventDefault();
    const r = pick(driverId);
    if (!r) return;
    const race = (races.data ?? []).find((x) => String(x.id) === String(raceId));
    if (!window.confirm(`¿Descalificar a ${b.driver[r.driver_id]?.name} de ${race?.name ?? 'la carrera'} (${session === 'sprint' ? 'sprint' : 'carrera'})?\n\nQueda sin posición ni puntos, los de atrás suben un puesto y se recalculan los puntos. Es reversible desde acá mismo. No revierte la plata ya pagada ni las valoraciones ya aplicadas.`)) return;
    if (await s.run(() => supabase.rpc('admin_disqualify_driver', { p_race: Number(raceId), p_session: session, p_driver: Number(driverId), p_reason: reason }), 'Piloto descalificado y resultado recalculado.')) {
      setReason(''); setDriverId(''); resultsQ.reload(); dsqQ.reload();
    }
  };
  const undo = async (x) => {
    if (!window.confirm(`¿Revertir la descalificación de ${b.driver[x.driver_id]?.name} en esa carrera? Vuelve a su posición original (P${x.dsq_position}) y se recalculan los puntos.`)) return;
    if (await s.run(() => supabase.rpc('admin_undisqualify_driver', { p_race: x.race_id, p_session: x.session, p_driver: x.driver_id }), 'Descalificación revertida.')) { resultsQ.reload(); dsqQ.reload(); }
  };
  return (
    <section className="grid">
      <form className="panel pad form" onSubmit={submit}>
        <h2 className="h3">Descalificar de una carrera</h2>
        <p className="faint" style={{ margin: 0, fontSize: '0.85rem' }}>Saca al piloto de la clasificación de esa carrera/sprint: queda DSQ, sin puntos, y los de atrás suben un puesto con los puntos recalculados. Queda en el registro público y se puede revertir.</p>
        <div className="form-row">
          <Field id="dqr" label="Carrera"><select id="dqr" required value={raceId} onChange={(e) => { setRaceId(e.target.value); setDriverId(''); }}><option value="">Elegí…</option>{(races.data ?? []).map((r) => <option key={r.id} value={r.id}>F{r.round} · {r.name}</option>)}</select></Field>
          <Field id="dqs" label="Sesión"><select id="dqs" value={session} onChange={(e) => { setSession(e.target.value); setDriverId(''); }}><option value="carrera">Carrera</option><option value="sprint">Sprint</option></select></Field>
        </div>
        <Field id="dqd" label="Piloto clasificado" hint={raceId && !resultsQ.data ? 'Cargando resultados…' : raceId && !classified.length ? 'Esa carrera no tiene pilotos clasificados en esta sesión.' : undefined}>
          <select id="dqd" required value={driverId} onChange={(e) => setDriverId(e.target.value)} disabled={!classified.length}>
            <option value="">Elegí…</option>
            {classified.map((r) => <option key={r.driver_id} value={r.driver_id}>P{r.position} · {b.driver[r.driver_id]?.name ?? `#${r.driver_id}`}</option>)}
          </select>
        </Field>
        <Field id="dqm" label="Motivo público" hint="Mínimo 10 caracteres. Lo ve todo el mundo (queda en el resultado y en el registro)."><textarea id="dqm" required minLength={10} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <div className="btn-row"><button className="btn" disabled={s.busy || !driverId}>Descalificar</button></div>
        {s.msg}
      </form>
      <div>
        <h2 className="h3">Descalificados en la temporada</h2>
        <div className="list-admin">
          {(dsqQ.data ?? []).map((x) => (
            <div key={`${x.race_id}-${x.session}-${x.driver_id}`}>
              <span style={{ minWidth: 0 }}>
                <strong>{b.driver[x.driver_id]?.name}</strong> · DSQ en {x.races?.name} ({x.session === 'sprint' ? 'sprint' : 'carrera'}) <span className="tag">era P{x.dsq_position}</span>
                <span className="faint" style={{ display: 'block', fontSize: '0.85rem' }}>{x.time_text}</span>
              </span>
              <button className="btn small ghost" onClick={() => undo(x)}>Revertir</button>
            </div>
          ))}
          {dsqQ.data && !dsqQ.data.length && <div className="muted">Ninguno.</div>}
        </div>
      </div>
    </section>
  );
}

function Charges({ b, season }) {
  const { me } = useAuth();
  const q = useQuery(`charges:${season}`, async () => supabase.from('team_charges').select('*').eq('season_id', season).order('proposed_at', { ascending: false }).then(must), [season]);
  const [f, setF] = useState({ from: '', to: '', amount: '', reason: '' });
  const s = useSaver();
  if (!q.data) return q.error ? <ErrorBox error={q.error} /> : <Loading rows={2} />;
  const teams = b.teams.filter((t) => t.active);
  const propose = async (e) => {
    e.preventDefault();
    const ok = await s.run(() => supabase.rpc('propose_charge', { p_season: season, p_from: Number(f.from), p_to: f.to ? Number(f.to) : null, p_amount: Math.round(Number(String(f.amount).replace(',', '.')) * 1e6), p_reason: f.reason }), 'Cobro propuesto: lo tiene que aprobar el otro admin.');
    if (ok) { setF({ from: '', to: '', amount: '', reason: '' }); q.reload(); }
  };
  const review = async (c, approve) => {
    const note = approve ? null : prompt('Motivo del rechazo (opcional)');
    if (!approve && note === null) return; // canceló: no se rechaza nada
    if (await s.run(() => supabase.rpc('review_charge', { p_id: c.id, p_approve: approve, p_note: note }), approve ? 'Cobro aprobado y aplicado.' : 'Cobro rechazado.')) q.reload();
  };
  return (
    <section className="grid">
      <h2 className="h3">Cobros entre equipos</h2>
      <p className="muted" style={{ margin: 0 }}>Un admin lo propone y el otro lo aprueba. Recién ahí se mueve la plata. Todo queda en el registro público de <a href="/sanciones">Sanciones</a>.</p>
      {s.msg}
      <form className="panel pad form" onSubmit={propose}>
        <div className="form-row">
          <Field id="cf" label="Equipo al que se le cobra"><select id="cf" required value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })}><option value="">Elegí…</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
          <Field id="ct" label="Equipo que recibe (opcional)"><select id="ct" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })}><option value="">Nadie (fondo común)</option>{teams.filter((t) => String(t.id) !== f.from).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
          <Field id="ca" label="Monto (millones)"><input id="ca" type="number" min="0.1" step="0.1" required value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        </div>
        <Field id="cr" label="Motivo" hint="Mínimo 10 caracteres."><input id="cr" required minLength={10} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        <div className="btn-row"><button className="btn" disabled={s.busy}>Proponer cobro</button></div>
      </form>
      <div className="list-admin">
        {q.data.map((c) => (
          <div key={c.id}>
            <span style={{ minWidth: 0 }}>
              <strong>{b.team[c.from_team_id]?.name}</strong> paga <strong>{money(c.amount)}</strong>{c.to_team_id ? <> a <strong>{b.team[c.to_team_id]?.name}</strong></> : ''} <span className="tag">{c.status}</span>
              <span className="faint" style={{ display: 'block', fontSize: '0.85rem' }}>{c.reason} · {fmtStamp(c.proposed_at)} · propuso {c.proposed_by_name}{c.reviewed_by_name ? ` · revisó ${c.reviewed_by_name}` : ''}</span>
            </span>
            {c.status === 'pendiente' && (c.proposed_by === me?.id ? <span className="faint">Espera al otro admin</span> : <span className="btn-row"><button className="btn small" onClick={() => review(c, true)}>Aprobar</button><button className="btn small ghost" onClick={() => review(c, false)}>Rechazar</button></span>)}
          </div>
        ))}
        {!q.data.length && <div className="muted">Todavía no hay cobros.</div>}
      </div>
    </section>
  );
}

export default function SanctionsAdmin() {
  const base = useBase();
  const season = base.data?.current?.id;
  const list = useQuery(season ? `sanctions:admin:${season}` : null, async () => supabase.from('sanctions').select('*').eq('season_id', season).order('created_at', { ascending: false }).limit(50).then(must), [season]);
  const s = useSaver();
  if (!base.data || !list.data) return (base.error || list.error) ? <ErrorBox error={base.error || list.error} /> : <Loading />;
  const b = base.data;
  const revoke = async (x) => { const note = prompt('Motivo de la revocación'); if (note && await s.run(() => supabase.rpc('revoke_sanction', { p_id: x.id, p_note: note }), 'Sanción revocada.')) list.reload(); };
  return (
    <div className="grid">
      <Disqualify b={b} season={season} />
      <Apply b={b} season={season} onDone={list.reload} />
      {s.msg}
      <section>
        <h2 className="h3">Sanciones de {b.current.name}</h2>
        <div className="list-admin">
          {list.data.map((x) => (
            <div key={x.id} style={x.status === 'revocada' ? { opacity: 0.55 } : undefined}>
              <span style={{ minWidth: 0 }}>
                <strong>{x.driver_id ? b.driver[x.driver_id]?.name : b.team[x.team_id]?.name}</strong> · {SANCTION_KIND[x.kind]} {amountText(x)} {x.status === 'revocada' && <span className="tag">revocada</span>}
                <span className="faint" style={{ display: 'block', fontSize: '0.85rem' }}>{x.reason} · {fmtStamp(x.created_at)} · {x.created_by_name}</span>
              </span>
              {x.status === 'aplicada' && <button className="btn small ghost" onClick={() => revoke(x)}>Revocar</button>}
            </div>
          ))}
          {!list.data.length && <div className="muted">Todavía no hay sanciones.</div>}
        </div>
      </section>
      <Charges b={b} season={season} />
    </div>
  );
}
