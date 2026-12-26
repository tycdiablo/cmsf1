import { useEffect, useMemo, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useQuery, must } from '../lib/useQuery';
import { useBase } from '../lib/data';
import MerchViewer, { MERCH_KINDS } from './MerchViewer';
import { img } from '../lib/img';

export const merchUrl = (path) => (path ? img(supabase.storage.from('merch').getPublicUrl(path).data.publicUrl, 2048) : null);
/** Lo que necesita el visor a partir de una fila de merch_items */
export const merchView = (it, team) => ({
  kind: it.kind, color1: it.color1, color2: it.color2, backText: it.back_text, backNumber: it.back_number,
  logoUrl: merchUrl(it.logo_path) ?? img(team?.logo_url, 800) ?? '/logo-cmsf1.webp', designUrl: merchUrl(it.design_path),
});

const blank = (team) => ({ kind: 'remera', name: '', color1: team?.color_primary ?? '#1b1d22', color2: team?.color_secondary ?? '#ffffff', back_text: '', back_number: '', price: '', status: 'publicado', logo_path: null, design_path: null });
const okImg = (f) => f && /^image\/(png|jpe?g|webp)$/.test(f.type) && f.size <= 5 * 1024 * 1024;

/** Arma y edita los productos de un equipo (teamId) o de la liga (teamId = null, sólo admins). */
export default function MerchEditor({ teamId }) {
  const base = useBase();
  const team = teamId != null ? base.data?.team?.[teamId] : null;
  const folder = teamId != null ? String(teamId) : 'liga';
  const q = useQuery(`merch-edit:${folder}`, async () => {
    let r = supabase.from('merch_items').select('*').order('created_at', { ascending: false });
    r = teamId != null ? r.eq('team_id', teamId) : r.is('team_id', null);
    return r.then(must);
  }, [teamId]);
  const [f, setF] = useState(null); // en edición
  const [files, setFiles] = useState({ logo: null, design: null });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  // Una sola dirección temporal por archivo (antes se creaba otra con cada tecla y el modelo 3D se volvía a cargar)
  const [urls, setUrls] = useState({});
  useEffect(() => {
    const u = { logo: files.logo ? URL.createObjectURL(files.logo) : null, design: files.design ? URL.createObjectURL(files.design) : null };
    setUrls(u);
    return () => { for (const x of Object.values(u)) if (x) URL.revokeObjectURL(x); };
  }, [files]);
  const preview = useMemo(() => {
    if (!f) return null;
    const v = merchView(f, team);
    if (urls.logo) v.logoUrl = urls.logo;
    if (urls.design) v.designUrl = urls.design;
    return v;
  }, [f, urls, team]);

  const start = (it) => { setMsg(null); setFiles({ logo: null, design: null }); setF(it ? { ...it, price: it.price ?? '', back_text: it.back_text ?? '', back_number: it.back_number ?? '' } : blank(team)); };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const upload = async (file, kind) => {
    const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${folder}/${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await supabase.storage.from('merch').upload(path, file, { cacheControl: '31536000', contentType: file.type, upsert: false });
    if (error) throw error;
    return path;
  };

  const save = async (e) => {
    e.preventDefault();
    if (f.name.trim().length < 2) { setMsg({ err: true, t: 'Ponele un nombre al producto.' }); return; }
    if (f.back_number && !/^\d{1,2}$/.test(f.back_number)) { setMsg({ err: true, t: 'El número va de 0 a 99.' }); return; }
    for (const [k, file] of Object.entries(files)) if (file && !okImg(file)) { setMsg({ err: true, t: `La imagen de ${k === 'logo' ? 'logo' : 'diseño'} tiene que ser PNG, JPG o WEBP de hasta 5 MB.` }); return; }
    setBusy(true); setMsg(null);
    try {
      const row = {
        kind: f.kind, name: f.name.trim(), color1: f.color1, color2: f.color2, status: f.status,
        back_text: MERCH_KINDS[f.kind].back && f.back_text.trim() ? f.back_text.trim().slice(0, 14) : null,
        back_number: MERCH_KINDS[f.kind].back && f.back_number !== '' ? String(f.back_number) : null,
        price: f.price === '' ? null : Math.max(0, Math.round(Number(f.price) || 0)),
        logo_path: files.logo ? await upload(files.logo, 'logo') : f.logo_path ?? null,
        design_path: files.design ? await upload(files.design, 'diseno') : f.design_path ?? null,
      };
      const r = f.id ? await supabase.from('merch_items').update(row).eq('id', f.id) : await supabase.from('merch_items').insert({ ...row, team_id: teamId });
      if (r.error) throw r.error;
      setMsg({ t: f.id ? 'Producto actualizado.' : 'Producto creado.' }); setF(null); q.reload();
    } catch (err) { setMsg({ err: true, t: err.message }); }
    setBusy(false);
  };
  const setStatus = async (it, status) => {
    setBusy(true);
    const { error } = await supabase.from('merch_items').update({ status }).eq('id', it.id);
    setBusy(false); setMsg(error ? { err: true, t: error.message } : { t: status === 'archivado' ? 'Producto archivado (ya no se ve en la tienda).' : 'Listo.' }); q.reload();
  };

  const items = q.data ?? [];
  return (
    <div className="merch-editor">
      {msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>}
      {!f && (
        <>
          <p className="muted" style={{ marginTop: 0 }}>Armá la ropa {team ? `de ${team.name}` : 'de la liga'}: elegí la prenda, los colores, el logo y, en remeras y buzos, el nombre y el número de la espalda. Si querés un diseño completo, bajá la plantilla, pintala y subila. Lo que publicás aparece en la <a href="/tienda">Tienda</a>, donde los fans marcan «Lo quiero».</p>
          <button type="button" className="btn" onClick={() => start(null)}>+ Nuevo producto</button>
          {items.length > 0 && (
            <ul className="merch-list">
              {items.map((it) => (
                <li key={it.id} className={it.status !== 'publicado' ? 'dim' : ''}>
                  <span className="merch-swatch" style={{ background: `linear-gradient(135deg, ${it.color1} 60%, ${it.color2} 60%)` }} aria-hidden="true" />
                  <span><strong>{it.name}</strong> <small className="faint">{MERCH_KINDS[it.kind]?.label} · {it.status} · ♥ {it.want_count}</small></span>
                  <span className="row" style={{ gap: 6 }}>
                    <button type="button" className="btn small ghost" disabled={busy} onClick={() => start(it)}>Editar</button>
                    {it.status !== 'archivado'
                      ? <button type="button" className="btn small ghost" disabled={busy} onClick={() => setStatus(it, 'archivado')}>Archivar</button>
                      : <button type="button" className="btn small ghost" disabled={busy} onClick={() => setStatus(it, 'publicado')}>Volver a publicar</button>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {f && (
        <form className="merch-form" onSubmit={save}>
          <MerchViewer item={preview} height={360} />
          <div className="merch-fields">
            <label>Prenda
              <select value={f.kind} onChange={set('kind')} disabled={!!f.id}>
                {Object.entries(MERCH_KINDS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
            </label>
            <label>Nombre<input value={f.name} onChange={set('name')} maxLength={60} placeholder="Remera oficial 2026" required /></label>
            <div className="row" style={{ gap: 12 }}>
              <label>Color de la tela<input type="color" value={f.color1} onChange={set('color1')} /></label>
              <label>Color del nombre y número<input type="color" value={f.color2} onChange={set('color2')} /></label>
            </div>
            <label>Logo (adelante){!files.logo && !f.logo_path && <small className="faint"> — si no subís uno va el logo del equipo</small>}
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFiles({ ...files, logo: e.target.files?.[0] ?? null })} />
            </label>
            {f.logo_path && !files.logo && <button type="button" className="btn small ghost" onClick={() => setF({ ...f, logo_path: null })}>Usar el logo del equipo</button>}
            {MERCH_KINDS[f.kind].back && (
              <div className="row" style={{ gap: 12 }}>
                <label>Nombre en la espalda<input value={f.back_text} onChange={set('back_text')} maxLength={14} placeholder="DIABLO" /></label>
                <label>Número<input value={f.back_number} onChange={set('back_number')} inputMode="numeric" maxLength={2} placeholder="28" style={{ width: 80 }} /></label>
              </div>
            )}
            <label>Diseño completo (opcional)
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFiles({ ...files, design: e.target.files?.[0] ?? null })} />
              <small className="faint">Bajá la <a href={`/models/merch/plantilla-${f.kind}.png`} download>plantilla de la {MERCH_KINDS[f.kind].label.toLowerCase()}</a>, pintá encima de las piezas blancas y subila (2048 × 2048). Con diseño completo no se agregan logo ni nombre: van pintados.</small>
            </label>
            {f.design_path && !files.design && <button type="button" className="btn small ghost" onClick={() => setF({ ...f, design_path: null })}>Sacar el diseño completo</button>}
            <div className="row" style={{ gap: 12 }}>
              <label>Precio de referencia (opcional)<input type="number" min="0" max="1000000" value={f.price} onChange={set('price')} placeholder="25000" /></label>
              <label>Estado
                <select value={f.status} onChange={set('status')}>
                  <option value="publicado">Publicado (se ve en la tienda)</option>
                  <option value="borrador">Borrador (sólo lo ve tu equipo)</option>
                  <option value="archivado">Archivado</option>
                </select>
              </label>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn" disabled={busy}>{busy ? 'Guardando…' : f.id ? 'Guardar cambios' : 'Crear producto'}</button>
              <button type="button" className="btn ghost" disabled={busy} onClick={() => setF(null)}>Cancelar</button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
