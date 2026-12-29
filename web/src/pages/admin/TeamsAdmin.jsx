import { Suspense, useState } from 'react';
import { lazyPage } from '../../lib/lazyPage';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { useQuery, must } from '../../lib/useQuery';
import { slugify } from '../../lib/format';
import { ErrorBox, Loading, Stripe } from '../../components/ui';
import { useSaver, Field, ImageInput, clean, upload } from './shared';
import { ai } from '../../lib/ai';
import { img } from '../../lib/img';

const CarViewer = lazyPage(() => import('../../components/CarViewer'));

function Extras({ team }) {
  const q = useQuery(`teamx:${team.id}`, async () => {
    const [sponsors, photos] = await Promise.all([
      supabase.from('sponsors').select('*').eq('team_id', team.id).order('sort').then(must),
      supabase.from('team_photos').select('*').eq('team_id', team.id).order('sort').then(must),
    ]);
    return { sponsors, photos };
  }, [team.id]);
  const s = useSaver();
  const [sp, setSp] = useState({ name: '', logo_url: null, url: '' });
  if (!q.data) return q.error ? <ErrorBox error={q.error} /> : <Loading rows={2} />;

  const addSponsor = async (e) => {
    e.preventDefault();
    if (await s.run(() => supabase.from('sponsors').insert(clean({ ...sp, team_id: team.id, sort: q.data.sponsors.length })))) { setSp({ name: '', logo_url: null, url: '' }); q.reload(); }
  };
  const del = async (table, id) => { if (confirm('¿Borrar?') && await s.run(() => supabase.from(table).delete().eq('id', id), 'Borrado.')) q.reload(); };
  const addPhotos = async (files) => {
    if (!files.length) return;
    await s.run(async () => {
      let i = Math.max(-1, ...q.data.photos.map((p) => p.sort ?? 0)) + 1;
      for (const f of files) {
        const url = await upload(f, `teams/${team.slug}`);
        const r = await supabase.from('team_photos').insert({ team_id: team.id, url, sort: i++ });
        if (r.error) throw r.error;
      }
    }, 'Fotos subidas.');
    q.reload();
  };

  return (
    <div className="grid">
      {s.msg}
      <h3 className="h3">Sponsors</h3>
      <div className="list-admin">
        {q.data.sponsors.map((x) => (
          <div key={x.id}><span>{x.logo_url && <img src={img(x.logo_url, 96)} alt="" style={{ height: 24, display: 'inline', marginRight: 8 }} />}{x.name}</span><button className="btn small ghost" onClick={() => del('sponsors', x.id)}>Borrar</button></div>
        ))}
      </div>
      <form className="form" onSubmit={addSponsor}>
        <div className="form-row">
          <Field id="spn" label="Nombre"><input id="spn" required value={sp.name} onChange={(e) => setSp({ ...sp, name: e.target.value })} /></Field>
          <Field id="spu" label="Enlace (opcional)"><input id="spu" type="url" value={sp.url} onChange={(e) => setSp({ ...sp, url: e.target.value })} /></Field>
        </div>
        <ImageInput id="spl" label="Logo" value={sp.logo_url} onChange={(v) => setSp({ ...sp, logo_url: v })} folder="sponsors" />
        <button className="btn small">Agregar sponsor</button>
      </form>
      <h3 className="h3" style={{ marginTop: 12 }}>Galería</h3>
      <div className="gallery">
        {q.data.photos.map((p) => (
          <div key={p.id} style={{ position: 'relative' }}>
            <img src={img(p.url, 480)} alt={p.caption ?? ''} style={{ aspectRatio: '4/3', objectFit: 'cover' }} />
            <button className="btn small dark" style={{ position: 'absolute', top: 6, right: 6 }} onClick={() => del('team_photos', p.id)}>Borrar</button>
          </div>
        ))}
      </div>
      <label className="btn small dark" style={{ cursor: 'pointer', justifySelf: 'start' }}>
        Subir fotos<input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => addPhotos([...e.target.files])} />
      </label>
    </div>
  );
}

