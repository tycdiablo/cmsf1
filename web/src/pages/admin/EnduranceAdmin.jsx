import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { useEnduroRaces, useEntries } from '../../lib/enduro';
import { CIRCUITS, CLASSES, lapText } from '../../sim/endurance';
import { Loading, ErrorBox } from '../../components/ui';
import { useSaver } from './shared';
import '../../enduro.css';

const toLocal = (iso) => (iso ? new Date(new Date(iso).getTime() - 3 * 3600000).toISOString().slice(0, 16) : ''); // hora de Argentina
const toIso = (v) => (v ? `${v}:00-03:00` : '');
const parseLap = (t) => { const s = String(t ?? '').trim().replace(',', '.'); if (!s) return null; const m = s.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/); return m ? Number(m[1] ?? 0) * 60 + Number(m[2]) : NaN; };
const EMPTY = { num: '', team: '', cls: 'GT3', car: '', color: '#e10600', team_id: '', drivers: [{}, {}, {}, {}], pace: 0, rel: 1 };

function RaceForm({ race, saver }) {
  const C = CIRCUITS[race.circuit], locked = !['programada', 'cancelada'].includes(race.status);
  const [f, setF] = useState(null);
  useEffect(() => { setF({ name: race.name, starts_at: toLocal(race.starts_at), hours: String(race.hours), rain: race.rain ?? '', notes: race.notes ?? '', hidden: race.hidden, over: Object.fromEntries(Object.keys(CLASSES).map((k) => [k, { lap: race.over?.[k]?.lap ? lapText(race.over[k].lap) : '', tank: race.over?.[k]?.tank ?? '' }])) }); }, [race.id, race.status]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!f) return null;
  const set = (x) => setF({ ...f, ...x }), setO = (k, x) => set({ over: { ...f.over, [k]: { ...f.over[k], ...x } } });
  const save = () => saver.run(async () => {
    const over = {};
    for (const [k, o] of Object.entries(f.over)) { const lap = parseLap(o.lap); if (Number.isNaN(lap) || (lap && (lap < C.lap[k] * 0.6 || lap > C.lap[k] * 2))) throw new Error(`El tiempo de ${CLASSES[k].name} no es válido. Escribilo como ${lapText(C.lap[k])}.`); const tank = Number(o.tank) || null; if (tank && (tank < 2 || tank > 80)) throw new Error('Las vueltas por tanque van de 2 a 80.'); if (lap || tank) over[k] = { ...(lap && { lap }), ...(tank && { tank }) }; }
    return supabase.rpc('endurance_save_race', { p: { id: race.id, name: f.name, starts_at: toIso(f.starts_at), hours: String(f.hours).replace(',', '.'), rain: String(f.rain), notes: f.notes, hidden: f.hidden, over } });
  });
  return (
    <section className="panel pad"><h3 className="h3">Datos de la carrera</h3>{locked && <p className="muted">Ya largó: sólo se puede cambiar el nombre, las notas y si está oculta.</p>}
      <div className="en-form" style={{ marginTop: 12 }}>
        <label>Nombre<input value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
        <label>Largada (hora de Argentina)<input type="datetime-local" value={f.starts_at} disabled={locked} onChange={(e) => set({ starts_at: e.target.value })} /></label>
        <label>Duración en horas<input inputMode="decimal" value={f.hours} disabled={locked} onChange={(e) => set({ hours: e.target.value })} /></label>
        <label>Chance de lluvia (%)<input inputMode="numeric" placeholder={`${C.rain} (la del circuito)`} value={f.rain} disabled={locked} onChange={(e) => set({ rain: e.target.value })} /></label>
        <label className="wide">Notas para la página<textarea rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} /></label>
        <label className="ck"><input type="checkbox" checked={f.hidden} onChange={(e) => set({ hidden: e.target.checked })} />Oculta (sólo la ven los admins)</label>
      </div>
      <h4 style={{ margin: '18px 0 6px' }}>Ritmo por categoría</h4><p className="muted" style={{ margin: 0 }}>Vacío = el tiempo estimado que se ve en gris.</p>
      <div className="table-scroll"><table className="sessions-table"><thead><tr><th>Categoría</th><th>Vuelta de carrera</th><th>Vueltas por tanque</th></tr></thead><tbody>{Object.keys(CLASSES).map((k) => <tr key={k}><td>{CLASSES[k].name}</td><td><input aria-label={`Vuelta de ${CLASSES[k].name}`} placeholder={lapText(C.lap[k])} value={f.over[k].lap} disabled={locked} onChange={(e) => setO(k, { lap: e.target.value })} /></td><td><input aria-label={`Vueltas por tanque de ${CLASSES[k].name}`} inputMode="numeric" placeholder={String(C.tank[k])} value={f.over[k].tank} disabled={locked} onChange={(e) => setO(k, { tank: e.target.value })} /></td></tr>)}</tbody></table></div>
      <div className="btn-row" style={{ marginTop: 14 }}><button className="btn small" disabled={saver.busy} onClick={save}>Guardar carrera</button><Link className="btn small ghost" to={`/resistencia/${race.slug}`}>Ver en la página</Link>{['programada', 'en_vivo'].includes(race.status) && <button className="btn small ghost" disabled={saver.busy} onClick={() => window.confirm(`¿Cancelar ${race.name}?`) && saver.run(() => supabase.rpc('endurance_save_race', { p: { id: race.id, status: 'cancelada' } }), 'Carrera cancelada.')}>Cancelar la carrera</button>}</div>
    </section>
  );
}

