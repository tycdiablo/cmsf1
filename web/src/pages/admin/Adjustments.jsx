import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { useBase, fetchAdjustments } from '../../lib/data';
import { useQuery } from '../../lib/useQuery';
import { fmtStamp, fmtPts } from '../../lib/format';
import { Loading, Empty } from '../../components/ui';
import { useSaver, Field } from './shared';

export default function Adjustments({ onChange }) {
  const { me } = useAuth();
  const base = useBase();
  const b = base.data;
  const list = useQuery('adj:admin', () => fetchAdjustments(null));
  const s = useSaver();
  const [f, setF] = useState({ season: '', target: 'driver', id: '', delta: '', reason: '' });
  const [notes, setNotes] = useState({});
  if (!b || !list.data) return <Loading />;
  const season = f.season || b.current.id;

  const propose = async (e) => {
    e.preventDefault();
    const ok = await s.run(() => supabase.rpc('propose_adjustment', {
      p_season_id: Number(season), p_delta: Number(f.delta), p_reason: f.reason,
      p_driver_id: f.target === 'driver' ? Number(f.id) : null, p_team_id: f.target === 'team' ? Number(f.id) : null,
    }), 'Propuesto. Ahora lo tiene que revisar el otro admin.');
    if (ok) { setF({ ...f, id: '', delta: '', reason: '' }); list.reload(); onChange?.(); }
  };
  const review = async (id, approve) => {
    const ok = await s.run(() => supabase.rpc('review_adjustment', { p_id: id, p_approve: approve, p_note: notes[id] ?? null }), approve ? 'Ajuste aprobado.' : 'Ajuste rechazado.');
    if (ok) { list.reload(); onChange?.(); }
  };
  const pend = list.data.filter((a) => a.status === 'pendiente');
  const done = list.data.filter((a) => a.status !== 'pendiente');
  const who = (a) => b.driver[a.driver_id]?.name ?? b.team[a.team_id]?.name;

  return (
    <div className="grid side">
      <div className="grid">
        <h2 className="h3">Pendientes</h2>
        {s.msg}
        {!pend.length ? <Empty title="Nada para revisar" /> : pend.map((a) => (
          <div key={a.id} className="adj pendiente">
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
              <strong>{who(a)} · {b.season[a.season_id]?.name}</strong>
              <span className="delta">{a.delta > 0 ? '+' : ''}{fmtPts(a.delta)}</span>
            </div>
            <p style={{ margin: '6px 0' }}>{a.reason}</p>
            <p className="faint" style={{ fontSize: '0.88rem' }}>Propuso {a.proposed_by_name} · {fmtStamp(a.proposed_at)}</p>
            {a.proposed_by === me.id ? <p className="muted">Lo tiene que revisar el otro admin.</p> : (
              <div className="form">
                <Field id={`n${a.id}`} label="Nota (opcional)"><input id={`n${a.id}`} value={notes[a.id] ?? ''} onChange={(e) => setNotes({ ...notes, [a.id]: e.target.value })} /></Field>
                <div className="btn-row">
                  <button className="btn small" disabled={s.busy} onClick={() => review(a.id, true)}>Aprobar</button>
                  <button className="btn small ghost" disabled={s.busy} onClick={() => review(a.id, false)}>Rechazar</button>
                </div>
              </div>
            )}
          </div>
        ))}
        <h2 className="h3" style={{ marginTop: 16 }}>Revisados</h2>
        {done.map((a) => (
          <div key={a.id} className={'adj ' + a.status}>
            <strong>{who(a)}</strong> <span className="delta" style={{ fontSize: '1rem' }}>{a.delta > 0 ? '+' : ''}{fmtPts(a.delta)}</span> <span className="tag">{a.status}</span>
            <p className="faint" style={{ margin: '4px 0 0', fontSize: '0.88rem' }}>{a.reason} — {a.proposed_by_name} / {a.reviewed_by_name}</p>
          </div>
        ))}
      </div>

      <form className="panel pad form" onSubmit={propose}>
        <h2 className="h3">Proponer ajuste</h2>
        <Field id="as" label="Temporada">
          <select id="as" value={season} onChange={(e) => setF({ ...f, season: e.target.value })}>
            {b.seasons.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </Field>
        <div className="seg">
          <button type="button" className={f.target === 'driver' ? 'on' : ''} onClick={() => setF({ ...f, target: 'driver', id: '' })}>Piloto</button>
          <button type="button" className={f.target === 'team' ? 'on' : ''} onClick={() => setF({ ...f, target: 'team', id: '' })}>Equipo</button>
        </div>
        <Field id="aid" label={f.target === 'driver' ? 'Piloto' : 'Equipo'}>
          <select id="aid" required value={f.id} onChange={(e) => setF({ ...f, id: e.target.value })}>
            <option value="">Elegir…</option>
            {(f.target === 'driver' ? b.drivers : b.teams).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </Field>
        <Field id="ad" label="Puntos (+ o −)"><input id="ad" type="number" step="0.5" required value={f.delta} onChange={(e) => setF({ ...f, delta: e.target.value })} /></Field>
        <Field id="ar" label="Motivo" hint="Obligatorio, mínimo 10 caracteres. Es público."><textarea id="ar" required minLength={10} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
        <button className="btn" disabled={s.busy}>Proponer</button>
      </form>
    </div>
  );
}
