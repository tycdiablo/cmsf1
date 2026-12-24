import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { fmtStamp } from '../../lib/format';
import { ErrorBox, Loading } from '../../components/ui';
import { useSaver, Field } from './shared';

function Options() {
  const st = useQuery('settings:opts', async () => supabase.from('settings').select('show_flags, chat_enabled').single().then(must));
  const s = useSaver();
  if (!st.data) return st.error ? <ErrorBox error={st.error} /> : <Loading rows={1} />;
  const toggle = (k) => async (e) => { if (await s.run(() => supabase.from('settings').update({ [k]: e.target.checked }).eq('id', true))) st.reload(); };
  return (
    <section className="panel pad form">
      <h2 className="h3">Opciones del sitio</h2>
      <label className="check"><input type="checkbox" checked={st.data.show_flags} onChange={toggle('show_flags')} /> Mostrar banderas en el calendario</label>
      <label className="check"><input type="checkbox" checked={st.data.chat_enabled} onChange={toggle('chat_enabled')} /> Chat de las sesiones activado</label>
      {s.msg}
    </section>
  );
}

function PastStats({ b }) {
  const [sid, setSid] = useState(null);
  const season = sid ?? b.seasons.filter((x) => x.status === 'historica').at(-1)?.id ?? b.current.id;
  const q = useQuery(`hist:${season}`, async () => {
    const [d, t, ents] = await Promise.all([
      supabase.from('historic_standings').select('*').eq('season_id', season).then(must),
      supabase.from('historic_constructor_standings').select('*').eq('season_id', season).then(must),
      supabase.from('season_entries').select('driver_id, team_id').eq('season_id', season).then(must),
    ]);
    return { d, t, ents };
  }, [season]);
  const [vals, setVals] = useState({});
  const [add, setAdd] = useState({ kind: 'd', id: '' });
  const s = useSaver();
  useEffect(() => { setVals({}); }, [season]);
  if (!q.data) return q.error ? <ErrorBox error={q.error} /> : <Loading rows={2} />;
  const added = (kind) => Object.keys(vals).filter((k) => k[0] === kind).map((k) => Number(k.slice(1))); // filas agregadas a mano, todavía sin guardar
  const rowsD = [...new Set([...q.data.d.map((x) => x.driver_id), ...q.data.ents.map((x) => x.driver_id), ...added('d')])];
  const rowsT = [...new Set([...q.data.t.map((x) => x.team_id), ...q.data.ents.map((x) => x.team_id), ...added('t')])];
  const cur = (kind, id) => vals[`${kind}${id}`] ?? (kind === 'd' ? q.data.d : q.data.t).find((x) => (kind === 'd' ? x.driver_id : x.team_id) === id)?.points ?? '';
  const save = async () => {
    const ok = await s.run(async () => {
      for (const [k, v] of Object.entries(vals)) {
        if (v === '') continue;
        const kind = k[0], id = Number(k.slice(1));
        const table = kind === 'd' ? 'historic_standings' : 'historic_constructor_standings';
        const col = kind === 'd' ? 'driver_id' : 'team_id';
        const exists = (kind === 'd' ? q.data.d : q.data.t).some((x) => x[col] === id);
        const r = exists ? await supabase.from(table).update({ points: Number(v) }).eq('season_id', season).eq(col, id) : await supabase.from(table).insert({ season_id: season, [col]: id, points: Number(v) });
        if (r.error) throw r.error;
      }
    }, 'Totales guardados. Cada cambio queda en el registro público.');
    if (ok) setVals({}); // si algo falló, lo escrito queda en pantalla
    q.reload();
  };
  const addRow = () => { if (!add.id) return; const k = `${add.kind}${add.id}`; if (!(add.kind === 'd' ? rowsD : rowsT).includes(Number(add.id))) setVals({ ...vals, [k]: 0 }); setAdd({ ...add, id: '' }); };
  return (
    <section className="panel pad form">
      <h2 className="h3">Estadísticas de temporadas pasadas</h2>
      <p className="muted" style={{ margin: 0 }}>Corregí o cargá los puntos oficiales de una temporada anterior.</p>
      <select className="inline" value={season} onChange={(e) => setSid(Number(e.target.value))} aria-label="Temporada">{b.seasons.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
      <div className="grid two">
        {[['d', 'Pilotos', rowsD, (id) => b.driver[id]?.name], ['t', 'Constructores', rowsT, (id) => b.team[id]?.name]].map(([kind, title, rows, nameOf]) => (
          <div key={kind}><h3 className="h3">{title}</h3>
            <div className="list-admin">{rows.filter((id) => nameOf(id)).sort((x, y) => Number(cur(kind, y) || 0) - Number(cur(kind, x) || 0)).map((id) => (
              <div key={id}><span>{nameOf(id)}</span><input type="number" step="0.5" aria-label={`Puntos de ${nameOf(id)}`} value={cur(kind, id)} onChange={(e) => setVals({ ...vals, [`${kind}${id}`]: e.target.value })} style={{ width: 90 }} /></div>
            ))}</div>
          </div>
        ))}
      </div>
      <div className="btn-row" style={{ alignItems: 'center' }}>
        <select className="inline" value={add.kind} onChange={(e) => setAdd({ kind: e.target.value, id: '' })} aria-label="Tipo"><option value="d">Piloto</option><option value="t">Equipo</option></select>
        <select className="inline" value={add.id} onChange={(e) => setAdd({ ...add, id: e.target.value })} aria-label="Agregar fila"><option value="">Agregar fila…</option>{(add.kind === 'd' ? b.drivers : b.teams).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <button type="button" className="btn small dark" onClick={addRow}>Agregar</button>
        <button type="button" className="btn" onClick={save} disabled={s.busy || !Object.keys(vals).length}>Guardar totales</button>
      </div>
      {s.msg}
    </section>
  );
}

function Names({ b }) {
  const [f, setF] = useState({ kind: 'team', id: '', name: '', seasons: '' });
  const s = useSaver();
  const list = f.kind === 'team' ? b.teams : b.drivers;
  const ent = list.find((x) => String(x.id) === f.id);
  const table = f.kind === 'team' ? 'teams' : 'drivers';
  const add = async (e) => {
    e.preventDefault();
    const seasons = f.seasons.split(/[,\s]+/).filter(Boolean).map(Number);
    if (!seasons.length || seasons.some((n) => !Number.isFinite(n))) { s.setMsg({ err: true, t: 'Poné los números de temporada separados por coma (ej. 1, 2).' }); return; }
    if (await s.run(() => supabase.from(table).update({ aliases: [...(ent.aliases ?? []), { name: f.name.trim(), seasons }] }).eq('id', ent.id), 'Nombre anterior guardado.')) { setF({ ...f, name: '', seasons: '' }); b.reload?.(); }
  };
  const drop = async (i) => { if (await s.run(() => supabase.from(table).update({ aliases: ent.aliases.filter((_, j) => j !== i) }).eq('id', ent.id), 'Quitado.')) b.reload?.(); };
  return (
    <form className="panel pad form" onSubmit={add}>
      <h2 className="h3">Cambio de nombre (equipos y pilotos)</h2>
      <p className="muted" style={{ margin: 0 }}>Indicá cómo se llamaba en ciertas temporadas: en esas tablas se muestra el nombre de la época.</p>
      <div className="form-row">
        <Field id="nk" label="Tipo"><select id="nk" value={f.kind} onChange={(e) => setF({ kind: e.target.value, id: '', name: '', seasons: '' })}><option value="team">Equipo</option><option value="driver">Piloto</option></select></Field>
        <Field id="ni2" label="Quién"><select id="ni2" required value={f.id} onChange={(e) => setF({ ...f, id: e.target.value })}><option value="">Elegí…</option>{list.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      </div>
      <div className="form-row">
        <Field id="nn" label="Nombre que tenía"><input id="nn" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field id="ns2" label="Temporadas (números)"><input id="ns2" required value={f.seasons} onChange={(e) => setF({ ...f, seasons: e.target.value })} placeholder="1, 2" /></Field>
      </div>
      <div className="btn-row"><button className="btn" disabled={s.busy || !ent}>Guardar nombre anterior</button></div>
      {ent && (ent.aliases ?? []).length > 0 && <div className="list-admin">{ent.aliases.map((a, i) => <div key={i}><span>{a.name} <span className="faint">· T{(a.seasons ?? []).join(', T')}</span></span><button type="button" className="btn small ghost" onClick={() => drop(i)}>Quitar</button></div>)}</div>}
      {s.msg}
    </form>
  );
}

function Merge({ b }) {
  const [f, setF] = useState({ from: '', into: '' });
  const s = useSaver();
  const go = async (e) => {
    e.preventDefault();
    const a = b.team[f.from], c = b.team[f.into];
    if (!confirm(`Fusionar ${a.name} dentro de ${c.name}?\nTodo el historial de ${a.name} pasa a ${c.name} (que conserva ${a.name} como nombre de esas temporadas). No se puede deshacer fácilmente.`)) return;
    if (await s.run(() => supabase.rpc('merge_teams', { p_from: Number(f.from), p_into: Number(f.into) }), 'Equipos fusionados.')) { setF({ from: '', into: '' }); b.reload?.(); }
  };
  return (
    <form className="panel pad form" onSubmit={go}>
      <h2 className="h3">Fusionar equipos (cambio de branding)</h2>
      <p className="muted" style={{ margin: 0 }}>El equipo viejo desaparece de las listas y su historia (resultados, pilotos, puntos) pasa al nuevo, que muestra el nombre y logo viejos en esas temporadas.</p>
      <div className="form-row">
        <Field id="mf" label="Equipo viejo (se fusiona)"><select id="mf" required value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })}><option value="">Elegí…</option>{b.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
        <Field id="mi" label="Equipo nuevo (se queda)"><select id="mi" required value={f.into} onChange={(e) => setF({ ...f, into: e.target.value })}><option value="">Elegí…</option>{b.teams.filter((t) => String(t.id) !== f.from).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
      </div>
      <div className="btn-row"><button className="btn" disabled={s.busy}>Fusionar</button></div>
      {s.msg}
    </form>
  );
}

const ROLES = ['piloto', 'jefe', 'piloto y jefe', 'ninguno'];
function RoleChanges({ b }) {
  const q = useQuery('rolechanges', async () => supabase.from('role_changes').select('*').order('at', { ascending: false }).limit(40).then(must));
  const [f, setF] = useState({ driver_id: '', person_name: '', team_id: '', from_role: 'piloto', to_role: 'jefe', note: '' });
  const s = useSaver();
  if (!q.data) return q.error ? <ErrorBox error={q.error} /> : <Loading rows={2} />;
  const save = async (e) => {
    e.preventDefault();
    const d = b.driver[f.driver_id];
    const row = { driver_id: d?.id ?? null, person_name: d?.name ?? f.person_name.trim(), team_id: f.team_id ? Number(f.team_id) : null, from_role: f.from_role, to_role: f.to_role, note: f.note || null };
    if (!row.person_name) { s.setMsg({ err: true, t: 'Elegí un piloto o escribí un nombre.' }); return; }
    if (await s.run(() => supabase.from('role_changes').insert(row), 'Cambio registrado.')) { setF({ ...f, driver_id: '', person_name: '', note: '' }); q.reload(); }
  };
  return (
    <form className="panel pad form" onSubmit={save}>
      <h2 className="h3">Cambios de rol: piloto ↔ jefe de equipo</h2>
      <div className="form-row">
        <Field id="rd" label="Piloto"><select id="rd" value={f.driver_id} onChange={(e) => setF({ ...f, driver_id: e.target.value })}><option value="">Otra persona…</option>{b.drivers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        {!f.driver_id && <Field id="rn" label="Nombre"><input id="rn" value={f.person_name} onChange={(e) => setF({ ...f, person_name: e.target.value })} /></Field>}
        <Field id="rt" label="Equipo"><select id="rt" value={f.team_id} onChange={(e) => setF({ ...f, team_id: e.target.value })}><option value="">—</option>{b.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
      </div>
      <div className="form-row">
        <Field id="rf" label="Era"><select id="rf" value={f.from_role} onChange={(e) => setF({ ...f, from_role: e.target.value })}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></Field>
        <Field id="rto" label="Pasa a ser"><select id="rto" value={f.to_role} onChange={(e) => setF({ ...f, to_role: e.target.value })}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></Field>
      </div>
      <Field id="rno" label="Nota (opcional)"><input id="rno" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <div className="btn-row"><button className="btn" disabled={s.busy}>Registrar</button></div>
      {s.msg}
      <div className="list-admin">{q.data.map((r) => <div key={r.id}><span><strong>{r.person_name}</strong>: {r.from_role} → {r.to_role}{r.team_id ? ` · ${b.team[r.team_id]?.name ?? ''}` : ''} <span className="faint">· {fmtStamp(r.at)}</span></span>
        <button type="button" className="btn small ghost" onClick={async () => { if (await s.run(() => supabase.from('role_changes').delete().eq('id', r.id), 'Borrado.')) q.reload(); }}>Borrar</button></div>)}</div>
    </form>
  );
}

export default function HistoryAdmin() {
  const base = useBase();
  if (!base.data) return base.error ? <ErrorBox error={base.error} /> : <Loading />;
  const b = { ...base.data, reload: base.reload };
  return <div className="grid"><Options /><PastStats b={b} /><Names b={b} /><Merge b={b} /><RoleChanges b={b} /></div>;
}
