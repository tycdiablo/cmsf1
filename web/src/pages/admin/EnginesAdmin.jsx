import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { money } from '../../lib/format';
import { ErrorBox, Loading, Stripe } from '../../components/ui';
import { ENGINE_ATTRS } from '../Engines';
import { useSaver, Field, clean } from './shared';

// Perfiles de arranque: después se ajusta cada atributo a mano.
const PRESETS = {
  'Duradero (lento y barato)': { power: 42, top_speed: 40, acceleration: 45, durability: 92, efficiency: 70, drivability: 65, cooling: 75, price: 6 },
  'Equilibrado': { power: 62, top_speed: 62, acceleration: 62, durability: 62, efficiency: 62, drivability: 62, cooling: 62, price: 10 },
  'Rápido y barato (poco durable)': { power: 76, top_speed: 80, acceleration: 74, durability: 34, efficiency: 55, drivability: 55, cooling: 45, price: 8 },
  'El más rápido (caro)': { power: 96, top_speed: 96, acceleration: 92, durability: 50, efficiency: 60, drivability: 60, cooling: 60, price: 18 },
  'Rápido y equilibrado en duración': { power: 84, top_speed: 82, acceleration: 80, durability: 72, efficiency: 68, drivability: 70, cooling: 68, price: 14 },
};
const EMPTY = { name: '', builder_team_id: '', profile: '', description: '', price: 10, active: true, ...Object.fromEntries(ENGINE_ATTRS.map(([k]) => [k, 50])) };

function Rules() {
  const st = useQuery('settings:engines', async () => supabase.from('settings').select('engine_works_pct, engine_sale_pct, engine_customer_pct').single().then(must));
  const [f, setF] = useState(null);
  const s = useSaver();
  useEffect(() => { if (st.data && !f) setF(st.data); }, [st.data, f]);
  if (!f) return <Loading rows={2} />;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = (e) => { e.preventDefault(); s.run(() => supabase.from('settings').update({ engine_works_pct: Number(f.engine_works_pct), engine_sale_pct: Number(f.engine_sale_pct), engine_customer_pct: Number(f.engine_customer_pct) }).eq('id', true)); };
  return (
    <form className="panel pad form" onSubmit={save}>
      <h2 className="h3">Reglas de pago de motores</h2>
      <p className="muted" style={{ marginTop: 0 }}>Ejemplo: un motor de 15 M. Con 50 % el fabricante lo paga 7,5 M; con 25 % de venta cobra 3,75 M por cada cliente.</p>
      <div className="form-row">
        <Field id="ew" label="% que paga el fabricante por su motor" hint="50 = la mitad"><input id="ew" type="number" min="0" max="100" value={f.engine_works_pct} onChange={set('engine_works_pct')} /></Field>
        <Field id="es" label="% que cobra el fabricante por venta" hint="25 = un cuarto del precio"><input id="es" type="number" min="0" max="100" value={f.engine_sale_pct} onChange={set('engine_sale_pct')} /></Field>
        <Field id="ec" label="% que paga un equipo cliente" hint="100 = el precio completo"><input id="ec" type="number" min="0" max="200" value={f.engine_customer_pct} onChange={set('engine_customer_pct')} /></Field>
      </div>
      <div className="btn-row"><button className="btn" disabled={s.busy}>Guardar reglas</button></div>
      {s.msg}
    </form>
  );
}