function EntryForm({ race, start, saver, base, onDone }) {
  const [f, setF] = useState(() => ({ ...EMPTY, ...start, team_id: start?.team_id ?? '', car: start?.car ?? '', drivers: [...(start?.drivers ?? []), ...EMPTY.drivers].slice(0, Math.max(4, Math.min(6, (start?.drivers?.length ?? 0) + 1))) }));
  const set = (x) => setF({ ...f, ...x }), setD = (i, x) => set({ drivers: f.drivers.map((d, j) => (j === i ? { ...d, ...x } : d)) });
  const save = async () => { const num = (x) => Number(String(x).replace(',', '.')); const ok = await saver.run(() => supabase.rpc('endurance_save_entry', { p: { ...f, race_id: race.id, team_id: String(f.team_id ?? ''), pace: num(f.pace), rel: num(f.rel), drivers: f.drivers.filter((d) => d.n?.trim()).map((d) => ({ n: d.n, r: Number(d.r) || 80, ...(d.id && { id: d.id }) })) } }), 'Auto guardado.'); if (ok) onDone(); };
  return (
    <section className="panel pad"><h3 className="h3">{start?.id ? `Editar #${start.num}` : 'Auto nuevo'}</h3>
      <div className="en-form" style={{ marginTop: 12 }}>
        <label>Número<input inputMode="numeric" value={f.num} onChange={(e) => set({ num: e.target.value })} /></label>
        <label>Equipo<input value={f.team} maxLength={40} onChange={(e) => set({ team: e.target.value })} /></label>
        <label>Categoría<select value={f.cls} onChange={(e) => set({ cls: e.target.value })}>{Object.keys(CLASSES).map((k) => <option key={k} value={k}>{CLASSES[k].name}</option>)}</select></label>
        <label>Auto (modelo)<input value={f.car} maxLength={60} placeholder="Porsche 963" onChange={(e) => set({ car: e.target.value })} /></label>
        <label>Color<input type="color" value={f.color} style={{ height: 40, padding: 3 }} onChange={(e) => set({ color: e.target.value })} /></label>
        <label>Lo maneja el jefe de<select value={f.team_id ?? ''} onChange={(e) => set({ team_id: e.target.value })}><option value="">Nadie: se usa el código</option>{base.teams.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label>Ritmo (% más rápido que su categoría)<input inputMode="decimal" value={f.pace} onChange={(e) => set({ pace: e.target.value })} /></label>
        <label>Confiabilidad (1 = normal, 2 = rompe la mitad)<input inputMode="decimal" value={f.rel} onChange={(e) => set({ rel: e.target.value })} /></label>
      </div>
      <h4 style={{ margin: '18px 0 6px' }}>Pilotos (de 2 a 6) y valoración</h4>
      <div style={{ display: 'grid', gap: 8 }}>{f.drivers.map((d, i) => <div key={i} className="en-drv"><select aria-label={`Piloto ${i + 1} de la liga`} value={d.id ?? ''} onChange={(e) => { const x = base.driver[e.target.value]; setD(i, x ? { id: x.id, n: x.name, r: x.rating ?? 80 } : { id: undefined }); }}><option value="">Otro (escribir el nombre)</option>{base.drivers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select><input aria-label={`Nombre del piloto ${i + 1}`} placeholder={`Piloto ${i + 1}`} value={d.n ?? ''} onChange={(e) => setD(i, { n: e.target.value })} /><input aria-label={`Valoración del piloto ${i + 1}`} inputMode="numeric" placeholder="80" value={d.r ?? ''} onChange={(e) => setD(i, { r: e.target.value })} /></div>)}</div>
      {f.drivers.length < 6 && <button className="btn small ghost" style={{ marginTop: 8 }} onClick={() => set({ drivers: [...f.drivers, {}] })}>Sumar piloto</button>}
      <div className="btn-row" style={{ marginTop: 14 }}><button className="btn small" disabled={saver.busy || f.num === '' || f.team.trim().length < 2} onClick={save}>Guardar auto</button><button className="btn small ghost" onClick={onDone}>Cerrar</button></div>
    </section>
  );
}

export default function EnduranceAdmin() {
  const races = useEnduroRaces(), base = useBase(), saver = useSaver(), [id, setId] = useState(null), [edit, setEdit] = useState(null), [cls, setCls] = useState('GT3'), [from, setFrom] = useState('');
  const race = races.data?.find((r) => r.id === id) ?? races.data?.[0], en = useEntries(race?.id);
  const priv = useQuery(race ? `enduro:admin:${race.id}` : null, () => supabase.rpc('endurance_admin', { p_race: race.id }).then(must), [en.data]);
  if (races.error || base.error) return <ErrorBox error={races.error ?? base.error} />;
  if (!races.data || !base.data) return <Loading />;
  const b = base.data, list = en.data ?? [], open = race?.status === 'programada', P = priv.data?.entries ?? {};
  const refresh = () => { races.reload(); en.reload(); priv.reload(); };
  const wrap = { ...saver, run: async (...a) => { const r = await saver.run(...a); if (r) refresh(); return r; } };
  const add = (rows, ok) => wrap.run(async () => { for (const p of rows) { const { error } = await supabase.rpc('endurance_save_entry', { p: { ...p, race_id: race.id } }); if (error) throw error; } return { data: true }; }, ok);
  const league = () => { const used = new Set(list.map((e) => e.num)), has = new Set(list.map((e) => e.team_id)); let n = 0; const num = () => { do n++; while (used.has(n)); used.add(n); return n; };
    return add(b.teams.filter((t) => t.active && !has.has(t.id)).map((t) => { const ds = b.drivers.filter((d) => d.team_id === t.id && d.active); const want = ds[0]?.number; const k = want != null && !used.has(want) ? (used.add(want), want) : num(); return { num: k, team: t.name.slice(0, 40), cls, color: t.color_primary, team_id: String(t.id), drivers: ds.slice(0, 4).map((d) => ({ id: d.id, n: d.name, r: d.rating ?? 80 })) }; }), 'Equipos cargados. Revisá pilotos y números.'); };
  const copy = async () => { const src = await supabase.from('endurance_entries').select('*').eq('race_id', Number(from)); if (src.error) return; const used = new Set(list.map((e) => e.num)); add(src.data.filter((e) => !used.has(e.num)).map(({ id: _i, race_id: _r, ...e }) => ({ ...e, car: e.car ?? '', team_id: String(e.team_id ?? '') })), 'Autos copiados.'); };
  const create = () => { const s = new Date(Date.now() + 12 * 60000).toISOString(); return wrap.run(() => supabase.rpc('endurance_save_race', { p: { slug: `prueba-${Date.now().toString(36)}`, circuit: race?.circuit ?? 'daytona', name: `Prueba en ${CIRCUITS[race?.circuit ?? 'daytona'].name}`, starts_at: s, hours: '0.5', hidden: true } }), 'Prueba creada: oculta, dura media hora y larga en 12 minutos. Elegila arriba y cargale autos.'); };
  return (
    <section className="en-admin"><h2 className="h2" style={{ margin: 0 }}>Resistencia</h2>
      <p className="muted" style={{ margin: 0 }}>Campeonato aparte: no toca puntos, plata ni valoraciones de la F1. La carrera larga sola a la hora cargada si hay autos anotados.</p>
      <div className="btn-row" style={{ alignItems: 'end' }}><label style={{ flex: '1 1 240px' }}>Carrera<select value={race?.id ?? ''} onChange={(e) => { setId(Number(e.target.value)); setEdit(null); }}>{races.data.map((r) => <option key={r.id} value={r.id}>{r.name}{r.hidden ? ' (oculta)' : ''} · {r.status.replace('_', ' ')}</option>)}</select></label><button className="btn small ghost" disabled={saver.busy} onClick={create}>Crear prueba oculta</button></div>
      {saver.msg}
      {priv.data?.err && <div className="msg err">El motor avisó: {priv.data.err}</div>}
      {race && <RaceForm key={race.id} race={race} saver={wrap} />}
      {race && edit && <EntryForm key={edit.id ?? 'nuevo'} race={race} start={edit} saver={wrap} base={b} onDone={() => setEdit(null)} />}
      {race && <section className="panel pad"><h3 className="h3">Autos anotados ({list.length})</h3>
        <p className="muted">El código sirve para que alguien que no es jefe de un equipo maneje ese auto: lo carga en la página de la carrera.</p>
        {open && <div className="btn-row" style={{ alignItems: 'end' }}><button className="btn small" onClick={() => setEdit({})}>Agregar auto</button><label>Categoría<select value={cls} onChange={(e) => setCls(e.target.value)}>{Object.keys(CLASSES).map((k) => <option key={k} value={k}>{CLASSES[k].name}</option>)}</select></label><button className="btn small ghost" disabled={saver.busy} onClick={league}>Cargar un auto por equipo de la liga</button><label>Copiar de<select value={from} onChange={(e) => setFrom(e.target.value)}><option value="">Elegí una carrera</option>{races.data.filter((r) => r.id !== race.id).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label><button className="btn small ghost" disabled={!from || saver.busy} onClick={copy}>Copiar autos</button></div>}
        <div className="table-scroll" style={{ marginTop: 12 }}><table className="lt-table"><thead><tr><th>N.º</th><th>Equipo</th><th>Categoría</th><th>Pilotos</th><th>Lo maneja</th><th>Código</th>{open && <th />}</tr></thead><tbody>{list.map((e) => <tr key={e.id} style={{ cursor: 'default' }}><td><b>{e.num}</b></td><td><i className="en-dot" style={{ background: e.color }} />{e.team}{e.car ? ` · ${e.car}` : ''}</td><td>{CLASSES[e.cls].name}</td><td style={{ whiteSpace: 'normal', minWidth: 180 }}>{e.drivers.map((d) => `${d.n} (${d.r})`).join(', ') || 'Sin pilotos'}</td><td>{[e.team_id && `Jefe de ${b.team[e.team_id]?.name}`, ...(P[e.id]?.claims ?? [])].filter(Boolean).join(', ') || 'El automático'}</td><td className="tnum">{P[e.id]?.code}</td>{open && <td><button className="btn small ghost" onClick={() => setEdit({ ...e, pace: P[e.id]?.pace ?? 0, rel: P[e.id]?.rel ?? 1 })}>Editar</button> <button className="btn small ghost" onClick={() => window.confirm(`¿Sacar el #${e.num} ${e.team}?`) && wrap.run(() => supabase.rpc('endurance_delete_entry', { p_id: e.id }), 'Auto quitado.')}>Sacar</button></td>}</tr>)}</tbody></table></div>
      </section>}
    </section>
  );
}
