import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { fmtDateTime } from '../../lib/format';
import { ATTRS } from '../../lib/attrs';
import { Empty, ErrorBox, Loading } from '../../components/ui';
import { useSaver } from './shared';

const STATUS = { pendiente: ['Pendiente', ''], aprobada: ['Aprobada', 'ok'], rechazada: ['Rechazada', 'red'] };
const ATTR_NAME = Object.fromEntries(ATTRS.map(([k, label]) => [k, label]));
const KIND = { ia: 'Propuesta de la IA', bloque: 'Bloque de 3 carreras', recalculo: 'Recálculo de la temporada', ajuste: 'Ajuste de los admins' };

const fmt = (n) => (n == null || Number.isNaN(Number(n)) ? '—' : Number(n).toFixed(2).replace('.', ','));
const signed = (n) => { const v = Number(n) || 0; return (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v).toFixed(2).replace('.', ','); };
const tagOf = (n) => (n > 0 ? 'ok' : n < 0 ? 'red' : '');

/** Lista de atributos que se mueven, con el motivo de cada uno. */
function Moves({ block }) {
  if (!block) return <span className="faint">No corrió en este bloque.</span>;
  const moves = block.moves ?? [];
  const dropped = block.dropped ?? [];
  return (
    <div style={{ fontSize: '0.85rem' }}>
      {block.note && <div className="faint">{block.note}</div>}
      {!moves.length && !block.note && <div className="faint">Ningún atributo con motivos para moverse.</div>}
      {moves.map((m, i) => (
        <div key={i}><span className={'tag ' + (m.d > 0 ? 'ok' : 'red')}>{ATTR_NAME[m.k] ?? m.k} {m.d > 0 ? '+1' : '−1'}</span> {m.why}</div>
      ))}
      {dropped.length > 0 && (
        <div className="faint">Quedan afuera por el tope de 4: {dropped.map((m) => `${ATTR_NAME[m.k] ?? m.k} ${m.d > 0 ? '+1' : '−1'} (${m.why})`).join('; ')}</div>
      )}
      {block.races && <div className="faint" style={{ marginTop: 4 }}>{block.races}</div>}
    </div>
  );
}

/** Atributos antes y después (sólo los que cambian). */
function AttrDiff({ from, to }) {
  const keys = Object.keys(to ?? {}).filter((k) => Number(to[k]) !== Number(from?.[k]));
  if (!keys.length) return null;
  return (
    <div className="faint" style={{ fontSize: '0.8rem', marginTop: 4 }}>
      Atributos: {keys.map((k) => `${ATTR_NAME[k] ?? k} ${from?.[k] ?? '—'} → ${to[k]}`).join(' · ')}
    </div>
  );
}

