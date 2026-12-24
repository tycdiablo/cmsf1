import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { useAuth } from '../../lib/auth';
import { useQuery, must } from '../../lib/useQuery';
import { useFlag } from '../../lib/features';
import { fmtDateTime } from '../../lib/format';
import { ErrorBox, Loading } from '../../components/ui';
import { useSaver, Field } from './shared';

const money = (n) => `${Number(n) > 0 ? '+' : '−'}$ ${(Math.abs(Number(n)) / 1e6).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 2 })} M`;

/** Presupuesto de un equipo: cualquier admin propone un ajuste (suma o resta) y OTRO admin lo tiene que aprobar. */
export default function BudgetAdmin() {
  const on = useFlag('budget_edit');
  const base = useBase();
  const { me } = useAuth();
  const s = useSaver();
  const [team, setTeam] = useState('');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const list = useQuery(on ? 'budget:adj' : null, async () => supabase.from('budget_adjustments').select('*').order('proposed_at', { ascending: false }).limit(80).then(must));
  if (!base.data) return base.error ? <ErrorBox error={base.error} /> : <Loading />;
  if (!on) return <div className="msg err">Esta función está desactivada (Panel → Funciones).</div>;
  const b = base.data, season = b.current;
  const teams = b.teams.filter((t) => t.active);

  const propose = async (e) => {
    e.preventDefault();
    const delta = Math.round(Number(String(amount).replace(',', '.')) * 1e6);
    if (!team || !delta) { s.setMsg({ err: true, t: 'Elegí un equipo y un monto distinto de cero.' }); return; }
    const ok = await s.run(() => supabase.rpc('propose_budget', { p_season: season.id, p_team: Number(team), p_delta: delta, p_reason: reason }), 'Ajuste propuesto. Falta que lo apruebe otro admin.');
    if (ok) { setAmount(''); setReason(''); list.reload(); }
  };
  const review = async (id, approve) => {
    const ok = await s.run(() => supabase.rpc('review_budget', { p_id: id, p_approve: approve, p_note: null }), approve ? 'Ajuste aprobado: el presupuesto ya cambió.' : 'Ajuste rechazado.');
    if (ok) list.reload();
  };

  return (
    <div className="grid side">
      <div className="grid">
        <h2 className="h3" style={{ margin: 0 }}>Ajustes de presupuesto</h2>
        {s.msg}
        {!list.data ? <Loading /> : !list.data.length ? <p className="muted">Todavía no hay ajustes.</p> : (
          <div className="list-admin">
            {list.data.map((a) => (
              <div key={a.id}>
                <span>
                  <strong>{b.team[a.team_id]?.name}</strong> · <b>{money(a.delta)}</b> <span className={'tag' + (a.status === 'pendiente' ? ' red' : '')}>{a.status}</span>
                  <small className="faint" style={{ display: 'block' }}>{a.reason} — propuso {a.proposed_by_name} el {fmtDateTime(a.proposed_at)}{a.reviewed_by_name ? `; ${a.status} por ${a.reviewed_by_name}` : ''}</small>
                </span>
                {a.status === 'pendiente' && (
                  a.proposed_by === me?.id
                    ? <span className="faint">Espera a otro admin</span>
                    : <span className="btn-row"><button className="btn small" disabled={s.busy} onClick={() => review(a.id, true)}>Aprobar</button><button className="btn small ghost" disabled={s.busy} onClick={() => review(a.id, false)}>Rechazar</button></span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <form className="panel pad form" onSubmit={propose}>
        <h2 className="h3">Proponer ajuste</h2>
        <p className="faint" style={{ margin: 0 }}>Temporada {season?.name}. Positivo suma plata, negativo resta. Lo tiene que aprobar otro admin.</p>
        <Field id="bt" label="Equipo"><select id="bt" value={team} onChange={(e) => setTeam(e.target.value)} required><option value="">Elegí…</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <Field id="ba" label="Monto (millones, ej. 5 o -2,5)"><input id="ba" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required /></Field>
        <Field id="br" label="Motivo"><textarea id="br" value={reason} onChange={(e) => setReason(e.target.value)} required style={{ minHeight: 70 }} /></Field>
        <button className="btn" disabled={s.busy}>Proponer</button>
      </form>
    </div>
  );
}
