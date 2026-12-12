import { useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useBase } from '../../lib/data';
import { slugify } from '../../lib/format';
import { Loading } from '../../components/ui';
import { useSaver, Field, clean } from './shared';
import { useQuery, must } from '../../lib/useQuery';
import DrsZones from '../../components/DrsZones';

function TrackPreview({ path, viewBox, drs }) {
  let zones = [];
  try { zones = JSON.parse(drs || '[]'); } catch { /* JSON incompleto mientras se escribe */ }
  const vb = (viewBox || '0 0 1000 600').split(/[\s,]+/).map(Number);
  const scale = Math.max(vb[2] || 1000, vb[3] || 600) / 1000;
  if (!path) return <div className="track-preview slot" style={{ minHeight: 0 }}>Sin trazado cargado</div>;
  return (
    <div className="track-preview">
      <svg viewBox={viewBox || '0 0 1000 600'} role="img" aria-label="Vista previa del trazado" preserveAspectRatio="xMidYMid meet"><path d={path} /><DrsZones d={path} zones={zones} scale={scale} /></svg>
    </div>
  );
}

const KIND = { velocidad: 'Velocidad (premia poco drag y potencia)', mixto: 'Mixto', lento: 'Lento (premia carga y grip)' };

// La base admite longitud hasta 99,999 km y vuelta base hasta 999,999 s: si alguien carga metros,
// milisegundos o "1:30.500", se convierte acá en vez de fallar con "numeric field overflow".
function toKm(v) {
  if (v === '' || v == null) return null;
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round((n >= 100 ? n / 1000 : n) * 1000) / 1000; // 5412 (metros) → 5,412 km
}
function toSeconds(v) {
  if (v === '' || v == null) return null;
  const t = String(v).trim().replace(',', '.');
  const m = t.match(/^(\d+):(\d+(?:\.\d+)?)$/); // 1:30.500
  const n = m ? Number(m[1]) * 60 + Number(m[2]) : Number(t);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round((n >= 1000 ? n / 1000 : n) * 1000) / 1000; // 90500 (ms) → 90,5 s
}

