import { useEffect, useState } from 'react';
import { useBase } from '../../lib/data';
import { invalidate, must } from '../../lib/useQuery';
import { supabase } from '../../lib/supabase';
import { img } from '../../lib/img';
import { Loading } from '../../components/ui';
import { Field, upload } from './shared';
import { SHOTS, wipe } from '../../lib/placasF1';

/** Achica la foto. Con `person`: le saca el fondo si es liso y los bordes vacíos. Devuelve { url, blob, cut } (cut: quedó sin fondo) */
export async function prepare(file, person) {
  const src = URL.createObjectURL(file);
  try {
    const im = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
    const k = Math.min(1, 1600 / Math.max(im.width, im.height)); let c = document.createElement('canvas'); const w = (c.width = Math.round(im.width * k)), h = (c.height = Math.round(im.height * k));
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, w, h); let cut = false;
    if (person && w > 8 && h > 8) {
      const D = x.getImageData(0, 0, w, h), p = D.data;
      wipe(D, [[2, 2], [w - 3, 2]], 22); x.putImageData(D, 0, 0);
      let x0 = w, x1 = -1, y0 = h, y1 = -1, clear = 0;
      for (let q = 0; q < h; q++) for (let n = 0; n < w; n++) { if (p[(q * w + n) * 4 + 3] > 24) { if (n < x0) x0 = n; if (n > x1) x1 = n; if (q < y0) y0 = q; if (q > y1) y1 = q; } else clear++; }
      cut = clear > w * h * 0.05;
      if (x1 > x0 && y1 > y0) { const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1; o.getContext('2d').drawImage(c, -x0, -y0); c = o; }
    }
    // Safari no arma WebP: ahí sale PNG, que también guarda la transparencia
    const blob = await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('No se pudo leer esa imagen.'))), 'image/webp', 0.9));
    return { url: c.toDataURL('image/webp', 0.9), blob, cut };
  } finally { URL.revokeObjectURL(src); }
}

const HELP = { cuerpo: 'De frente, de la cabeza a los pies (o hasta la cintura).', cabeza: 'De frente, cortada en el cuello.', izquierda: 'Va cuando el piloto queda a la derecha de la placa.', derecha: 'Va cuando el piloto queda a la izquierda de la placa.', brazos: 'De frente, desde la cintura o entera. Es la que sale en la grilla de largada de la previa.' };

/** Las fotos de un piloto: se guardan en la página, las ven todos los admins. `onSaved`: que la página de arriba vuelva a pedir los datos */
export function DriverShots({ driver, onSaved }) {
  const [busy, setBusy] = useState(''), [msg, setMsg] = useState(null);
  // Lo recién guardado se muestra enseguida, sin esperar a que lleguen de nuevo los datos
  const [mine, setMine] = useState(null);
  useEffect(() => setMine(null), [driver.placa_photos]);
  const cur = mine ?? driver.placa_photos ?? {};
  const save = async (k, url) => {
    const now = await supabase.from('drivers').select('placa_photos').eq('id', driver.id).single().then(must); // por si otro admin cargó otra recién
    const next = { ...now.placa_photos }; if (url) next[k] = url; else delete next[k];
    const r = await supabase.from('drivers').update({ placa_photos: next }).eq('id', driver.id).select('id').then(must);
    if (!r.length) throw new Error('Sólo un admin puede cambiar las fotos.');
    setMine(next); invalidate(); onSaved?.();
  };
  const put = async (k, file) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) { setMsg({ err: true, t: 'Ese archivo no es una imagen.' }); return; }
    setBusy(k); setMsg(null);
    try {
      const { blob, cut } = await prepare(file, true).catch(() => { throw new Error('No se pudo leer esa imagen. Probá con PNG, JPG o WebP.'); });
      await save(k, await upload(new File([blob], `${k}.${blob.type.split('/')[1]}`, { type: blob.type }), `placas/${driver.id}`));
      setMsg(cut ? { t: `${SHOTS[k]}: cargada.` } : { err: true, t: `${SHOTS[k]}: cargada, pero tiene fondo y se va a ver un recuadro. Subila sin fondo (PNG) o con fondo de un solo color.` });
    } catch (e) { setMsg({ err: true, t: e.message ?? 'No se pudo cargar.' }); }
    setBusy('');
  };
  const drop = async (k) => { setBusy(k); setMsg(null); try { await save(k, null); setMsg({ t: `${SHOTS[k]}: sacada.` }); } catch (e) { setMsg({ err: true, t: e.message }); } setBusy(''); };
  return (
    <div>
      <div className="shots">
        {Object.entries(SHOTS).map(([k, l]) => (
          <div key={k} className="shot">
            <div className="shot-img">{cur[k] ? <img src={img(cur[k], 400)} alt={`${driver.name}: ${l.toLowerCase()}`} loading="lazy" /> : <span className="faint">Sin foto</span>}</div>
            <strong>{l}</strong><span className="hint">{HELP[k]}</span>
            <div className="btn-row">
              <label className="btn small dark" style={{ cursor: 'pointer' }}>{busy === k ? 'Cargando…' : cur[k] ? 'Cambiar' : 'Subir'}<input type="file" accept="image/*" className="sr-only" aria-label={`${l} de ${driver.name}`} disabled={!!busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; put(k, f); }} /></label>
              {cur[k] && <button type="button" className="btn small ghost" disabled={!!busy} onClick={() => drop(k)}>Sacar</button>}
            </div>
          </div>
        ))}
      </div>
      {msg && <div className={`msg ${msg.err ? 'err' : 'ok'}`} role="status">{msg.t}</div>}
    </div>
  );
}

/** Panel → Placas → Fotos de los pilotos */
export default function PlacasFotos() {
  const base = useBase(), b = base.data;
  const [id, setId] = useState('');
  if (!b) return <Loading rows={6} />;
  const list = [...b.drivers].sort((x, y) => (y.active ? 1 : 0) - (x.active ? 1 : 0) || x.name.localeCompare(y.name, 'es')), n = (d) => Object.keys(d.placa_photos ?? {}).length;
  const d = b.driver[id] ?? list[0];
  return (
    <section className="panel pad">
      <h2 className="h3">Fotos de los pilotos</h2>
      <p className="faint">Cada placa elige sola la que mejor queda. Lo ideal es un PNG sin fondo; si el fondo es de un solo color, se saca solo.</p>
      <Field label="Piloto" id="pfo-d"><select id="pfo-d" value={d?.id ?? ''} onChange={(e) => setId(e.target.value)}>{list.map((x) => <option key={x.id} value={x.id}>{x.name}{n(x) ? ` (${n(x)} de ${Object.keys(SHOTS).length})` : ''}</option>)}</select></Field>
      {d && <DriverShots key={d.id} driver={d} onSaved={base.refresh} />}
    </section>
  );
}