export default function TeamsAdmin() {
  const base = useBase();
  const [edit, setEdit] = useState(null);
  const s = useSaver();
  if (!base.data) return base.error ? <ErrorBox error={base.error} /> : <Loading />;
  const b = base.data;
  const set = (k) => (e) => { const v = e?.target ? (e.target.type === 'checkbox' ? e.target.checked : e.target.value) : e; setEdit((x) => ({ ...x, [k]: v })); };
  const FIELDS = ['name', 'full_name', 'principal_name', 'color_primary', 'color_secondary', 'logo_url', 'base', 'founded', 'history', 'livery_url', 'livery_3d_url', 'suit_url', 'sponsor_title', 'motto', 'active', 'confirm_status'];

  const save = async (e) => {
    e.preventDefault();
    const row = clean(Object.fromEntries(FIELDS.map((k) => [k, edit[k]])));
    row.color_primary = (row.color_primary ?? '#888888').toUpperCase(); row.color_secondary = (row.color_secondary ?? '#333333').toUpperCase();
    const ok = edit.id
      ? await s.run(() => supabase.from('teams').update(row).eq('id', edit.id))
      : await s.run(() => supabase.from('teams').insert({ ...row, slug: slugify(row.name) }));
    if (ok) { base.reload(); if (!edit.id) setEdit(null); }
  };

  return (
    <div className="grid side">
      <div className="grid">
        <div><button className="btn" onClick={() => setEdit({ name: '', color_primary: '#888888', color_secondary: '#333333', active: true })}>Nuevo equipo</button></div>
        {s.msg}
        <div className="list-admin">
          {[...b.teams].sort((x, y) => y.active - x.active).map((t) => (
            <div key={t.id}>
              <span className="who"><Stripe team={t} /><strong>{t.name}</strong>{!t.active && <span className="tag">histórico</span>}</span>
              <button className="btn small dark" onClick={() => setEdit({ ...t })}>Editar</button>
            </div>
          ))}
        </div>
        {edit?.id && <div className="panel pad"><Extras key={edit.id} team={edit} /></div>}
      </div>
      {edit && (
        <form className="panel pad form" onSubmit={save}>
          <h2 className="h3">{edit.id ? `Editar ${edit.name}` : 'Nuevo equipo'}</h2>
          <Field id="tn" label="Nombre corto"><input id="tn" required value={edit.name ?? ''} onChange={set('name')} /></Field>
          <Field id="tf" label="Nombre completo"><input id="tf" value={edit.full_name ?? ''} onChange={set('full_name')} /></Field>
          <Field id="tp" label="Jefe de equipo"><input id="tp" value={edit.principal_name ?? ''} onChange={set('principal_name')} /></Field>
          <div className="form-row">
            <Field id="tc1" label="Color principal"><input id="tc1" type="color" value={edit.color_primary} onChange={set('color_primary')} /></Field>
            <Field id="tc2" label="Color secundario"><input id="tc2" type="color" value={edit.color_secondary} onChange={set('color_secondary')} /></Field>
          </div>
          <ImageInput id="tl" label="Logo" value={edit.logo_url} onChange={set('logo_url')} folder="logos" />
          <div className="form-row">
            <Field id="tb" label="Base"><input id="tb" value={edit.base ?? ''} onChange={set('base')} /></Field>
            <Field id="tfo" label="Fundación"><input id="tfo" value={edit.founded ?? ''} onChange={set('founded')} /></Field>
          </div>
          <Field id="ts" label="Patrocinador principal (texto)"><input id="ts" value={edit.sponsor_title ?? ''} onChange={set('sponsor_title')} /></Field>
          <Field id="tmo" label="Lema"><input id="tmo" value={edit.motto ?? ''} onChange={set('motto')} /></Field>
          <Field id="th" label="Historia" hint="Párrafos separados por una línea en blanco."><textarea id="th" rows={8} value={edit.history ?? ''} onChange={set('history')} /></Field>
          <ImageInput id="tlv" label="Livery" value={edit.livery_url} onChange={set('livery_url')} folder="liveries" />
          <fieldset className="livery3d">
            <legend>Cargar livery 3D</legend>
            <p className="faint" style={{ margin: '0 0 8px', fontSize: '0.85rem' }}>
              1) Bajá la <a href="/models/livery/plantilla-livery.png" download>plantilla con contornos</a> (o la <a href="/models/livery/livery-base.png" download>base sin líneas</a>).
              2) Pintala en cualquier editor (Photoshop, GIMP, Photopea, Canva…) sin cambiar el tamaño (2048 × 2048) ni mover las vistas: arriba el lado izquierdo, en el medio la vista de arriba, abajo el lado derecho y al final el aro del halo estirado como una franja (la línea del medio de la franja es la parte de arriba del halo; el pilar del frente está a la izquierda de la vista de arriba). Rojo = carrocería, blanco = alerones, gris oscuro = halo.
              3) Subila acá, mirá cómo queda y guardá. Sin imagen, el auto va con los colores del equipo.
            </p>
            <ImageInput id="tl3" label="Imagen de la livery 3D (PNG o JPG, 2048 × 2048)" value={edit.livery_3d_url} onChange={set('livery_3d_url')} folder="liveries-3d" />
            {edit.id && (
              <Suspense fallback={<p className="faint">Cargando el visor…</p>}>
                <CarViewer team={edit} liveryUrl={edit.livery_3d_url || null} height={240} />
              </Suspense>
            )}
          </fieldset>
          {edit.id && <div className="btn-row"><button type="button" className="btn small dark" disabled={s.busy} onClick={async () => { const r = await s.run(() => ai({ kind: 'bio_team', team_id: edit.id }).then((data) => ({ data })), 'Historia generada: revisala y guardá.'); if (r?.text) setEdit({ ...edit, history: r.text }); }}>Generar historia con IA</button></div>}
          <Field id="tcs" label="Estado para la próxima temporada"><select id="tcs" value={edit.confirm_status ?? 'confirmado'} onChange={set('confirm_status')}><option value="confirmado">Confirmado</option><option value="a_confirmar">A confirmar</option></select></Field>
          <label className="check"><input type="checkbox" checked={!!edit.active} onChange={set('active')} /> Corre en la temporada actual</label>
          <div className="btn-row"><button className="btn" disabled={s.busy}>Guardar</button><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Cerrar</button></div>
        </form>
      )}
    </div>
  );
}
