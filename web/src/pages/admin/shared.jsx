import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { invalidate } from '../../lib/useQuery';

export function useSaver() {
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn, ok = 'Guardado.') => {
    setBusy(true); setMsg(null);
    try {
      const r = await fn();
      if (r?.error) throw r.error;
      invalidate();
      setMsg({ t: ok });
      return r?.data ?? true;
    } catch (e) {
      setMsg({ err: true, t: e.message ?? String(e) });
      return null;
    } finally { setBusy(false); }
  };
  const el = msg && <div className={'msg ' + (msg.err ? 'err' : 'ok')} role="status">{msg.t}</div>;
  return { run, busy, msg: el, setMsg };
}

/** Achica en el navegador lo que se ve en toda la página (logos, noticias, fotos): un logo de 4 MB gasta la cuota de Supabase */
async function lighter(file, folder) {
  if (!/^(logos|teams|sponsors|news|drivers|helmets|liveries)(\/|$)/.test(folder) || file.size < 300e3 || !/^image\/(png|jpeg|webp)$/.test(file.type)) return file;
  try {
    const bmp = await createImageBitmap(file), k = Math.min(1, (folder === 'logos' ? 900 : 1600) / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/webp', 0.88));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], blob.type === 'image/webp' ? 'imagen.webp' : 'imagen.png', { type: blob.type });
  } catch { return file; } // si el navegador no puede, va el original
}

export async function upload(original, folder) {
  const file = await lighter(original, folder);
  const ext = file.name.split('.').pop().toLowerCase();
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from('media').upload(path, file, { cacheControl: '31536000', upsert: false, contentType: file.type });
  if (error) throw error;
  return supabase.storage.from('media').getPublicUrl(path).data.publicUrl;
}

export function Field({ label, hint, children, id }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

export function ImageInput({ id, label, value, onChange, folder }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {value && <img src={value} alt="" style={{ height: 44, width: 'auto', background: 'var(--panel-2)' }} />}
        <input id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)} placeholder="https://… o subí un archivo" style={{ flex: 1, minWidth: 180 }} />
        <label className="btn small dark" style={{ cursor: 'pointer' }}>
          {busy ? 'Subiendo…' : 'Subir'}
          <input type="file" accept="image/*" className="sr-only" onChange={async (e) => {
            const f = e.target.files?.[0]; if (!f) return;
            setBusy(true); setErr(null);
            try { onChange(await upload(f, folder)); } catch (x) { setErr(x.message); }
            setBusy(false); e.target.value = '';
          }} />
        </label>
      </div>
      {err && <span className="hint" style={{ color: 'var(--red-ink)' }}>{err}</span>}
    </div>
  );
}

/** Convierte '' a null en un objeto antes de guardar. */
export const clean = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === '' ? null : v]));
