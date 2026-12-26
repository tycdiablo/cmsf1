import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { lazyPage } from '../../lib/lazyPage';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { useBase } from '../../lib/data';
import { smoothTrail } from '../../lib/glide';
import { trackFor } from '../../lib/track';
import { replay, ENGINE_VERSION } from '../../sim/live';
import { Loading } from '../../components/ui';
import { supabase } from '../../lib/supabase';

const Map3D = lazyPage(() => import('../../components/Map3D'));

/**
 * Laboratorio 3D (admins, /laboratorio-3d?c=slug): corre una carrera con el motor real en el navegador y alimenta el
 * mapa como lo hace la transmisión (datos a saltos, 5 por segundo). Sirve para probar circuitos, modelos 3D, trazados,
 * cámaras, HUD y sonido sin esperar una carrera en vivo. No guarda nada.
 */
export default function Track3DLab() {
  const { me, loading } = useAuth();
  const allowed = import.meta.env.DEV || me?.role === 'admin';
  const base = useBase();
  const [params, setParams] = useSearchParams();
  const slug = params.get('c') ?? 'sakhir';
  const speed = Number(params.get('x') ?? 1);
  const b = base.data;
  const circuit0 = b?.circuits.find((c) => c.slug === slug);
  // Trazado de prueba: un path SVG pegado a mano (no se guarda; para guardarlo, Panel → Circuitos)
  const [draft, setDraft] = useState({ d: '', vb: '' });
  const [over, setOver] = useState(null);
  useEffect(() => { setOver(null); setDraft({ d: '', vb: '' }); }, [slug]);
  const circuit = circuit0 && over ? { ...circuit0, layout_path: over.d, layout_viewbox: over.vb || circuit0.layout_viewbox } : circuit0;
  const laps = Number(params.get('laps') ?? 6);
  const seed = params.get('seed') ?? 'ab12ab12ab12ab12ab12ab12ab12ab12';
  const setParam = (k, v) => { const n = new URLSearchParams(params); n.set(k, v); setParams(n); };
  const sim = useMemo(() => {
    if (!b || !circuit) return null;
    // Pilotos y equipos reales de ahora (nombres, colores y logos); si falta alguno, se completa con genéricos
    const teams = b.teams.filter((t) => t.active && !t.merged_into).slice(0, 11);
    const real = b.drivers.filter((d) => d.active && teams.some((t) => t.id === d.team_id));
    const drivers = teams.flatMap((t, k) => {
      const mine = real.filter((d) => d.team_id === t.id).slice(0, 2);
      return [0, 1].map((j) => { const d = mine[j]; return { id: d?.id ?? 100000 + k * 2 + j, name: d?.name ?? `Piloto ${k * 2 + j + 1}`, team_id: t.id, rating: Number(d?.rating) || 70 + ((k * 7 + j * 3) % 20), number: d?.number ?? k * 2 + j + 1 }; });
    });
    const input = {
      engine: ENGINE_VERSION, race: { id: 1, name: 'Laboratorio', round: 1, sprint: false, session: 'carrera' },
      circuit: { slug, name: circuit.name, laps, real_laps: circuit.laps ?? 50, base_lap_ms: Number(circuit.base_lap_s ?? 90) * 1000, kind: 'mixto', overtaking: 55, pit_loss_ms: 21000, corners: ['la 1'], turns: 12 },
      weather: { air_c: 24, track_c: 35, wind_kmh: 5, wind_dir: 90, humidity: 40, rain_prob: 0 },
      teams: teams.map((t) => ({ id: t.id, name: t.name })), drivers,
      cars: teams.map((t, k) => ({ team_id: t.id, power: 40 + k * 3, drag: 50, downforce: 45 + k * 2, grip: 50, efficiency: 50, tyre_wear: 50, reliability: 40, pit_crew: 50 })),
      features: { race_v2: true, wear_v2: true, tyre_wear: true, sc_v2: true, luck_v2: true, react_v1: true, realism_v1: true },
      physics: { drs: true, dirty: true, evo: true },
    };
    const out = replay(input, seed, []);
    // Líneas de cronometraje de cada auto (hora en que cruza cada tercio)
    const lines = new Map();
    for (const d of drivers) {
      const rows = out.laps.filter((r) => r.driver_id === d.id).sort((x, y) => x.lap - y.lap);
      const L = [];
      for (const r of rows) { if (r.status === 'dnf' || r.lap_ms == null) break; let a = r.total_ms - r.lap_ms; for (let k2 = 0; k2 < 3; k2++) { L.push([3 * (r.lap - 1) + k2, a]); a += r.secs[k2]; } }
      const last = rows.filter((r) => r.status !== 'dnf').at(-1); if (last) L.push([3 * last.lap, last.total_ms]);
      lines.set(d.id, { L, pits: new Set(rows.filter((r, i) => i > 0 && r.tyre_age === 0).map((r) => r.lap)) });
    }
    const info = Object.fromEntries(drivers.map((d) => { const t = b.team[d.team_id]; const dd = b.driver[d.id]; return [d.id, { ...d, team: t, color: t?.color_primary ?? '#888', code: dd?.code ?? undefined, num: d.number, helmet3d: dd?.helmet_3d_url }]; }));
    const paths = new Map([...lines].map(([id, { L }]) => [id, L.map(([g, a], i) => [g / 3, i ? a : 0])]));
    return { input, out, lines, paths, info, end: Math.max(...out.laps.map((r) => r.total_ms)) };
  }, [b, circuit, slug, laps, seed]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ajustes de la trazada 3D (tabla track_3d_tweaks): se prueban acá y, si quedan bien, se guardan para todos
  const [tw, setTw] = useState(EMPTY_TW);
  const [savedTw, setSavedTw] = useState(null);
  const [tryTw, setTryTw] = useState(undefined); // undefined = el mapa usa lo guardado
  const [twMsg, setTwMsg] = useState('');
  const [mapKey, setMapKey] = useState(0);
  useEffect(() => {
    let alive = true;
    setTryTw(undefined); setTwMsg('');
    supabase.from('track_3d_tweaks').select('data, updated_by_name, updated_at').eq('slug', slug).maybeSingle().then(({ data, error }) => {
      if (!alive) return;
      if (error) { setTwMsg('No se pudieron leer los ajustes guardados (¿falta aplicar la migración 107?).'); setSavedTw(null); setTw(EMPTY_TW); return; }
      setSavedTw(data ?? null); setTw(fromData(data?.data));
    });
    return () => { alive = false; };
  }, [slug]);
  const probar = () => { setTryTw(toData(tw)); setMapKey((k) => k + 1); setTwMsg('Probando (no se guardó).'); };
  const guardar = async (data) => {
    setTwMsg('Guardando…');
    const { data: row, error } = await supabase.from('track_3d_tweaks').upsert({ slug, data }).select('data, updated_by_name, updated_at').single();
    if (error) { setTwMsg(`No se pudo guardar: ${error.message}`); return; }
    setSavedTw(row); setTw(fromData(row.data)); setTryTw(undefined); setMapKey((k) => k + 1);
    setTwMsg('Guardado: ya se ve así en las transmisiones (al volver a abrir el mapa).');
  };
  const setFix = (k, v) => setTw({ ...tw, fix: { ...tw.fix, [k]: v } });
  const setSec = (i, k, v) => setTw({ ...tw, sections: tw.sections.map((x, j) => (j === i ? { ...x, [k]: v } : x)) });

  const carsRef = useRef([]);
  const [t, setT] = useState(0);
  const [lead, setLead] = useState(null);
  const t0 = useRef(performance.now());
  // Arranca 7 s antes de la largada para ver el semáforo
  const lightsOut = useRef(null);
  useEffect(() => { t0.current = performance.now(); lightsOut.current = Date.now() + 7000 / speed; }, [sim]); // eslint-disable-line react-hooks/exhaustive-deps
  // Datos a saltos, como en la transmisión (5 por segundo)
  useEffect(() => {
    if (!sim) return undefined;
    const id = setInterval(() => {
      const now = Math.max(0, Math.min(sim.end, (performance.now() - t0.current) * speed - 7000));
      setT(now);
      const list = [];
      for (const [id2, { L, pits }] of sim.lines) {
        if (!L.length) continue;
        let p = 0, pit = false;
        for (let i = L.length - 1; i >= 0; i--) if (L[i][1] <= now) { const nx = L[i + 1]; p = nx ? (L[i][0] + (now - L[i][1]) / (nx[1] - L[i][1])) / 3 : L[i][0] / 3; break; }
        const lap = Math.floor(p) + 1;
        if (pits.has(lap) && p % 1 > 0.93) pit = true;
        if (pits.has(lap - 1) && p % 1 < 0.06) pit = true;
        list.push({ id: id2, at: (x) => (x <= 0 ? 0 : smoothTrail(sim.paths.get(id2), Math.min(x, sim.end))), prog: p, kind: L.at(-1)[1] < now && !sim.out.laps.some((r) => r.driver_id === id2 && r.status === 'fin') ? 'dnf' : pit ? 'pit' : 'run' });
      }
      list.sort((a, c) => c.prog - a.prog).forEach((c, i, arr) => {
        c.pos = i + 1;
        const lapMs = sim.input.circuit.base_lap_ms;
        c.gapMs = i ? (arr[0].prog - c.prog) * lapMs : 0;
        c.intMs = i ? (arr[i - 1].prog - c.prog) * lapMs : 0;
        const lr = sim.out.laps.filter((r) => r.driver_id === c.id && r.total_ms <= now).at(-1);
        c.tyre = lr?.tyre ?? 'M'; c.age = lr?.tyre_age ?? 0;
      });
      carsRef.current = list;
      if (import.meta.env.DEV) window.__labCars = list; // para las pruebas automáticas
      if (list[0]) setLead({ pct: ((list[0].prog % 1) * 100).toFixed(1), name: sim.info[list[0].id]?.name });
    }, 200);
    return () => clearInterval(id);
  }, [sim, speed]);

  if (loading || !b) return <div className="wrap section"><Loading /></div>;
  if (!allowed) return <div className="wrap section"><h1 className="h2">Laboratorio 3D</h1><p className="muted">Es una herramienta para admins.</p></div>;
  return (
    <div className="wrap section">
      <h1 className="h2">Laboratorio 3D</h1>
      <p className="lede" style={{ marginTop: 4 }}>Corre una carrera de prueba con el motor real, sólo en tu navegador (no se guarda nada). Sirve para revisar el modelo 3D de cada circuito, la trazada, las cámaras, los HUD y el sonido.</p>
      <div className="btn-row" style={{ flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <label>Circuito <select value={slug} onChange={(e) => setParams({ c: e.target.value })}>
          {b.circuits.map((c) => <option key={c.id} value={c.slug}>{c.name}</option>)}
        </select></label>
        <label>Vueltas <select value={laps} onChange={(e) => setParam('laps', e.target.value)}>{[3, 6, 10, 20].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        <label>Velocidad <select value={speed} onChange={(e) => setParam('x', e.target.value)}>{[1, 2, 4, 10].map((n) => <option key={n} value={n}>×{n}</option>)}</select></label>
        <button type="button" className="btn small ghost" onClick={() => setParam('seed', Math.random().toString(16).slice(2).padEnd(32, '0').slice(0, 32))}>Otra carrera</button>
        <button type="button" className="btn small ghost" onClick={() => { t0.current = performance.now(); }}>Reiniciar</button>
        <span className="faint">t = {(t / 1000).toFixed(1)} s · {sim?.out.events.length ?? 0} eventos{lead && <> · puntero ({lead.name}) en el <strong>{lead.pct} %</strong> de la vuelta</>}</span>
      </div>
      {sim && circuit && (
        <Suspense fallback={<Loading />}>
          <Map3D key={`${slug}:${over ? 'x' : 'o'}:${mapKey}`} tweaks={tryTw} track={trackFor(circuit)} circuitSlug={slug} baseLapMs={sim.input.circuit.base_lap_ms} timing="sector" events={params.get('sc') ? [...sim.out.events.map((e, i) => ({ ...e, t: e.t_ms ?? e.t, seq: i })), { kind: 'sc', t: 9000, seq: 9001, text: 'Safety Car (prueba)' }, { kind: 'green', t: 40000, seq: 9002, text: 'Relargada (prueba)' }].sort((a2, b2) => a2.t - b2.t) : sim.out.events.map((e, i) => ({ ...e, t: e.t_ms ?? e.t, seq: i }))} simT={t}
            clock={params.get('viejo') ? undefined : () => ({ t: Math.max(0, Math.min(sim.end, (performance.now() - t0.current) * speed - 7000)), rate: performance.now() - t0.current > 7000 / speed ? speed : 0 })}
            lengthKm={circuit.length_km} carsRef={carsRef} info={sim.info} totalLaps={sim.input.circuit.laps} lightsOutAt={lightsOut.current} session="carrera" raceName="GP del Laboratorio" initialMode={params.get('cam') ?? 'director'} />
        </Suspense>
      )}
      <details className="panel pad" style={{ marginTop: 16 }}>
        <summary><strong>Arreglar la trazada 3D de este circuito</strong>{savedTw && Object.keys(savedTw.data ?? {}).length > 0 && <span className="faint"> · tiene ajustes guardados</span>}</summary>
        <p className="faint" style={{ fontSize: '0.85rem' }}>Si algún día un circuito se ve roto (autos fuera del asfalto, atravesando muros, el modelo corrido),
          se arregla desde acá sin tocar el código: <strong>Probar</strong> lo muestra sólo en esta página; <strong>Guardar para todos</strong> lo aplica
          en las transmisiones. Para ubicar un tramo, mirá en qué <strong>%</strong> de la vuelta va el puntero (arriba) cuando pasa por la zona rota.
          + = a la derecha del sentido de marcha, − = a la izquierda.</p>
        <div className="btn-row" style={{ flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
          <label><input type="checkbox" checked={tw.model} onChange={(e) => setTw({ ...tw, model: e.target.checked })} /> Usar el modelo 3D (si lo apagás, se ve la pista simple)</label>
          <label>Margen de la trazada al borde (m) <input type="number" step="0.1" min="0" max="5" style={{ width: 70 }} value={tw.margin} placeholder="1" onChange={(e) => setTw({ ...tw, margin: e.target.value })} /></label>
        </div>
        <p style={{ margin: '12px 0 4px' }}><strong>Mover el modelo 3D</strong> <span className="faint">(gira y escala alrededor del centro del circuito)</span></p>
        <div className="btn-row" style={{ flexWrap: 'wrap', gap: 10 }}>
          {[['rot', 'Giro (°)', 0.1], ['s', 'Escala', 0.001], ['x', 'X (m)', 0.5], ['z', 'Z (m)', 0.5], ['y', 'Altura (m)', 0.1]].map(([k, lab, st]) => (
            <label key={k}>{lab} <input type="number" step={st} style={{ width: 80 }} value={tw.fix[k]} placeholder={k === 's' ? '1' : '0'} onChange={(e) => setFix(k, e.target.value)} /></label>
          ))}
        </div>
        <p style={{ margin: '12px 0 4px' }}><strong>Tramos</strong> <span className="faint">(desde/hasta en % de la vuelta; puede cruzar la meta, ej. 97 → 3)</span></p>
        {tw.sections.map((x, i) => (
          <div key={i} className="btn-row" style={{ flexWrap: 'wrap', gap: 8, marginBottom: 6 }}>
            <label>Desde % <input type="number" step="0.1" min="0" max="100" style={{ width: 70 }} value={x.from} onChange={(e) => setSec(i, 'from', e.target.value)} /></label>
            <label>Hasta % <input type="number" step="0.1" min="0" max="100" style={{ width: 70 }} value={x.to} onChange={(e) => setSec(i, 'to', e.target.value)} /></label>
            <label title="Corre la pista entera (autos, bordes y trazada) para que coincida con el asfalto del modelo">Correr el eje (m) <input type="number" step="0.5" style={{ width: 70 }} value={x.axis} onChange={(e) => setSec(i, 'axis', e.target.value)} /></label>
            <label title="Corre sólo la línea por donde van los autos (queda siempre dentro del asfalto)">Correr la trazada (m) <input type="number" step="0.5" style={{ width: 70 }} value={x.line} onChange={(e) => setSec(i, 'line', e.target.value)} /></label>
            <button type="button" className="btn small ghost" onClick={() => setTw({ ...tw, sections: tw.sections.filter((_, j) => j !== i) })}>Quitar</button>
          </div>
        ))}
        <button type="button" className="btn small ghost" disabled={tw.sections.length >= 30} onClick={() => setTw({ ...tw, sections: [...tw.sections, { from: lead?.pct ?? '', to: lead ? Math.min(100, Number(lead.pct) + 3).toFixed(1) : '', axis: '', line: '' }] })}>+ Agregar tramo</button>
        <div className="btn-row" style={{ marginTop: 12, flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn small" onClick={probar}>Probar</button>
          <button type="button" className="btn small" disabled={me?.role !== 'admin'} onClick={() => guardar(toData(tw))}>Guardar para todos</button>
          <button type="button" className="btn small ghost" onClick={() => { setTw(fromData(savedTw?.data)); setTryTw(undefined); setMapKey((k) => k + 1); setTwMsg(''); }}>Volver a lo guardado</button>
          <button type="button" className="btn small ghost" disabled={me?.role !== 'admin' || !savedTw || !Object.keys(savedTw.data ?? {}).length}
            onClick={() => { if (window.confirm('¿Sacar todos los ajustes guardados de este circuito? Vuelve a verse como viene en el archivo del circuito.')) guardar({}); }}>Sacar los ajustes guardados</button>
        </div>
        {twMsg && <p className="faint" style={{ marginTop: 6 }}>{twMsg}</p>}
        {savedTw?.updated_at && Object.keys(savedTw.data ?? {}).length > 0 && <p className="faint" style={{ fontSize: '0.8rem' }}>Último ajuste guardado por {savedTw.updated_by_name ?? 'un admin'} el {new Date(savedTw.updated_at).toLocaleString('es-AR')}.</p>}
      </details>
      <details className="panel pad" style={{ marginTop: 16 }}>
        <summary><strong>Probar otro trazado (SVG)</strong></summary>
        <p className="faint" style={{ fontSize: '0.85rem' }}>Pegá el atributo <code>d</code> del path y, si querés, el viewBox. Se ve sólo acá, no se guarda: para usarlo en la página, cargalo en Panel → Circuitos.
          Ojo: si el circuito tiene modelo 3D y el largo del trazado nuevo no coincide (±1 %), el modelo no se carga y se ve la pista simple.</p>
        <textarea rows={4} style={{ width: '100%', fontFamily: 'monospace', fontSize: '0.8rem' }} placeholder="M 100 200 C ..." value={draft.d} onChange={(e) => setDraft({ ...draft, d: e.target.value })} />
        <div className="btn-row" style={{ marginTop: 6 }}>
          <input placeholder="viewBox (ej. 0 0 1000 600)" value={draft.vb} onChange={(e) => setDraft({ ...draft, vb: e.target.value })} />
          <button type="button" className="btn small" disabled={!draft.d.trim()} onClick={() => setOver({ d: draft.d.trim(), vb: draft.vb.trim() })}>Probar</button>
          {over && <button type="button" className="btn small ghost" onClick={() => setOver(null)}>Volver al de la base</button>}
        </div>
      </details>
      <p className="faint" style={{ marginTop: 10 }}><Link to="/admin">← Volver al panel</Link></p>
    </div>
  );
}

const EMPTY_TW = { model: true, margin: '', fix: { rot: '', s: '', x: '', z: '', y: '' }, sections: [] };
const str = (v) => (v == null ? '' : String(v));
function fromData(d) {
  if (!d || typeof d !== 'object') return EMPTY_TW;
  const f = d.fix ?? {};
  return {
    model: d.model !== false, margin: str(d.margin),
    fix: { rot: str(f.rot), s: str(f.s), x: str(f.x), z: str(f.z), y: str(f.y) },
    sections: Array.isArray(d.sections) ? d.sections.map((x) => ({ from: str(x.from), to: str(x.to), axis: str(x.axis), line: str(x.line) })) : [],
  };
}
// Sólo se guardan los números que se cargaron (vacío = sin ajuste)
function toData(tw) {
  const num = (v, lo, hi) => { if (v === '' || v == null) return undefined; const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : undefined; };
  const out = {};
  if (!tw.model) out.model = false;
  const m = num(tw.margin, 0, 5); if (m != null) out.margin = m;
  const fix = { rot: num(tw.fix.rot, -180, 180), s: num(tw.fix.s, 0.5, 2), x: num(tw.fix.x, -300, 300), z: num(tw.fix.z, -300, 300), y: num(tw.fix.y, -50, 50) };
  Object.keys(fix).forEach((k) => fix[k] == null && delete fix[k]);
  if (Object.keys(fix).length) out.fix = fix;
  const secs = tw.sections.map((x) => ({ from: num(x.from, 0, 100), to: num(x.to, 0, 100), axis: num(x.axis, -40, 40), line: num(x.line, -20, 20) }))
    .filter((x) => x.from != null && x.to != null && (x.axis || x.line));
  if (secs.length) out.sections = secs.map((x) => { const o = { from: x.from, to: x.to }; if (x.axis) o.axis = x.axis; if (x.line) o.line = x.line; return o; });
  return out;
}