/** Valoraciones: propuestas por bloques de 3 carreras (o de la IA) que un admin aprueba o rechaza. */
export default function RatingProposals() {
  const base = useBase();
  const saver = useSaver();
  const [busy, setBusy] = useState('');
  const q = useQuery('rating-proposals', async () => {
    const props = await supabase.from('rating_proposals').select('*').order('created_at', { ascending: false }).limit(30).then(must);
    const ids = [...new Set(props.map((p) => p.race_id).filter(Boolean))];
    const races = ids.length ? await supabase.from('races').select('id, name, round').in('id', ids).then(must) : [];
    const dids = [...new Set(props.flatMap((p) => (p.proposals ?? []).map((x) => Number(x.driver_id))).filter(Boolean))];
    const drivers = dids.length ? await supabase.from('drivers').select('id, rating, rating_exact, attrs').in('id', dids).then(must) : [];
    return { props, races: Object.fromEntries(races.map((r) => [r.id, r])), drv: Object.fromEntries(drivers.map((d) => [d.id, d])) };
  });

  const askBlock = async () => {
    setBusy('bloque');
    try {
      const { data, error } = await supabase.rpc('request_block_proposal');
      if (error) throw error;
      saver.setMsg({ t: `Propuesta del último bloque lista (#${data}): revisala abajo.` });
      q.reload();
    } catch (e) {
      saver.setMsg({ err: true, t: e.message });
    } finally { setBusy(''); }
  };

  const askAi = async () => {
    setBusy('ia');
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
      saver.setMsg({ t: data?.skipped ? 'Ya existe una propuesta para esta carrera.' : `Propuesta de la IA creada con ${data?.count ?? 0} pilotos.` });
      q.reload();
    } catch (e) {
      saver.setMsg({ err: true, t: e.message });
    } finally { setBusy(''); }
  };

  if (!base.data || !q.data) return (base.error || q.error) ? <ErrorBox error={base.error || q.error} /> : <Loading rows={4} />;
  const b = base.data;
  const review = async (p, status) => {
    const ok = status === 'rechazada' || window.confirm(p.kind === 'recalculo' || p.kind === 'ajuste'
      ? 'Se van a reemplazar las valoraciones y los atributos de todos los pilotos de la lista por los del recálculo. ¿Seguro?'
      : '¿Aplicar estas valoraciones?');
    if (!ok) return;
    if (await saver.run(() => supabase.rpc('review_rating_proposal', { p_id: p.id, p_status: status }), status === 'aprobada' ? 'Valoraciones aplicadas a los pilotos.' : 'Propuesta rechazada.')) q.reload();
  };
  const nameOf = (id) => b.driver[id]?.name ?? `#${id}`;

  return (
    <section>
      <div className="section-head">
        <div>
          <h2 className="h2" style={{ marginTop: 0 }}>Valoraciones</h2>
          <p className="muted">
            Se calculan por <strong>bloques de 3 carreras</strong> (fechas 1–3, 4–6, 7–9…). Al terminar la carrera que cierra cada bloque se arma
            sola una propuesta. Cada atributo se mueve +1, 0 o −1 sólo si hay motivo en pista:
          </p>
          <ul className="muted" style={{ fontSize: '0.9rem', marginTop: 0 }}>
            <li><strong>Ritmo:</strong> podios y comparación con el compañero.</li>
            <li><strong>Clasificación:</strong> pole, primera fila y duelo con el compañero, aparte de la carrera.</li>
            <li><strong>Adelantamientos:</strong> pasadas en pista.</li>
            <li><strong>Defensa:</strong> si sostiene el puesto largando adelante.</li>
            <li><strong>Consistencia:</strong> errores, accidentes y regularidad.</li>
            <li><strong>Neumáticos:</strong> vuelta rápida, paradas y bloqueos.</li>
            <li><strong>Salidas:</strong> puestos ganados o perdidos en la vuelta 1.</li>
            <li><strong>Lluvia:</strong> sólo en carreras con pista mojada.</li>
            <li><strong>Agresividad:</strong> sólo baja, por toques provocados.</li>
          </ul>
          <p className="muted">
            Como mucho 4 atributos por bloque. La general se mueve con la media ponderada (Ritmo 20 %, Clasificación, Consistencia y Neumáticos 15 %,
            Adelantamientos y Defensa 10 %, el resto 5 %) y se guarda con decimales. Topes por bloque: ±1 para los de 90 o más, +2/−1 de 75 a 89, ±2 debajo de 75.
            Hay que correr 2 de las 3 carreras. Las fallas del auto y los pinchazos no cuentan en contra. Nada se aplica hasta que un admin lo aprueba.
          </p>
        </div>
        <span className="btn-row">
          <button type="button" className="btn" disabled={!!busy} onClick={askBlock}>{busy === 'bloque' ? 'Calculando…' : 'Calcular el último bloque'}</button>
          <button type="button" className="btn ghost" disabled={!!busy} onClick={askAi}>{busy === 'ia' ? 'Preguntando a la IA…' : 'Propuesta IA del último GP'}</button>
        </span>
      </div>
      {saver.msg}
      <ErrorBox error={q.error || base.error} />
      {!q.data.props.length ? (
        <Empty title="Todavía no hay propuestas">Cuando termine la carrera que cierra un bloque se arma sola, o pedila con el botón de arriba.</Empty>
      ) : (
        <div className="grid" style={{ gap: 16 }}>
          {q.data.props.map((p) => {
            const [label, cls] = STATUS[p.status] ?? [p.status, ''];
            const race = q.data.races[p.race_id];
            const kind = p.kind ?? 'ia';
            return (
              <section key={p.id} className="panel pad">
                <div className="contract-head">
                  <div>
                    <strong>{KIND[kind] ?? kind}</strong>{' '}
                    {kind === 'ia' && race ? `· ${race.name} · ${p.session === 'sprint' ? 'Sprint' : 'Carrera'} ` : ''}
                    <span className={'tag ' + cls}>{label}</span>
                    {p.summary && <div className="muted" style={{ fontSize: '0.9rem' }}>{p.summary}</div>}
                    <div className="faint" style={{ fontSize: '0.85rem' }}>{fmtDateTime(p.created_at)}{p.created_by_name ? ` · ${p.created_by_name}` : ''}{p.reviewed_by_name ? ` · revisó ${p.reviewed_by_name}` : ''}</div>
                  </div>
                  {p.status === 'pendiente' && (
                    <span className="btn-row">
                      <button type="button" className="btn small" disabled={saver.busy} onClick={() => review(p, 'aprobada')}>Aprobar y aplicar</button>
                      <button type="button" className="btn small ghost" disabled={saver.busy} onClick={() => review(p, 'rechazada')}>Rechazar</button>
                    </span>
                  )}
                </div>

                {kind === 'recalculo' && (
                  <div className="table-scroll">
                    <table className="tower">
                      <thead><tr><th scope="col">Piloto</th><th scope="col" className="num">Hoy</th><th scope="col" className="num">Arranque</th><th scope="col">Bloque 1</th><th scope="col">Bloque 2</th><th scope="col" className="num">Queda</th></tr></thead>
                      <tbody>
                        {[...(p.proposals ?? [])].sort((x, y) => Number(y.final) - Number(x.final)).map((x) => {
                          const diff = Math.round(Number(x.final)) - Number(x.now);
                          return (
                            <tr key={x.driver_id}>
                              <td><strong>{nameOf(x.driver_id)}</strong><AttrDiff from={x.a_now} to={x.a_final} /></td>
                              <td className="num">{x.now}</td>
                              <td className="num">{fmt(x.start)}</td>
                              <td>{x.b1 && <span className={'tag ' + tagOf(Number(x.b1.delta))}>{signed(x.b1.delta)}</span>} <Moves block={x.b1} /></td>
                              <td>{x.b2 && <span className={'tag ' + tagOf(Number(x.b2.delta))}>{signed(x.b2.delta)}</span>} <Moves block={x.b2} /></td>
                              <td className="num"><strong>{Math.round(Number(x.final))}</strong><div className="faint">{fmt(x.final)}</div><span className={'tag ' + tagOf(diff)}>{diff > 0 ? `+${diff}` : diff < 0 ? `−${-diff}` : '='} vs hoy</span></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {kind === 'ajuste' && (
                  <div className="table-scroll">
                    <table className="tower">
                      <thead><tr><th scope="col">Piloto</th><th scope="col" className="num">Antes</th><th scope="col" className="num">Queda</th><th scope="col">Por qué</th></tr></thead>
                      <tbody>
                        {[...(p.proposals ?? [])].sort((x, y) => Number(y.final) - Number(x.final)).map((x) => {
                          const diff = Math.round(Number(x.final)) - Number(x.now);
                          return (
                            <tr key={x.driver_id}>
                              <td><strong>{nameOf(x.driver_id)}</strong><AttrDiff from={x.a_now} to={x.a_final} /></td>
                              <td className="num">{x.now}</td>
                              <td className="num"><strong>{Math.round(Number(x.final))}</strong> <span className={'tag ' + tagOf(diff)}>{diff > 0 ? `+${diff}` : diff < 0 ? `−${-diff}` : '='}</span></td>
                              <td style={{ fontSize: '0.85rem' }}>{x.summary}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {kind === 'bloque' && (
                  <div className="table-scroll">
                    <table className="tower">
                      <thead><tr><th scope="col">Piloto</th><th scope="col" className="num">Ahora</th><th scope="col" className="num">Cambio</th><th scope="col" className="num">Queda</th><th scope="col">Por qué</th></tr></thead>
                      <tbody>
                        {[...(p.proposals ?? [])].sort((x, y) => Number(y.delta) - Number(x.delta)).map((x) => {
                          const d = q.data.drv[x.driver_id];
                          const now = d ? Number(d.rating_exact ?? d.rating) : Number(x.r0);
                          const after = p.status === 'pendiente' ? Math.max(1, Math.min(99, now + Number(x.delta))) : Number(x.r1);
                          return (
                            <tr key={x.driver_id}>
                              <td><strong>{nameOf(x.driver_id)}</strong><AttrDiff from={x.a0} to={x.a1} /></td>
                              <td className="num">{p.status === 'pendiente' ? fmt(now) : fmt(x.r0)}</td>
                              <td className="num"><span className={'tag ' + tagOf(Number(x.delta))}>{signed(x.delta)}</span></td>
                              <td className="num"><strong>{Math.round(after)}</strong><div className="faint">{fmt(after)}</div></td>
                              <td><Moves block={x} /></td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {kind === 'ia' && (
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
                              <td className="num"><span className={'tag ' + tagOf(x.delta)}>{x.delta > 0 ? `+${x.delta}` : x.delta}</span></td>
                              <td className="num"><strong>{nueva}</strong></td>
                              <td>{x.reason}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
