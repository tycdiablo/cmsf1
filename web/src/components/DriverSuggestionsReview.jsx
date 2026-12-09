import { useState } from 'react';
import { supabase } from '../lib/supabase';
import { useQuery, must } from '../lib/useQuery';
import { fmtDateTime } from '../lib/format';
import { SESSION_LABEL, SUGGESTION_STATUS, suggestionLines } from '../lib/suggestions';
import { Empty, ErrorBox, Loading } from './ui';

const STATUS_CLASS = { aprobada: 'ok', rechazada: 'red', retirada: '', pendiente: '' };

/** Bandeja del jefe: aprobar guarda el plan/estrategia real con las funciones que ya usa el equipo. */
export default function DriverSuggestionsReview({ teamId, raceId, drivers, onChange }) {
  const [filter, setFilter] = useState('pendiente');
  const [notes, setNotes] = useState({});
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const q = useQuery(`driver-suggestions:${teamId}:${raceId}`, async () =>
    supabase.from('driver_suggestions').select('*').eq('team_id', teamId).eq('race_id', raceId)
      .order('updated_at', { ascending: false }).limit(100).then(must), [teamId, raceId]);

  if (q.loading && !q.data) return <section className="panel pad manager-block"><Loading rows={2} /></section>;
  if (q.error) return <section className="panel pad manager-block"><ErrorBox error={q.error} /></section>;

  const rows = (q.data ?? []).filter((s) => filter === 'todas' || s.status === filter);
  const pending = (q.data ?? []).filter((s) => s.status === 'pendiente').length;
  const review = async (s, approve) => {
    const note = (notes[s.id] ?? '').trim();
    if (!approve && !note) { setMsg({ err: true, t: 'Contale brevemente al piloto por qué rechazás la propuesta.' }); return; }
    setBusy(s.id); setMsg(null);
    const { error } = await supabase.rpc('review_driver_suggestion', { p_id: s.id, p_approve: approve, p_note: note || null });
    setBusy(null);
    if (error) { setMsg({ err: true, t: error.message }); return; }
    setMsg({ t: approve ? 'Sugerencia aprobada: ya quedó guardada como decisión del equipo.' : 'Sugerencia rechazada. El piloto ya puede ver tu respuesta.' });
    setNotes((old) => ({ ...old, [s.id]: '' }));
    q.reload();
    onChange?.();
  };

  return (
    <section className="panel pad manager-block" aria-labelledby="review-suggestions">
      <div className="suggestion-head">
        <div><h2 id="review-suggestions" className="h3" style={{ marginTop: 0 }}>Sugerencias de los pilotos {pending > 0 && <span className="badge">{pending}</span>}</h2><p className="faint" style={{ margin: '4px 0 0' }}>Aprobar una propuesta la guarda como plan o estrategia oficial, con las mismas validaciones de siempre.</p></div>
      </div>
      <div className="seg" role="group" aria-label="Filtrar sugerencias" style={{ margin: '12px 0' }}>
        {[['pendiente', `Pendientes (${pending})`], ['aprobada', 'Aprobadas'], ['rechazada', 'Rechazadas'], ['todas', 'Todas']].map(([k, label]) => <button key={k} type="button" className={filter === k ? 'on' : ''} aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}</button>)}
      </div>
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      {!rows.length ? <Empty title={filter === 'pendiente' ? 'No hay sugerencias pendientes' : 'No hay sugerencias en este estado'}>Cuando un piloto proponga un plan desde Mi piloto, aparece acá.</Empty> : (
        <div className="suggestion-list">
          {rows.map((s) => {
            const driver = drivers.find((d) => d.id === s.driver_id);
            return (
              <article key={s.id} className="suggestion-card suggestion-review">
                <div className="suggestion-head"><div><strong>{driver?.name ?? s.created_by_name}</strong><span className="faint"> · {SESSION_LABEL[s.session]} · {s.kind === 'plan' ? 'salidas y rebufo' : 'estrategia'}</span></div><span className={'tag ' + STATUS_CLASS[s.status]}>{SUGGESTION_STATUS[s.status]}</span></div>
                <ul className="suggestion-summary">{suggestionLines(s).map((line, i) => <li key={i}>{line}</li>)}</ul>
                {s.note && <p className="suggestion-note">«{s.note}»</p>}
                <p className="faint" style={{ fontSize: '0.8rem' }}>La mandó {s.created_by_name} · {fmtDateTime(s.updated_at)}{s.reviewed_by_name ? ` · revisada por ${s.reviewed_by_name}` : ''}</p>
                {s.review_note && <p className="suggestion-reply"><strong>Tu respuesta:</strong> {s.review_note}</p>}
                {s.status === 'pendiente' && (
                  <>
                    <div className="field"><label htmlFor={`review-note-${s.id}`}>Respuesta para el piloto {filter === 'pendiente' && '(obligatoria si rechazás)'}</label><textarea id={`review-note-${s.id}`} rows={2} maxLength={1500} value={notes[s.id] ?? ''} onChange={(e) => setNotes({ ...notes, [s.id]: e.target.value })} placeholder="Ej.: me gusta, pero adelantemos la primera parada…" /></div>
                    <div className="btn-row"><button className="btn small" disabled={busy !== null} onClick={() => review(s, true)}>{busy === s.id ? 'Guardando…' : 'Aprobar y aplicar'}</button><button className="btn small ghost" disabled={busy !== null} onClick={() => review(s, false)}>Rechazar</button></div>
                  </>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
