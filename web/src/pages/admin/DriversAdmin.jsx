import { Suspense, useState } from 'react';
import { lazyPage } from '../../lib/lazyPage';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { slugify } from '../../lib/format';
import { ErrorBox, Loading, Stripe } from '../../components/ui';
import { useSaver, Field, ImageInput, clean } from './shared';
import { ATTRS, computeAttrs } from '../../lib/attrs';
import { ai } from '../../lib/ai';
import { useFlag } from '../../lib/features';

const CarViewer = lazyPage(() => import('../../components/CarViewer'));

const EMPTY = { name: '', number: '', code: '', nationality: '', team_id: '', rating: 70, photo_url: null, helmet_url: null, helmet_3d_url: null, bio: '', active: true, role_kind: 'titular', confirm_status: 'confirmado', car_slot: '', radio_style: '', principal_team_id: '', attrs: {}, superlicense_points: 0 };

export default function DriversAdmin() {
  const base = useBase();
  const [edit, setEdit] = useState(null);
  const [showOld, setShowOld] = useState(false);
  const s = useSaver();
  const pickOn = useFlag('driver_table_toggle');
  if (!base.data) return base.error ? <ErrorBox error={base.error} /> : <Loading />;
  const b = base.data;
  const set = (k) => (e) => { const v = e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e; setEdit((x) => ({ ...x, [k]: v })); };

  const save = async (e) => {
    e.preventDefault();
    const row = clean({
      name: edit.name.trim(), number: edit.number === '' || edit.number == null ? null : Number(edit.number), code: edit.code ? edit.code.toUpperCase() : null,
      nationality: edit.nationality, team_id: edit.team_id ? Number(edit.team_id) : null, rating: Number(edit.rating),
      photo_url: edit.photo_url, helmet_url: edit.helmet_url, helmet_3d_url: edit.helmet_3d_url, bio: edit.bio, active: edit.active,
      role_kind: edit.role_kind, confirm_status: edit.confirm_status, car_slot: edit.car_slot ? Number(edit.car_slot) : null, radio_style: edit.radio_style,
      principal_team_id: edit.principal_team_id ? Number(edit.principal_team_id) : null,
      attrs: Object.fromEntries(Object.entries(edit.attrs ?? {}).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, Number(v)])),
    });
    const ok = edit.id
      ? await s.run(() => supabase.from('drivers').update(row).eq('id', edit.id))
      : await s.run(() => supabase.from('drivers').insert({ ...row, slug: slugify(row.name) }));
    if (ok) { setEdit(null); base.reload(); }
  };

  const calc = async () => {
    await s.run(async () => {
      const [rs, poles] = await Promise.all([
        supabase.from('race_results').select('position, grid, status, session, races!inner(seasons!inner(hidden))').eq('driver_id', edit.id).eq('races.seasons.hidden', false),
        supabase.from('races').select('id, seasons!inner(hidden)', { count: 'exact', head: true }).eq('pole_driver_id', edit.id).eq('seasons.hidden', false),
      ]);
      if (rs.error) throw rs.error;
      if (poles.error) throw new Error('No se pudieron leer las poles: probá de nuevo.');
      const a = computeAttrs(edit, rs.data, poles.count ?? 0, Math.max(8, b.drivers.filter((d) => d.active).length));
      if (!a) throw new Error('Este piloto todavía no tiene resultados cargados.');
      setEdit((x) => (x?.id === edit.id ? { ...x, attrs: a } : x));
    }, 'Atributos calculados con sus resultados (FGC + la página). Revisalos y guardá.');
  };
  const bio = async () => { const r = await s.run(() => ai({ kind: 'bio_driver', driver_id: edit.id }).then((data) => ({ data })), 'Biografía generada: revisala y guardá.'); if (r?.text) setEdit((x) => (x?.id === edit.id ? { ...x, bio: r.text } : x)); };
  const list = b.drivers.filter((d) => showOld || pickOn || d.active);
  const setActive = async (d, active) => { if (await s.run(() => supabase.from('drivers').update({ active }).eq('id', d.id), active ? `${d.name} aparece en la tabla.` : `${d.name} ya no aparece en la tabla.`)) base.reload(); };
  const retire = async (d) => {
    if (!confirm(`¿Retirar a ${d.name}?\n\nDeja de correr en la temporada activa: sale de la tabla, de la parrilla y del mercado. Su historial y sus resultados quedan intactos, y podés reactivarlo cuando quieras.`)) return;
    if (await s.run(() => supabase.from('drivers').update({ active: false }).eq('id', d.id), `${d.name} retirado de la temporada activa.`)) base.reload();
  };
  return (
    <div className="grid side">
      <div className="grid">
        <div className="btn-row" style={{ alignItems: 'center' }}>
          <button className="btn" onClick={() => setEdit({ ...EMPTY })}>Nuevo piloto</button>
          <label className="check"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /> Mostrar pilotos históricos</label>
        </div>
        {s.msg}
        <div className="list-admin">
          {list.map((d) => (
            <div key={d.id}>
              <span className="who"><Stripe team={b.team[d.team_id]} /><strong>{d.number != null ? `#${d.number} ` : ''}{d.name}</strong> {!d.active && <span className="tag">inactivo</span>}{d.role_kind === 'reserva' && <span className="tag">reserva</span>}{d.confirm_status === 'a_confirmar' && <span className="tag red">a confirmar</span>}</span>
              <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                {pickOn && <label className="check" title="Si está tildado, aparece en la tabla pública de pilotos"><input type="checkbox" checked={d.active} disabled={s.busy} onChange={(e) => setActive(d, e.target.checked)} /> En la tabla</label>}
                <span className="rating">{d.rating}</span>
                {d.active
                  ? <button type="button" className="btn small ghost" disabled={s.busy} onClick={() => retire(d)} title="Deja de correr en la temporada activa (reversible, sin borrar historial)">Retirar</button>
                  : <button type="button" className="btn small ghost" disabled={s.busy} onClick={() => setActive(d, true)}>Reactivar</button>}
                <button className="btn small dark" onClick={() => setEdit({ ...d, number: d.number ?? '', code: d.code ?? '', nationality: d.nationality ?? '', team_id: d.team_id ?? '', bio: d.bio ?? '', car_slot: d.car_slot ?? '', radio_style: d.radio_style ?? '', principal_team_id: d.principal_team_id ?? '', attrs: d.attrs ?? {} })}>Editar</button>
              </span>
            </div>
          ))}
          {!list.length && <div className="muted">Todavía no hay pilotos confirmados para esta temporada.</div>}
        </div>
      </div>
      {edit && (
        <form className="panel pad form" onSubmit={save}>
          <h2 className="h3">{edit.id ? `Editar ${edit.name}` : 'Nuevo piloto'}</h2>
          <Field id="dn" label="Nombre"><input id="dn" required value={edit.name} onChange={set('name')} /></Field>
          <div className="form-row">
            <Field id="dnum" label="Número"><input id="dnum" type="number" min="0" max="99" value={edit.number} onChange={set('number')} /></Field>
            <Field id="dcode" label="Código (3 letras)"><input id="dcode" maxLength={3} pattern="[A-Za-z]{3}" value={edit.code} onChange={set('code')} style={{ textTransform: 'uppercase' }} /></Field>
          </div>
          <Field id="dnat" label="Nacionalidad"><input id="dnat" value={edit.nationality} onChange={set('nationality')} /></Field>
          <Field id="dteam" label="Equipo actual">
            <select id="dteam" value={edit.team_id} onChange={set('team_id')}>
              <option value="">Sin equipo</option>
              {b.teams.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
          <Field id="drat" label={`Valoración pública: ${edit.rating}`} hint="Cada cambio queda en el historial público del piloto.">
            <input id="drat" type="range" min="1" max="100" value={edit.rating} onChange={set('rating')} />
          </Field>
          <ImageInput id="dph" label="Foto" value={edit.photo_url} onChange={set('photo_url')} folder="drivers" />
          <ImageInput id="dhel" label="Casco" value={edit.helmet_url} onChange={set('helmet_url')} folder="helmets" />
          <fieldset className="livery3d">
            <legend>Casco 3D</legend>
            <p className="faint" style={{ margin: '0 0 8px', fontSize: '0.85rem' }}>
              1) Bajá la <a href="/models/casco/plantilla-casco.png" download>plantilla del casco</a> (o la <a href="/models/casco/casco-base.png" download>base sin líneas</a>).
              2) Pintá lo blanco sin cambiar el tamaño (2048 × 2048) ni mover las piezas: la mitad de arriba de la imagen es el lado derecho del casco y la de abajo el izquierdo; las tiras de la derecha son los bordes.
              3) Subila acá y mirá cómo queda. Sin imagen, el casco va con el color del equipo.
            </p>
            <ImageInput id="dhel3" label="Imagen del casco 3D (PNG o JPG, 2048 × 2048)" value={edit.helmet_3d_url} onChange={set('helmet_3d_url')} folder="helmets-3d" />
            {edit.helmet_3d_url && (
              <Suspense fallback={<p className="faint">Cargando el visor…</p>}>
                <CarViewer team={b.team[edit.team_id] ?? null} helmetUrl={edit.helmet_3d_url} height={240} />
              </Suspense>
            )}
          </fieldset>
          <Field id="dbio" label="Biografía"><textarea id="dbio" value={edit.bio} onChange={set('bio')} /></Field>
          {edit.id && <div className="btn-row"><button type="button" className="btn small dark" onClick={bio} disabled={s.busy}>Generar biografía con IA</button></div>}
          <div className="form-row">
            <Field id="drk" label="Rol en el equipo"><select id="drk" value={edit.role_kind} onChange={set('role_kind')}><option value="titular">Titular</option><option value="reserva">Piloto reserva</option></select></Field>
            <Field id="dcs" label="Piloto 1 / 2 (opcional)"><select id="dcs" value={edit.car_slot} onChange={set('car_slot')}><option value="">Sin definir</option><option value="1">Piloto 1</option><option value="2">Piloto 2</option></select></Field>
            <Field id="dcf" label="Estado"><select id="dcf" value={edit.confirm_status} onChange={set('confirm_status')}><option value="confirmado">Confirmado</option><option value="a_confirmar">A confirmar</option></select></Field>
          </div>
          <Field id="dpt" label="También es jefe de equipo de" hint="Se muestra en su perfil."><select id="dpt" value={edit.principal_team_id} onChange={set('principal_team_id')}><option value="">No</option>{b.teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
          <Field id="drs" label="Estilo de radio" hint="La IA escribe sus radios con este estilo. Ej.: GEM: datos duros, deltas, tráfico, rivales directos. GPT: breve, calmo, sólo ante cambios de balance, desgaste, tráfico o estrategia."><textarea id="drs" rows={3} value={edit.radio_style} onChange={set('radio_style')} /></Field>
          <fieldset className="form" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="h3">Atributos (afectan la carrera)</legend>
            <p className="faint" style={{ margin: 0, fontSize: '0.85rem' }}>Se mezclan con la valoración pública en la simulación. Sin cargar, usa sólo la valoración.</p>
            {ATTRS.map(([k, l, h]) => (
              <Field key={k} id={`da${k}`} label={`${l}: ${edit.attrs?.[k] ?? 'sin cargar'}`} hint={h}>
                <input id={`da${k}`} type="range" min="1" max="99" value={edit.attrs?.[k] ?? 50} onChange={(e) => setEdit({ ...edit, attrs: { ...(edit.attrs ?? {}), [k]: Number(e.target.value) } })} />
              </Field>
            ))}
            <div className="btn-row">
              {edit.id && <button type="button" className="btn small dark" onClick={calc} disabled={s.busy}>Calcular con sus resultados</button>}
              <button type="button" className="btn small ghost" onClick={() => setEdit({ ...edit, attrs: {} })}>Borrar atributos</button>
            </div>
          </fieldset>
          {edit.id && <p className="faint" style={{ margin: 0 }}>Puntos de penalización en la superlicencia: <strong>{edit.superlicense_points ?? 0}</strong> (se cambian aplicando sanciones).</p>}
          <label className="check"><input type="checkbox" checked={edit.active} onChange={set('active')} /> Corre en la temporada actual</label>
          <div className="btn-row"><button className="btn" disabled={s.busy}>Guardar</button><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Cancelar</button></div>
        </form>
      )}
    </div>
  );
}
