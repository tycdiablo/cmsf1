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
    let q = supabase.from('audit_public').select('*').order('id', { ascending: false }).limit(PAGE);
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

  // ── Descarga del registro como texto (con explicación para leerlo con una IA) ──
  const localInput = (d) => { const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
  const [dlFrom, setDlFrom] = useState(() => localInput(new Date(Date.now() - 24 * 3600 * 1000)));
  const [dlTo, setDlTo] = useState(() => localInput(new Date()));
  const [dlBusy, setDlBusy] = useState(false);
  const [dlError, setDlError] = useState(null);
  const [dlMsg, setDlMsg] = useState(null);

  const download = async () => {
    setDlError(null); setDlMsg(null); setDlBusy(true);
    try {
      const f = new Date(dlFrom), t = new Date(dlTo);
      if (isNaN(f) || isNaN(t)) throw new Error('Fechas inválidas.');
      if (t < f) throw new Error('La fecha "hasta" tiene que ser posterior a la fecha "desde".');
      const CAP = 10000, SZ = 1000, all = [];
      for (let off = 0; ; off += SZ) {
        const { data, error } = await supabase.from('audit_public').select('*')
          .gte('at', f.toISOString()).lte('at', t.toISOString())
          .order('at', { ascending: true }).range(off, off + SZ - 1);
        if (error) throw error;
        all.push(...data);
        if (data.length < SZ || all.length >= CAP) break;
      }
      const cut = (v) => (typeof v === 'string' && v.length > 220 ? v.slice(0, 217) + '…[recortado]' : v);
      const clean = (o) => (o == null ? '∅' : JSON.stringify(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, cut(v)])), null, 1));
      const entrada = (e) => {
        const d = describe(e, base);
        const lines = [`[${e.id}] ${e.at} (${fmtStamp(e.at)}) — ${e.actor_name} — ${e.action} en ${e.table_name}${e.row_id ? ` (registro ${e.row_id})` : ''}`, `  ${d.text}`];
        for (const c of d.changes ?? []) lines.push(`  - ${c}`);
        lines.push(`  antes: ${clean(e.old_data)}`, `  después: ${clean(e.new_data)}`);
        return lines.join('\n');
      };
      const txt = [
        'REGISTRO PÚBLICO DE CAMBIOS — CM\'S F1 (campeonato simulado de Fórmula 1)',
        `Generado: ${new Date().toISOString()} | Rango pedido (hora local del navegador): desde ${dlFrom} hasta ${dlTo}`,
        `Entradas incluidas: ${all.length}${all.length >= CAP ? ' (TOPE ALCANZADO: el rango es enorme y se cortó; achicá el rango si necesitás el resto)' : ''}`,
        '',
        '═══════ QUÉ ES ESTO (LEER PRIMERO) ═══════',
        'Esto es el registro público de cambios de la base de datos del juego. Un trigger de la',
        'base escribe UNA fila por cada INSERT/UPDATE/DELETE en las tablas sensibles, con el autor',
        'y el antes/después completo. Nadie puede editar ni borrar entradas desde la aplicación:',
        'la tabla es append-only (sólo inserta el trigger). Acá sólo salen las entradas públicas.',
        '',
        'CAMPOS DE CADA ENTRADA',
        '- id: número correlativo. at: fecha/hora UTC (ISO 8601); entre paréntesis va la misma hora en formato legible local.',
        '- actor_name / actor_id: quién hizo el cambio (nombre visible; "Sistema" = procesos automáticos). No incluye emails.',
        '- table_name: tabla afectada. row_id: id de la fila. action: INSERT, UPDATE o DELETE.',
        '- old_data / new_data: la fila completa en JSON antes y después (los textos largos van recortados con "[recortado]").',
        '  En UPDATE sin cambios reales no se genera entrada.',
        '',
        'TABLAS CUBIERTAS (entre otras sensibles)',
        'drivers (pilotos, incluye su valoración), teams, season_entries, profiles (cuentas y roles),',
        'races, race_results (resultados oficiales y puntos), historic_standings, points_adjustments',
        '(ajustes de puntos con doble firma: propone un admin y aprueba/rechaza el OTRO), sanctions,',
        'circuits, seasons, settings (reglamento), news, sponsors, team_photos, invites, engines,',
        'catálogo de I+D (rd_catalog), sesiones de simulación (race_sims) y role_changes.',
        'NO está en este archivo, por ser privado de cada equipo: dinero, cobros y contratos de motor,',
        'mejoras e I+D, atributos del auto y estrategias. Tampoco están los mensajes',
        'de chat, detalle vuelta por vuelta de las carreras (tabla privada) ni la semilla de cada',
        'carrera (se publica en la página "Verificar" de cada simulación).',
        '',
        'CONTEXTO PARA ENTENDERLO',
        '- Las carreras se simulan con un motor determinista: antes de largar se publica un hash',
        '  (huella) de semilla+datos; al terminar se publica la semilla y cualquiera puede re-simular',
        '  la carrera y comprobar que el resultado no se tocó (página /verificar).',
        '- Después de cada carrera/sprint puede haber una entrada UPDATE en drivers cambiando la',
        '  "valoración" (rating): es la valoración dinámica automática (o propuesta de IA aprobada',
        '  por un admin). Topes: ±2 por carrera y ±5 en tres carreras seguidas.',
        '- Los puntos de championship se suman de race_results.points; un cambio ahí mueve la tabla.',
        '- Las sanciones y cobros quedan en las tablas sanctions y team_charges (visibles en /sanciones).',
        '',
        'CÓMO AUDITARLO (qué buscar si sospechás una "maña")',
        '1. Cambios en race_results/drivers.points/position fuera del horario de una carrera, o por',
        '   actores que no sean admins o "Sistema".',
        '2. Ediciones directas de "rating" en drivers que no correspondan al cierre de una carrera.',
        '3. DELETEs en cualquier tabla, o INSERTs de resultados/ajustes sin su par de aprobación.',
        '4. Cambios de rol en profiles o en settings (reglamento) sin motivo aparente.',
        '5. Secuencias raras: misma persona propone y aprueba un ajuste (el sistema lo impide:',
        '   debe aprobar el otro admin), o cambios repetidos sobre el mismo piloto en poco tiempo.',
        'La ausencia de una entrada en una tabla NO auditada no prueba nada: cruzá con /verificar',
        '(huella de cada carrera), /sanciones y el historial de valoraciones de cada piloto.',
        '',
        '═══════ ENTRADAS (orden cronológico) ═══════',
        ...(all.length ? all.map(entrada) : ['(sin entradas en este rango)']),
        '',
        '— Fin del registro —',
      ].join('\n\n');
      const blob = new Blob([txt], { type: 'text/plain;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `cmsf1-registro-publico-${fmtStamp(f).replace(/[^\d]/g, '').slice(0, 12)}_a_${fmtStamp(t).replace(/[^\d]/g, '').slice(0, 12)}.txt`;
      a.click();
      URL.revokeObjectURL(a.href);
      setDlMsg(`Se descargaron ${all.length} entradas.`);
    } catch (e) { setDlError(e); } finally { setDlBusy(false); }
  };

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
      <p className="muted" style={{ maxWidth: '68ch' }}>Cada alta, cambio o baja en datos sensibles queda acá con autor y hora. Nadie puede editar ni borrar este registro: lo escribe la base de datos sola. El desarrollo de los autos, las estrategias y las finanzas de los equipos son privados y no aparecen.</p>
      <div className="panel pad" style={{ marginBottom: 12 }}>
        <strong>Descargar el registro entre dos fechas y horas</strong>
        <p className="faint" style={{ margin: '4px 0 8px', fontSize: '0.88rem' }}>Se baja un archivo de texto con las entradas públicas de ese rango, encabezado con una explicación de qué es y cómo leerlo (pensado para pasárselo a una IA y auditarlo).</p>
        <div className="form-row" style={{ alignItems: 'end' }}>
          <div className="field"><label htmlFor="dl-from">Desde</label><input id="dl-from" type="datetime-local" value={dlFrom} onChange={(e) => setDlFrom(e.target.value)} /></div>
          <div className="field"><label htmlFor="dl-to">Hasta</label><input id="dl-to" type="datetime-local" value={dlTo} onChange={(e) => setDlTo(e.target.value)} /></div>
          <button type="button" className="btn small" onClick={download} disabled={dlBusy}>{dlBusy ? 'Armando archivo…' : 'Descargar registro (.txt)'}</button>
        </div>
        <ErrorBox error={dlError} />
        {dlMsg && <p className="muted" style={{ margin: '6px 0 0' }}>{dlMsg}</p>}
      </div>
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