export default function CircuitsAdmin() {
  const base = useBase();
  const [edit, setEdit] = useState(null);
  const s = useSaver();
  if (!base.data) return <Loading />;
  const b = base.data;
  const set = (k) => (e) => setEdit({ ...edit, [k]: e.target.value });
  const setTyre = (k) => (e) => setEdit({ ...edit, tyre_life: { ...(edit.tyre_life ?? {}), [k]: e.target.value } });
  // Duración de neumáticos: se carga en % de la carrera simulada; la vista puede mostrar vueltas
  // (convertidas con las vueltas reales del circuito × el % de distancia del reglamento).
  const [tyreUnit, setTyreUnit] = useState('pct');
  const stQ = useQuery('settings', async () => supabase.from('settings').select('*').single().then(must));
  const distPct = Number(stQ.data?.race_distance_pct) || 28;
  const simLaps = Math.max(1, Math.round((Number(edit?.laps) || 57) * distPct / 100));
  const tyreShown = (k) => {
    const v = edit?.tyre_life?.[k];
    if (v === '' || v == null) return '';
    const p = Number(v);
    if (!Number.isFinite(p)) return '';
    return tyreUnit === 'pct' ? String(p) : String(Math.round((p / 100) * simLaps * 10) / 10);
  };
  const setTyreUnitVal = (k) => (e) => {
    const v = e.target.value;
    if (v === '' || tyreUnit === 'pct') return setTyre(k)(e);
    const n = Number(String(v).replace(',', '.'));
    if (!Number.isFinite(n)) return;
    setEdit({ ...edit, tyre_life: { ...(edit.tyre_life ?? {}), [k]: String(Math.round((n / simLaps) * 1000) / 10) } });
  };

  const fromSvg = async (file) => {
    const text = await file.text();
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const svg = doc.querySelector('svg');
    const paths = [...doc.querySelectorAll('path')].map((p) => p.getAttribute('d')).filter(Boolean);
    if (!paths.length) { s.setMsg({ err: true, t: 'El SVG no tiene ningún <path>. Exportalo como trazo.' }); return; }
    const longest = paths.sort((a, c) => c.length - a.length)[0];
    let vb = svg?.getAttribute('viewBox');
    if (!vb && svg?.getAttribute('width')) vb = `0 0 ${parseFloat(svg.getAttribute('width'))} ${parseFloat(svg.getAttribute('height'))}`;
    setEdit({ ...edit, layout_path: longest, layout_viewbox: vb ?? '' });
  };

  const save = async (e) => {
    e.preventDefault();
    let drs;
    try { drs = JSON.parse(edit.drs_zones || '[]'); } catch { s.setMsg({ err: true, t: 'Las zonas de DRS no son JSON válido.' }); return; }
    const corners = edit.corners.split('\n').map((x) => x.trim()).filter(Boolean);
    const tyreLife = {};
    for (const k of ['S', 'M', 'H', 'I', 'W']) {
      const v = Number(String(edit.tyre_life?.[k] ?? '').trim().replace(',', '.'));
      if (Number.isFinite(v) && v > 0) tyreLife[k] = Math.min(2, Math.max(0.05, v / 100));
    }
    const row = clean({
      name: edit.name.trim(), country: edit.country, city: edit.city, kind: edit.kind,
      length_km: toKm(edit.length_km), laps: edit.laps ? Number(edit.laps) : null,
      overtaking: Number(edit.overtaking), base_lap_s: toSeconds(edit.base_lap_s),
      pit_loss_s: edit.pit_loss_s ? Number(edit.pit_loss_s) : null, turns: edit.turns ? Number(edit.turns) : null,
      layout_path: edit.layout_path, layout_viewbox: edit.layout_viewbox, drs_zones: drs, corners,
      ...(Object.keys(tyreLife).length ? { tyre_life: tyreLife } : {}),
    });
    const ok = edit.id ? await s.run(() => supabase.from('circuits').update(row).eq('id', edit.id))
      : await s.run(() => supabase.from('circuits').insert({ ...row, slug: slugify(row.name) }));
    if (ok) { base.reload(); setEdit(null); }
  };

  return (
    <div className="grid side">
      <div className="grid">
        <div><button className="btn" onClick={() => setEdit({ name: '', kind: 'mixto', overtaking: 50, drs_zones: '[]', corners: '', pit_loss_s: '', turns: '', tyre_life: {} })}>Nuevo circuito</button></div>
        {s.msg}
        <div className="list-admin">
          {b.circuits.map((c) => (
            <div key={c.id}>
              <span><strong>{c.name}</strong> <span className="muted">{c.country}</span> {c.layout_path ? <span className="tag">con trazado</span> : <span className="tag red">sin trazado</span>}</span>
              <button className="btn small dark" onClick={() => setEdit({ ...c, country: c.country ?? '', city: c.city ?? '', length_km: c.length_km ?? '', laps: c.laps ?? '', base_lap_s: c.base_lap_s ?? '', pit_loss_s: c.pit_loss_s ?? '', turns: c.turns ?? '', layout_path: c.layout_path ?? '', layout_viewbox: c.layout_viewbox ?? '', drs_zones: JSON.stringify(c.drs_zones), tyre_life: Object.fromEntries(['S', 'M', 'H', 'I', 'W'].map((k) => [k, c.tyre_life?.[k] != null ? String(Math.round(Number(c.tyre_life[k]) * 1000) / 10) : ''])), corners: (c.corners ?? []).map((x) => (typeof x === 'string' ? x : x?.nombre ?? x?.name ?? '')).filter(Boolean).join('\n') })}>Editar</button>
            </div>
          ))}
        </div>
      </div>
      {edit && (
        <form className="panel pad form" onSubmit={save}>
          <h2 className="h3">{edit.id ? `Editar ${edit.name}` : 'Nuevo circuito'}</h2>
          <Field id="cn" label="Nombre"><input id="cn" required value={edit.name} onChange={set('name')} /></Field>
          <div className="form-row">
            <Field id="cc" label="País"><input id="cc" value={edit.country} onChange={set('country')} /></Field>
            <Field id="cci" label="Ciudad"><input id="cci" value={edit.city} onChange={set('city')} /></Field>
          </div>
          <div className="form-row">
            <Field id="clen" label="Longitud (km)" hint="Ej. 5.412. Si ponés metros (5412) se convierte solo."><input id="clen" type="number" step="0.001" value={edit.length_km} onChange={set('length_km')} /></Field>
            <Field id="claps" label="Vueltas reales"><input id="claps" type="number" value={edit.laps} onChange={set('laps')} /></Field>
            <Field id="cbl" label="Vuelta base (s)" hint="Una vuelta rápida en seco, en segundos (90.5) o 1:30.500. 90 si falta."><input id="cbl" inputMode="decimal" value={edit.base_lap_s} onChange={set('base_lap_s')} /></Field>
          </div>
          <div className="form-row">
            <Field id="cpl" label="Pérdida en boxes (s)" hint="Pasar por el pit lane, sin la detención. 21 si falta."><input id="cpl" type="number" step="0.1" min="5" max="60" value={edit.pit_loss_s} onChange={set('pit_loss_s')} /></Field>
            <Field id="ctu" label="Cantidad de curvas"><input id="ctu" type="number" min="1" max="40" value={edit.turns} onChange={set('turns')} /></Field>
          </div>
          <div className="form-row" style={{ alignItems: 'end' }}>
            <Field id="tlu" label="Duración de neumáticos en" hint={tyreUnit === 'laps' ? `Convertido a ${simLaps} vueltas de carrera simulada (${distPct} % de las reales).` : 'Porcentaje de la carrera simulada hasta el bajón.'}>
              <select id="tlu" value={tyreUnit} onChange={(e) => setTyreUnit(e.target.value)}><option value="pct">% de la carrera</option><option value="laps">Vueltas</option></select>
            </Field>
          </div>
          <div className="form-row">
            <Field id="tlS" label={`Blando (${tyreUnit === 'pct' ? '%' : 'vueltas'})`} hint={tyreUnit === 'pct' ? 'Def. 30' : `Def. ${Math.round(simLaps * 0.3)}`}><input id="tlS" type="number" min="5" max="200" step="1" value={tyreShown('S')} onChange={setTyreUnitVal('S')} placeholder={tyreUnit === 'pct' ? '30' : String(Math.round(simLaps * 0.3))} /></Field>
            <Field id="tlM" label={`Medio (${tyreUnit === 'pct' ? '%' : 'vueltas'})`} hint={tyreUnit === 'pct' ? 'Def. 50' : `Def. ${Math.round(simLaps * 0.5)}`}><input id="tlM" type="number" min="5" max="200" step="1" value={tyreShown('M')} onChange={setTyreUnitVal('M')} placeholder={tyreUnit === 'pct' ? '50' : String(Math.round(simLaps * 0.5))} /></Field>
            <Field id="tlH" label={`Duro (${tyreUnit === 'pct' ? '%' : 'vueltas'})`} hint={tyreUnit === 'pct' ? 'Def. 72' : `Def. ${Math.round(simLaps * 0.72)}`}><input id="tlH" type="number" min="5" max="200" step="1" value={tyreShown('H')} onChange={setTyreUnitVal('H')} placeholder={tyreUnit === 'pct' ? '72' : String(Math.round(simLaps * 0.72))} /></Field>
            <Field id="tlI" label={`Intermedio (${tyreUnit === 'pct' ? '%' : 'vueltas'})`} hint={tyreUnit === 'pct' ? 'Def. 60' : `Def. ${Math.round(simLaps * 0.6)}`}><input id="tlI" type="number" min="5" max="200" step="1" value={tyreShown('I')} onChange={setTyreUnitVal('I')} placeholder={tyreUnit === 'pct' ? '60' : String(Math.round(simLaps * 0.6))} /></Field>
            <Field id="tlW" label={`Lluvia (${tyreUnit === 'pct' ? '%' : 'vueltas'})`} hint={tyreUnit === 'pct' ? 'Def. 80' : `Def. ${Math.round(simLaps * 0.8)}`}><input id="tlW" type="number" min="5" max="200" step="1" value={tyreShown('W')} onChange={setTyreUnitVal('W')} placeholder={tyreUnit === 'pct' ? '80' : String(Math.round(simLaps * 0.8))} /></Field>
          </div>
          <p className="faint" style={{ margin: 0, fontSize: '0.85rem' }}>Vacío = valor por defecto del motor. Se guarda siempre como % de la carrera simulada: ej. duro 72 % en una carrera de 42 vueltas ≈ hasta la vuelta 30 antes del bajón.</p>
          <p className="faint" style={{ margin: 0, fontSize: '0.85rem' }}>La carrera simulada dura el % de vueltas reales que diga el Reglamento (por defecto 28 %).</p>
          <Field id="ck" label="Tipo">
            <select id="ck" value={edit.kind} onChange={set('kind')}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          </Field>
          <Field id="cov" label={`Dificultad de adelantar: ${edit.overtaking}`} hint="0 = muy fácil, 100 = Mónaco."><input id="cov" type="range" min="0" max="100" value={edit.overtaking} onChange={set('overtaking')} /></Field>
          <div className="field">
            <span className="lbl">Trazado 2D</span>
            <TrackPreview path={edit.layout_path} viewBox={edit.layout_viewbox} drs={edit.drs_zones} />
            <p className="faint" style={{ fontSize: '0.8rem', margin: '4px 0 0' }}>En verde, las zonas de DRS. Cada cambio del trazado o de las zonas guarda una versión nueva: las sesiones ya corridas siguen mostrando la versión con la que se corrieron.</p>
            <label className="btn small dark" style={{ cursor: 'pointer', justifySelf: 'start', marginTop: 8 }}>
              Subir SVG<input type="file" accept=".svg,image/svg+xml" className="sr-only" onChange={(e) => e.target.files[0] && fromSvg(e.target.files[0])} />
            </label>
          </div>
          <Field id="cp" label="Path SVG (atributo d)" hint="Se completa solo al subir el SVG. Un único trazo cerrado."><textarea id="cp" rows={4} value={edit.layout_path} onChange={set('layout_path')} style={{ fontFamily: 'monospace', fontSize: '0.8rem' }} /></Field>
          <Field id="cvb" label="viewBox"><input id="cvb" value={edit.layout_viewbox} onChange={set('layout_viewbox')} placeholder="0 0 1000 600" /></Field>
          <Field id="cdrs" label="Zonas de DRS (JSON)" hint='Fracciones de vuelta: [{"desde":0.92,"hasta":0.08}]'><input id="cdrs" value={edit.drs_zones} onChange={set('drs_zones')} /></Field>
          <Field id="ccor" label="Curvas con nombre (para el minuto a minuto)" hint={'Una por línea, como se lee después de "en": la curva 1, la chicana Ascari, la Parabólica. Si no cargás ninguna se usa "la curva N".'}><textarea id="ccor" rows={4} value={edit.corners} onChange={set('corners')} /></Field>
          <div className="btn-row"><button className="btn" disabled={s.busy}>Guardar</button><button type="button" className="btn ghost" onClick={() => setEdit(null)}>Cancelar</button></div>
        </form>
      )}
    </div>
  );
}
