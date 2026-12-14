import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../lib/auth';
import { useBase } from '../../lib/data';
import { trackFor } from '../../lib/track';
import { replay, ENGINE_VERSION } from '../../sim/live';
import { Loading } from '../../components/ui';

const Map3D = lazy(() => import('../../components/Map3D'));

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
      features: { race_v2: true, wear_v2: true, tyre_wear: true, sc_v2: true, luck_v2: true },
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
    const info = Object.fromEntries(drivers.map((d) => { const t = b.team[d.team_id]; const dd = b.driver[d.id]; return [d.id, { ...d, team: t, color: t?.color_primary ?? '#888', code: dd?.code ?? undefined, num: d.number }]; }));
    return { input, out, lines, info, end: Math.max(...out.laps.map((r) => r.total_ms)) };
  }, [b, circuit, slug, laps, seed]); // eslint-disable-line react-hooks/exhaustive-deps

  const carsRef = useRef([]);
  const [t, setT] = useState(0);
  const t0 = useRef(performance.now());
  useEffect(() => { t0.current = performance.now(); }, [sim]);
  // Datos a saltos, como en la transmisión (5 por segundo)
  useEffect(() => {
    if (!sim) return undefined;
    const id = setInterval(() => {
      const now = Math.min(sim.end, (performance.now() - t0.current) * speed + 3000);
      setT(now);
      const list = [];
      for (const [id2, { L, pits }] of sim.lines) {
        if (!L.length) continue;
        let p = 0, pit = false;
        for (let i = L.length - 1; i >= 0; i--) if (L[i][1] <= now) { const nx = L[i + 1]; p = nx ? (L[i][0] + (now - L[i][1]) / (nx[1] - L[i][1])) / 3 : L[i][0] / 3; break; }
        const lap = Math.floor(p) + 1;
        if (pits.has(lap) && p % 1 > 0.93) pit = true;
        if (pits.has(lap - 1) && p % 1 < 0.06) pit = true;
        list.push({ id: id2, prog: p, kind: L.at(-1)[1] < now && !sim.out.laps.some((r) => r.driver_id === id2 && r.status === 'fin') ? 'dnf' : pit ? 'pit' : 'run' });
      }
      list.sort((a, c) => c.prog - a.prog).forEach((c, i, arr) => {
        c.pos = i + 1;
        const lapMs = sim.input.circuit.base_lap_ms;
        c.gapMs = i ? (arr[0].prog - c.prog) * lapMs : 0;
        c.intMs = i ? (arr[i - 1].prog - c.prog) * lapMs : 0;
        c.tyre = sim.out.laps.filter((r) => r.driver_id === c.id && r.total_ms <= now).at(-1)?.tyre ?? 'M';
      });
      carsRef.current = list;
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
        <span className="faint">t = {(t / 1000).toFixed(1)} s · {sim?.out.events.length ?? 0} eventos</span>
      </div>
      {sim && circuit && (
        <Suspense fallback={<Loading />}>
          <Map3D key={`${slug}:${over ? 'x' : 'o'}`} track={trackFor(circuit)} circuitSlug={slug} baseLapMs={sim.input.circuit.base_lap_ms} timing="sector" events={sim.out.events.map((e, i) => ({ ...e, t: e.t_ms ?? e.t, seq: i }))} simT={t}
            lengthKm={circuit.length_km} carsRef={carsRef} info={sim.info} totalLaps={sim.input.circuit.laps} initialMode={params.get('cam') ?? 'director'} />
        </Suspense>
      )}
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
