import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useBase, useRaces } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { fmtDateTime, statusLabel } from '../../lib/format';
import { Loading } from '../../components/ui';
import { useSaver, Field, clean } from './shared';
import DangerDelete from './DangerDelete';

// Los inputs datetime-local se interpretan SIEMPRE en hora argentina (UTC-3).
const toArgInput = (iso) => {
  if (!iso) return '';
  const d = new Date(new Date(iso).getTime() - 3 * 3600000);
  return d.toISOString().slice(0, 16);
};
const fromArgInput = (v) => (v ? new Date(`${v}:00-03:00`).toISOString() : null);

export default function RacesAdmin() {
  const base = useBase();
  const [sid, setSid] = useState(null);
  const b = base.data;
  const season = sid ?? b?.current?.id;
  const races = useRaces(season);
  const [edit, setEdit] = useState(null);
  const [danger, setDanger] = useState(null); // { kind, id }
  const st = useQuery('settings', async () => supabase.from('settings').select('*').single().then(must));
  const settings = st.data;
  const s = useSaver();
  if (!b || !races.data) return <Loading />;
  const set = (k) => (e) => setEdit({ ...edit, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const isHist = b.season[season]?.source === 'fgc';

  const pickCircuit = (e) => {
    const c = b.circuit[e.target.value];
    const pct = settings?.race_distance_pct ?? 28;
    setEdit({ ...edit, circuit_id: e.target.value, name: edit.name || (c ? `GP de ${c.country ?? c.name}` : ''), laps: c?.laps ? Math.max(5, Math.round((c.laps * pct) / 100)) : edit.laps });
  };

  const save = async (e) => {
    e.preventDefault();
    const row = clean({
      season_id: season, round: Number(edit.round), name: edit.name.trim(), circuit_id: edit.circuit_id ? Number(edit.circuit_id) : null,
      starts_at: fromArgInput(edit.starts_at), sprint_at: edit.sprint ? fromArgInput(edit.sprint_at) : null,
      laps: edit.laps ? Number(edit.laps) : null, sprint: !!edit.sprint, status: edit.status, notes: edit.notes,
    });
    const ok = edit.id ? await s.run(() => supabase.from('races').update(row).eq('id', edit.id)) : await s.run(() => supabase.from('races').insert(row));
    if (ok) { setEdit(null); races.reload(); }
  };
  const del = (r) => setDanger({ kind: 'race', id: r.id });
  const next = (races.data.at(-1)?.round ?? 0) + 1;

  return (
    <div className="grid side">
      <div className="grid">
        <div className="btn-row" style={{ alignItems: 'center' }}>
          <select className="inline" value={season} onChange={(e) => { setSid(Number(e.target.value)); setEdit(null); }} aria-label="Temporada">
            {b.seasons.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          {!isHist && <button className="btn" onClick={() => setEdit({ round: next, name: '', circuit_id: '', starts_at: '', laps: '', sprint: false, status: 'programada' })}>Agregar carrera</button>}
          {!isHist && races.data.length > 0 && <button className="btn ghost small" onClick={() => setDanger({ kind: 'clear', id: season })}>Vaciar temporada</button>}
          <button className="btn ghost small" onClick={() => setDanger({ kind: 'season', id: season })}>Borrar temporada</button>
        </div>
        {isHist && <p className="muted">Temporada importada: el calendario no se edita desde acá.</p>}
        {s.msg}
        {danger && <DangerDelete kind={danger.kind} id={danger.id} onClose={() => setDanger(null)}
          onDone={() => { const wasSeason = danger.kind === 'season'; setDanger(null); if (wasSeason) { setSid(null); base.reload?.(); } races.reload(); }} />}
        <div className="list-admin">
          {races.data.map((r) => (
            <div key={r.id}>
              <span><strong>R{r.round} · {r.name}</strong> {r.sprint && <span className="tag red">Sprint</span>} <span className={'status ' + r.status}>{statusLabel[r.status]}</span>
                <span className="faint" style={{ display: 'block', fontSize: '0.85rem' }}>{b.circuit[r.circuit_id]?.name ?? 'Sin circuito'} · {isHist ? 'importada' : fmtDateTime(r.starts_at)}{r.laps ? ` · ${r.laps} vueltas` : ''}</span>
              </span>
              {!isHist && (
                <span className="btn-row">
                  <button className="btn small dark" onClick={() => setEdit({ ...r, starts_at: toArgInput(r.starts_at), sprint_at: toArgInput(r.sprint_at), circuit_id: r.circuit_id ?? '', laps: r.laps ?? '', notes: r.notes ?? '' })}>Editar</button>
                  <button className="btn small ghost" onClick={() => del(r)}>Borrar</button>
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
      {edit && (
        <form className="panel pad form" onSubmit={save}>
          <h2 className="h3">{edit.id ? `Editar ${edit.name}` : 'Nueva carrera'}</h2>
          <div className="form-row">
            <Field id="rr" label="Ronda"><input id="rr" type="number" min="1" required value={edit.round} onChange={set('round')} /></Field>
            <Field id="rl" label="Vueltas a simular" hint={`Por defecto ${settings?.race_distance_pct ?? 28}% de las reales.`}><input id="rl" type="number" min="1" value={edit.laps} onChange={set('laps')} /></Field>
          </div>
          <Field id="rc" label="Circuito">
            <select id="rc" value={edit.circuit_id} onChange={pickCircuit}>
              <option value="">A confirmar</option>
              {b.circuits.map((c) => <option key={c.id} value={c.id}>{c.name}{c.country ? ` (${c.country})` : ''}</option>)}
            </select>
          </Field>
          <Field id="rn" label="Nombre del GP"><input id="rn" required value={edit.name} onChange={set('name')} /></Field>
          <Field id="rs" label="Largada (hora Argentina)"><input id="rs" type="datetime-local" value={edit.starts_at} onChange={set('starts_at')} /></Field>
          <label className="check"><input type="checkbox" checked={!!edit.sprint} onChange={set('sprint')} /> Fin de semana con sprint</label>
          {edit.sprint && <Field id="rsp" label="Sprint (hora Argentina)"><input id="rsp" type="datetime-local" value={edit.sprint_at ?? ''} onChange={set('sprint_at')} /></Field>}
          <Field id="rst" label="Estado">
            <select id="rst" value={edit.status} onChange={set('status')}>
              <option value="programada">Programada</option>
              <option value="cancelada">Cancelada</option>
            </select>
          </Field>
          <div className="btn-row"><button className="btn" disabled={s.busy}>Guardar</button><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Cancelar</button></div>
        </form>
      )}
    </div>
  );
}
