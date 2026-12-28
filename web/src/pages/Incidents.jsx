import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { INC_COLS, countIncidents } from '../lib/incidents';
import { Loading, ErrorBox, Empty, PageHead, DriverLink, TeamLink } from '../components/ui';

const GROUPS = [['todo', 'Todo'], ['carreras', 'Carreras y sprints'], ['clasificacion', 'Clasificación'], ['practicas', 'Prácticas']];
const SES = { practica1: 'Práctica 1', practica2: 'Práctica 2', practica3: 'Práctica 3', clasificacion: 'Clasificación', clasificacion_sprint: 'Clasificación sprint', sprint: 'Sprint', carrera: 'Carrera' };
const LABEL = { choque: 'Choque', toque: 'Toque', trompo: 'Trompo o error', rotura: 'Rotura', pinchazo: 'Pinchazo', bloqueo: 'Bloqueo' };

/** Choques, toques, trompos, roturas y pinchazos de la temporada en juego, por equipo o por piloto. */
export default function Incidents() {
  const base = useBase(), b = base.data;
  const season = b?.seasons?.find((s) => s.status === 'activa' && s.source === 'cmsf1');
  const [group, setGroup] = useState('todo'), [by, setBy] = useState('equipos'), [sort, setSort] = useState('fuera'), [open, setOpen] = useState(null);
  const q = useQuery(season ? `incidents:${season.id}` : null, () => supabase.rpc('season_incidents', { p_season: season.id }).then(must), [season?.id]);
  const got = useMemo(() => (q.data ? countIncidents(q.data, group, by) : null), [q.data, group, by]);
  const rows = useMemo(() => {
    if (!got || !b) return [];
    // También los que no tienen ninguno: que se vea el cero
    const ids = new Set(countIncidents(q.data, 'todo', by).rows.keys());
    for (const d of b.drivers ?? []) if (d.active && d.team_id) ids.add(by === 'equipos' ? d.team_id : d.id);
    const name = (id) => (by === 'equipos' ? b.team[id]?.name : b.driver[id]?.name) ?? '';
    return [...ids].map((id) => got.rows.get(id) ?? { id, fuera: 0, list: [] }).filter((r) => name(r.id))
      .sort((x, y) => (y[sort] ?? 0) - (x[sort] ?? 0) || y.fuera - x.fuera || name(x.id).localeCompare(name(y.id)));
  }, [got, b, by, sort, q.data]);
  const cols = [['fuera', 'Quedó afuera', 'Veces que no pudo terminar la sesión: choques, roturas y pinchazos sin llegar a boxes'], ...INC_COLS];
  return (
    <>
      <PageHead title="Incidentes">
        <p className="lede">Choques, toques, trompos, roturas y pinchazos de todos los equipos en {season?.name ?? 'esta temporada'}. Tocá un equipo o un piloto para ver cada caso.</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
          <div className="seg" role="group" aria-label="Ver por">
            {[['equipos', 'Equipos'], ['pilotos', 'Pilotos']].map(([k, l]) => <button key={k} aria-pressed={by === k} className={by === k ? 'on' : ''} onClick={() => { setBy(k); setOpen(null); }}>{l}</button>)}
          </div>
          <div className="seg" role="group" aria-label="Sesiones">
            {GROUPS.map(([k, l]) => <button key={k} aria-pressed={group === k} className={group === k ? 'on' : ''} onClick={() => setGroup(k)}>{l}</button>)}
          </div>
        </div>
      </PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <ErrorBox error={base.error || q.error} />
        {b && !season ? <Empty title="No hay una temporada en juego" /> : !got || !b ? <Loading rows={8} /> : (
          <>
            <p className="faint" style={{ marginTop: 0 }}>{got.sessions} {got.sessions === 1 ? 'sesión terminada' : 'sesiones terminadas'}. Tocá el título de una columna para ordenar.</p>
            <div className="table-scroll">
              <table className="tower inc-table">
                <thead><tr><th>{by === 'equipos' ? 'Equipo' : 'Piloto'}</th>
                  {cols.map(([k, l, t]) => <th key={k} aria-sort={sort === k ? 'descending' : undefined}><button className={sort === k ? 'on' : ''} title={t} onClick={() => setSort(k)}>{l}{sort === k ? ' ▼' : ''}</button></th>)}</tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <Fragment key={r.id}>
                      <tr className="inc-row" onClick={(e) => { if (!e.target.closest('a')) setOpen(open === r.id ? null : r.id); }}>
                        <td><span className="inc-who"><button aria-expanded={open === r.id} aria-label="Ver cada caso">{open === r.id ? '▾' : '▸'}</button>{by === 'equipos' ? <TeamLink team={teamIn(b.team[r.id], season.number)} /> : <DriverLink driver={b.driver[r.id]} />}</span></td>
                        {cols.map(([k]) => <td key={k} className={`num ${r[k] ? '' : 'faint'}`}>{k === 'fuera' ? <strong>{r[k]}</strong> : r[k] ?? 0}</td>)}
                      </tr>
                      {open === r.id && <tr><td colSpan={cols.length + 1} className="inc-detail">
                        {!r.list.length ? <p className="faint">Ninguno. Limpio hasta ahora.</p> : <ul>{[...r.list].reverse().map((e, i) => (
                          <li key={i}><span className="tag">{LABEL[e.type]}</span> {e.x} <Link className="faint" to={`/carreras/${e.ses.race}`}>{e.ses.gp}, {SES[e.ses.ses] ?? e.ses.ses}</Link></li>))}</ul>}
                      </td></tr>}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="faint" style={{ fontSize: '0.85rem', marginTop: 14 }}>
              Cada caso cuenta para el equipo donde corría el piloto ese día. Un toque suma para los dos autos, sin importar quién tuvo la culpa. No se cuentan las sesiones anuladas ni los autos que retiró el jefe. Se actualiza al terminar cada sesión.
            </p>
          </>
        )}
      </div>
    </>
  );
}
