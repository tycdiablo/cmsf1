import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { slugify } from '../../lib/format';
import { Loading, Stripe } from '../../components/ui';
import { useSaver, Field, ImageInput, clean } from './shared';

const EMPTY = { name: '', number: '', code: '', nationality: '', team_id: '', rating: 70, photo_url: null, helmet_url: null, bio: '', active: true };

export default function DriversAdmin() {
  const base = useBase();
  const [edit, setEdit] = useState(null);
  const [showOld, setShowOld] = useState(false);
  const s = useSaver();
  if (!base.data) return <Loading />;
  const b = base.data;
  const set = (k) => (e) => setEdit({ ...edit, [k]: e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e });

  const save = async (e) => {
    e.preventDefault();
    const row = clean({
      name: edit.name.trim(), number: edit.number === '' ? null : Number(edit.number), code: edit.code ? edit.code.toUpperCase() : null,
      nationality: edit.nationality, team_id: edit.team_id ? Number(edit.team_id) : null, rating: Number(edit.rating),
      photo_url: edit.photo_url, helmet_url: edit.helmet_url, bio: edit.bio, active: edit.active,
    });
    const ok = edit.id
      ? await s.run(() => supabase.from('drivers').update(row).eq('id', edit.id))
      : await s.run(() => supabase.from('drivers').insert({ ...row, slug: slugify(row.name) }));
    if (ok) { setEdit(null); base.reload(); }
  };

  const list = b.drivers.filter((d) => showOld || d.active);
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
              <span className="who"><Stripe team={b.team[d.team_id]} /><strong>{d.number != null ? `#${d.number} ` : ''}{d.name}</strong> {!d.active && <span className="tag">histórico</span>}</span>
              <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <span className="rating">{d.rating}</span>
                <button className="btn small dark" onClick={() => setEdit({ ...d, number: d.number ?? '', code: d.code ?? '', nationality: d.nationality ?? '', team_id: d.team_id ?? '', bio: d.bio ?? '' })}>Editar</button>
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
          <Field id="dbio" label="Biografía"><textarea id="dbio" value={edit.bio} onChange={set('bio')} /></Field>
          <label className="check"><input type="checkbox" checked={edit.active} onChange={set('active')} /> Corre en la temporada actual</label>
          <div className="btn-row"><button className="btn" disabled={s.busy}>Guardar</button><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Cancelar</button></div>
        </form>
      )}
    </div>
  );
}
