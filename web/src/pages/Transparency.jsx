import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useBase, fetchAdjustments } from '../lib/data';
import { useQuery } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtStamp, fmtPts } from '../lib/format';
import { describe } from '../lib/audit';
import { Loading, ErrorBox, Empty, PageHead } from '../components/ui';
import SeasonPicker, { useSeasonParam } from '../components/SeasonPicker';

const TABLES = [
  ['', 'Todo'], ['points_adjustments', 'Ajustes de puntos'], ['drivers', 'Pilotos'], ['teams', 'Equipos'], ['races', 'Carreras'],
  ['race_results', 'Resultados'], ['settings', 'Reglamento'], ['news', 'Noticias'], ['profiles', 'Cuentas'], ['invites', 'Invitaciones'],
];
const PAGE = 40;

function AuditLog({ base }) {
  const [table, setTable] = useState('');
  const [rows, setRows] = useState([]);
  const [done, setDone] = useState(false);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = async (reset) => {
    setLoading(true);
    let q = supabase.from('audit_log').select('*').order('id', { ascending: false }).limit(PAGE);
    if (table) q = q.eq('table_name', table);
    const last = reset ? null : rows[rows.length - 1];
    if (last) q = q.lt('id', last.id);
    const { data, error: err } = await q;
    setLoading(false);
    if (err) { setError(err); return; }
    setRows(reset ? data : [...rows, ...data]);
    setDone(data.length < PAGE);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(true); }, [table]);

  return (
    <section className="section" aria-labelledby="reg">
      <div className="section-head">
        <h2 id="reg" className="display h2">Registro de cambios</h2>
        <label><span className="sr-only">Filtrar</span>
          <select className="inline" value={table} onChange={(e) => setTable(e.target.value)}>
            {TABLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
      </div>
      <p className="muted" style={{ maxWidth: '68ch' }}>Cada alta, cambio o baja en datos sensibles queda acá con autor y hora. Nadie puede editar ni borrar este registro: lo escribe la base de datos sola.</p>
      <ErrorBox error={error} />
      <ul className="log">
        {rows.map((e) => {
          const d = describe(e, base);
          return (
            <li key={e.id}>
              <time dateTime={e.at}>{fmtStamp(e.at)}</time>
              <div className="what">
                <span>{d.text}</span>
                {d.changes?.length > 0 && <ul style={{ margin: '4px 0 0', paddingLeft: 18, color: 'var(--muted)' }}>{d.changes.map((c, i) => <li key={i} style={{ display: 'list-item', border: 0, padding: 0 }}>{c}</li>)}</ul>}
                <details><summary>Datos crudos</summary><pre>{JSON.stringify({ antes: e.old_data, despues: e.new_data }, null, 1)}</pre></details>
              </div>
            </li>
          );
        })}
      </ul>
      {loading && <Loading rows={3} />}
      {!done && !loading && <button className="btn ghost" style={{ marginTop: 16 }} onClick={() => load(false)}>Cargar más</button>}
    </section>
  );
}

export default function Transparency() {
  const base = useBase();
  const [sid, setSid] = useSeasonParam(base.data);
  const adj = useQuery(sid ? `adj:${sid}` : null, () => fetchAdjustments(sid), [sid]);
  const b = base.data;

  return (
    <>
      <PageHead title="Transparencia">
        <p className="lede">Cómo se controla que nadie toque nada: ajustes con doble firma, registro inmodificable y carreras verificables.</p>
        <div className="btn-row" style={{ marginTop: 12 }}><Link className="btn small" to="/verificar">Verificar una carrera</Link></div>
      </PageHead>
      <div className="wrap" style={{ paddingTop: 8 }}>
        <section className="section" id="ajustes" aria-labelledby="aj">
          <div className="section-head"><h2 id="aj" className="display h2">Ajustes de puntos</h2>{b && <SeasonPicker base={b} value={sid} onChange={setSid} />}</div>
          <p className="muted" style={{ maxWidth: '68ch' }}>Un admin propone con motivo obligatorio y sólo el otro admin puede aprobar o rechazar. Los ajustes no se editan: si hace falta corregir, se propone uno nuevo.</p>
          <ErrorBox error={adj.error} />
          {!adj.data || !b ? <Loading rows={2} /> : !adj.data.length ? <Empty title="Sin ajustes en esta temporada" /> : (
            <div className="grid">
              {adj.data.map((a) => (
                <div key={a.id} id={`ajuste-${a.id}`} className={'adj ' + a.status}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                    <strong>{b.driver[a.driver_id]?.name ?? b.team[a.team_id]?.name}</strong>
                    <span className="delta tnum" style={{ color: a.delta < 0 ? 'var(--red-ink)' : 'var(--ok)' }}>{a.delta > 0 ? '+' : ''}{fmtPts(a.delta)} pts</span>
                  </div>
                  <p style={{ margin: '6px 0' }}>{a.reason}</p>
                  <p className="faint" style={{ margin: 0, fontSize: '0.88rem' }}>
                    Propuso {a.proposed_by_name} el {fmtStamp(a.proposed_at)}.{' '}
                    {a.status === 'pendiente' ? 'Esperando revisión del otro admin.' : `${a.status === 'aprobado' ? 'Aprobó' : 'Rechazó'} ${a.reviewed_by_name} el ${fmtStamp(a.reviewed_at)}${a.review_note ? `: “${a.review_note}”` : '.'}`}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
        {b && <AuditLog base={b} />}
      </div>
    </>
  );
}