function Assign({ base, engines }) {
  const season = base.current;
  const q = useQuery(season ? `teng:${season.id}` : null, async () => supabase.from('team_engines').select('*').eq('season_id', season.id).then(must), [season?.id]);
  const s = useSaver();
  if (!season || !q.data) return <Loading rows={2} />;
  const teams = base.teams.filter((t) => t.active);
  const act = async (fn, ok) => { if (await s.run(fn, ok)) q.reload(); };
  return (
    <section className="grid">
      <h2 className="h3">Motores de {season.name}</h2>
      {s.msg}
      <div className="list-admin">
        {teams.map((t) => {
          const cur = q.data.find((x) => x.team_id === t.id);
          const eng = engines.find((e) => e.id === cur?.engine_id);
          return (
            <div key={t.id}>
              <span className="who"><Stripe team={t} /><strong>{t.name}</strong> {eng ? <span className="tag">{eng.name} · pagó {money(cur.price_paid)}</span> : <span className="faint">sin motor</span>}</span>
              {eng ? <button className="btn small ghost" onClick={() => confirm('¿Sacarle el motor? Se reintegra lo pagado y se anula la venta.') && act(() => supabase.rpc('remove_engine', { p_season: season.id, p_team: t.id }), 'Motor quitado.')}>Quitar</button> : (
                <select className="inline" defaultValue="" aria-label={`Motor para ${t.name}`} onChange={(e) => { const id = Number(e.target.value); e.target.value = ''; if (id) act(() => supabase.rpc('assign_engine', { p_season: season.id, p_team: t.id, p_engine: id }), 'Motor asignado y plata movida.'); }}>
                  <option value="">Asignar motor…</option>
                  {engines.filter((e) => e.active).map((e) => <option key={e.id} value={e.id}>{e.name} ({money(e.price)})</option>)}
                </select>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default function EnginesAdmin() {
  const base = useBase();
  const list = useQuery('engines:admin', async () => supabase.from('engines').select('*').order('name').then(must));
  const [edit, setEdit] = useState(null);
  const s = useSaver();
  if (!base.data || !list.data) return (base.error || list.error) ? <ErrorBox error={base.error || list.error} /> : <Loading />;
  const b = base.data;
  const set = (k) => (e) => setEdit({ ...edit, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });
  const save = async (e) => {
    e.preventDefault();
    const row = clean({
      name: edit.name.trim(), builder_team_id: edit.builder_team_id ? Number(edit.builder_team_id) : null, profile: edit.profile, description: edit.description,
      price: Math.round(Number(String(edit.price).replace(',', '.')) * 1e6), active: !!edit.active,
      ...Object.fromEntries(ENGINE_ATTRS.map(([k]) => [k, Number(edit[k])])),
    });
    const ok = edit.id ? await s.run(() => supabase.from('engines').update(row).eq('id', edit.id)) : await s.run(() => supabase.from('engines').insert(row));
    if (ok) { setEdit(null); list.reload(); }
  };
  const del = async (en) => { if (confirm(`¿Borrar el motor ${en.name}?`) && await s.run(() => supabase.from('engines').delete().eq('id', en.id), 'Borrado.')) list.reload(); };
  const preset = (name) => { const p = PRESETS[name]; setEdit({ ...edit, profile: name || '', ...(p ?? {}) }); };

  return (
    <div className="grid">
      <Rules />
      <div className="grid side">
        <div className="grid">
          <div><button className="btn" onClick={() => setEdit({ ...EMPTY })}>Nuevo motor</button></div>
          {s.msg}
          <div className="list-admin">
            {list.data.map((en) => (
              <div key={en.id}>
                <span className="who"><Stripe team={b.team[en.builder_team_id]} /><strong>{en.name}</strong> <span className="faint">{b.team[en.builder_team_id]?.name ?? 'independiente'} · {money(en.price)}</span>{!en.active && <span className="tag">inactivo</span>}</span>
                <span className="btn-row"><button className="btn small dark" onClick={() => setEdit({ ...en, builder_team_id: en.builder_team_id ?? '', price: en.price / 1e6, description: en.description ?? '', profile: en.profile ?? '' })}>Editar</button><button className="btn small ghost" onClick={() => del(en)}>Borrar</button></span>
              </div>
            ))}
            {!list.data.length && <div className="muted">Todavía no hay motores.</div>}
          </div>
        </div>
        {edit && (
          <form className="panel pad form" onSubmit={save}>
            <h2 className="h3">{edit.id ? `Editar ${edit.name}` : 'Nuevo motor'}</h2>
            <Field id="en" label="Nombre"><input id="en" required value={edit.name} onChange={set('name')} /></Field>
            <Field id="eb" label="Fabricante (escudería)" hint="Si lo fabrica una escudería, cobra por cada venta y paga menos por el suyo.">
              <select id="eb" value={edit.builder_team_id} onChange={set('builder_team_id')}>
                <option value="">Independiente</option>
                {b.teams.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </Field>
            <Field id="ep" label="Perfil" hint="Elegir uno carga atributos y precio de arranque; después los ajustás.">
              <select id="ep" value={edit.profile ?? ''} onChange={(e) => preset(e.target.value)}>
                <option value="">Personalizado</option>
                {Object.keys(PRESETS).map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </Field>
            <Field id="epr" label="Precio por los dos autos (millones)"><input id="epr" type="number" min="0" step="0.1" required value={edit.price} onChange={set('price')} /></Field>
            {ENGINE_ATTRS.map(([k, l]) => (
              <Field key={k} id={`ea${k}`} label={`${l}: ${edit[k]}`}><input id={`ea${k}`} type="range" min="0" max="100" value={edit[k]} onChange={set(k)} /></Field>
            ))}
            <Field id="ed" label="Descripción"><textarea id="ed" rows={3} value={edit.description ?? ''} onChange={set('description')} /></Field>
            <label className="check"><input type="checkbox" checked={!!edit.active} onChange={set('active')} /> Disponible</label>
            <div className="btn-row"><button className="btn" disabled={s.busy}>Guardar</button><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Cerrar</button></div>
          </form>
        )}
      </div>
      <Assign base={b} engines={list.data} />
    </div>
  );
}
