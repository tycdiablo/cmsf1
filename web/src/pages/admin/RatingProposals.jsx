import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { fmtDateTime } from '../../lib/format';
import { Empty, ErrorBox, Loading } from '../../components/ui';
import { useSaver } from './shared';

const STATUS = { pendiente: ['Pendiente', ''], aprobada: ['Aprobada', 'ok'], rechazada: ['Rechazada', 'red'] };

/** Valoraciones dinámicas: la IA propone los deltas tras cada carrera y un admin los aprueba. */
export default function RatingProposals() {
  const base = useBase();
  const saver = useSaver();
  const [busyAi, setBusyAi] = useState(false);
  const q = useQuery('rating-proposals', async () => {
    const props = await supabase.from('rating_proposals').select('*').order('created_at', { ascending: false }).limit(30).then(must);
    const ids = [...new Set(props.map((p) => p.race_id).filter(Boolean))];
    const races = ids.length ? await supabase.from('races').select('id, name, round').in('id', ids).then(must) : [];
    return { props, races: Object.fromEntries(races.map((r) => [r.id, r])) };
  });

  const askAi = async () => {
    setBusyAi(true);
    try {
      const { data: sim, error: serr } = await supabase.from('race_sims').select('id, session').eq('session', 'carrera').eq('status', 'terminada').order('id', { ascending: false }).limit(1).maybeSingle();
      if (serr || !sim) throw new Error('No hay una carrera terminada para valorar.');
      const { data, error } = await supabase.functions.invoke('ai-assist', { body: { sim_id: sim.id, kind: 'race_ratings' } });
      if (error) {
        let detail = error.message;
        try { detail = (await error.context?.json())?.error ?? detail; } catch { /* sin detalle */ }
        throw new Error(detail);
      }
      if (data?.error) throw new Error(data.error);
      saver.setMsg({ t: data?.skipped ? 'Ya existe una propuesta para esta carrera.' : `Propuesta de la IA creada con ${data?.count ?? 0} pilotos: revisala abajo y aprobala o recházala.` });
      q.reload();
    } catch (e) {
      saver.setMsg({ err: true, t: e.message });
    } finally { setBusyAi(false); }
  };

  if (!base.data || !q.data) return <Loading rows={4} />;
  const b = base.data;
  const review = async (p, status) => {
    if (await saver.run(() => supabase.rpc('review_rating_proposal', { p_id: p.id, p_status: status }), status === 'aprobada' ? 'Valoraciones aplicadas a los pilotos.' : 'Propuesta rechazada.')) q.reload();
  };

  return (
    <section>
      <div className="section-head">
        <div>
          <h2 className="h2" style={{ marginTop: 0 }}>Valoraciones dinámicas (IA)</h2>
          <p className="muted">Al terminar cada carrera, la IA propone cuánto sube o baja cada piloto según su desempeño en la carrera: remontada desde la grilla, podio/vuelta rápida y abandonos (**sin** duelo con el compañero ni posición esperada). Nada se aplica solo: revisás la propuesta y la aprobás o rechazás. Topes: ±2 por carrera y ±5 en tres carreras seguidas. Ojo: sirve para carreras nuevas desde la activación; en las ya corridas con la fórmula vieja no generes la propuesta de nuevo (sumaría dos veces).</p>
        </div>
        <button type="button" className="btn" disabled={busyAi} onClick={askAi}>{busyAi ? 'Preguntando a la IA…' : 'Pedir propuesta IA del último GP'}</button>
      </div>
      {saver.msg}
      <ErrorBox error={q.error || base.error} />
      {!q.data.props.length ? (
        <Empty title="Todavía no hay propuestas">Cuando termine la próxima carrera en vivo se arma sola, o pedila con el botón de arriba.</Empty>
      ) : (
        <div className="grid" style={{ gap: 16 }}>
          {q.data.props.map((p) => {
            const [label, cls] = STATUS[p.status] ?? [p.status, ''];
            const race = q.data.races[p.race_id];
            return (
              <section key={p.id} className="panel pad">
                <div className="contract-head">
                  <div>
                    <strong>{race ? `${race.name} · ` : ''}{p.session === 'sprint' ? 'Sprint' : 'Carrera'}</strong> <span className={'tag ' + cls}>{label}</span>
                    <div className="faint" style={{ fontSize: '0.85rem' }}>{fmtDateTime(p.created_at)}{p.created_by_name ? ` · ${p.created_by_name}` : ''}{p.reviewed_by_name ? ` · revisó ${p.reviewed_by_name}` : ''}</div>
                  </div>
                  {p.status === 'pendiente' && (
                    <span className="btn-row">
                      <button type="button" className="btn small" disabled={saver.busy} onClick={() => review(p, 'aprobada')}>Aprobar y aplicar</button>
                      <button type="button" className="btn small ghost" disabled={saver.busy} onClick={() => review(p, 'rechazada')}>Rechazar</button>
                    </span>
                  )}
                </div>
                <div className="table-scroll">
                  <table className="tower">
                    <thead><tr><th scope="col">Piloto</th><th scope="col" className="num">Valoración actual</th><th scope="col" className="num">Delta IA</th><th scope="col" className="num">Nueva</th><th scope="col">Motivo</th></tr></thead>
                    <tbody>
                      {(p.proposals ?? []).map((x, i) => {
                        const drv = b.driver[x.driver_id];
                        const actual = drv?.rating ?? '—';
                        const nueva = typeof actual === 'number' ? Math.max(1, Math.min(100, actual + Math.max(-2, Math.min(2, Math.round(Number(x.delta) || 0))))) : '—';
                        return (
                          <tr key={i}>
                            <td><strong>{drv?.name ?? `#${x.driver_id}`}</strong></td>
                            <td className="num">{actual}</td>
                            <td className="num"><span className={'tag ' + (x.delta > 0 ? 'ok' : x.delta < 0 ? 'red' : '')}>{x.delta > 0 ? `+${x.delta}` : x.delta}</span></td>
                            <td className="num"><strong>{nueva}</strong></td>
                            <td>{x.reason}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
