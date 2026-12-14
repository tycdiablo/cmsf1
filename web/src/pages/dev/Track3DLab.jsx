import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useBase } from '../../lib/data';
import { trackFor } from '../../lib/track';
import { replay, ENGINE_VERSION } from '../../sim/live';
import { Loading } from '../../components/ui';

const Map3D = lazy(() => import('../../components/Map3D'));

/**
 * Laboratorio del mapa 3D (sólo en desarrollo, /dev/3d?c=slug): corre una carrera con el motor real en el navegador
 * y alimenta el mapa como lo hace la transmisión (datos a saltos, 5 por segundo). Sirve para probar circuitos,
 * cámaras, trazada y sonido sin esperar una carrera en vivo.
 */
export default function Track3DLab() {
  const base = useBase();
  const [params, setParams] = useSearchParams();
  const slug = params.get('c') ?? 'sakhir';
  const speed = Number(params.get('x') ?? 1);
  const b = base.data;
  const circuit0 = b?.circuits.find((c) => c.slug === slug);
  // Trazado de prueba (sólo desarrollo): ?layout=1 usa public/dev-layout-<slug>.json en vez del de la base
  const [over, setOver] = useState(null);
  useEffect(() => { if (params.get('layout')) fetch(`/dev-layout-${slug}.json`).then((r) => r.json()).then(setOver).catch(() => setOver(null)); else setOver(null); }, [slug, params]);
  const circuit = circuit0 && over ? { ...circuit0, ...over } : circuit0;
  const sim = useMemo(() => {
    if (!b || !circuit) return null;
    const teams = b.teams.filter((t) => t.active && !t.merged_into).slice(0, 10);
    const drivers = teams.flatMap((t, k) => [0, 1].map((j) => ({ id: 1000 + k * 2 + j, name: `Piloto ${k * 2 + j + 1}`, team_id: t.id, rating: 70 + ((k * 7 + j * 3) % 20), number: k * 2 + j + 1 })));
    const input = {
      engine: ENGINE_VERSION, race: { id: 1, name: 'Laboratorio', round: 1, sprint: false, session: 'carrera' },
      circuit: { slug, name: circuit.name, laps: Number(params.get('laps') ?? 6), real_laps: circuit.laps ?? 50, base_lap_ms: Number(circuit.base_lap_s ?? 90) * 1000, kind: 'mixto', overtaking: 55, pit_loss_ms: 21000, corners: ['la 1'], turns: 12 },
      weather: { air_c: 24, track_c: 35, wind_kmh: 5, wind_dir: 90, humidity: 40, rain_prob: 0 },
      teams: teams.map((t) => ({ id: t.id, name: t.name })), drivers,
      cars: teams.map((t, k) => ({ team_id: t.id, power: 40 + k * 3, drag: 50, downforce: 45 + k * 2, grip: 50, efficiency: 50, tyre_wear: 50, reliability: 40, pit_crew: 50 })),
      features: { race_v2: true, wear_v2: true, tyre_wear: true, sc_v2: true, luck_v2: true },
    };
    const out = replay(input, params.get('seed') ?? 'ab12ab12ab12ab12ab12ab12ab12ab12', []);
    // Líneas de cronometraje de cada auto (hora en que cruza cada tercio)
    const lines = new Map();
    for (const d of drivers) {
      const rows = out.laps.filter((r) => r.driver_id === d.id).sort((x, y) => x.lap - y.lap);
      const L = [];
      for (const r of rows) { if (r.status === 'dnf' || r.lap_ms == null) break; let a = r.total_ms - r.lap_ms; for (let k2 = 0; k2 < 3; k2++) { L.push([3 * (r.lap - 1) + k2, a]); a += r.secs[k2]; } }
      const last = rows.filter((r) => r.status !== 'dnf').at(-1); if (last) L.push([3 * last.lap, last.total_ms]);
      lines.set(d.id, { L, pits: new Set(rows.filter((r, i) => i > 0 && r.tyre_age === 0).map((r) => r.lap)) });
    }
    const info = Object.fromEntries(drivers.map((d) => { const t = b.team[d.team_id]; return [d.id, { ...d, team: t, color: t?.color_primary ?? '#888', code: `P${d.number}` }]; }));
    return { input, out, lines, info, end: Math.max(...out.laps.map((r) => r.total_ms)) };
  }, [b, circuit, slug, params]);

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
        c.gap = i ? `+${((arr[0].prog - c.prog) * lapMs / 1000).toFixed(1)}` : '';
        c.int = i ? `+${((arr[i - 1].prog - c.prog) * lapMs / 1000).toFixed(1)}` : '';
        c.tyre = sim.out.laps.filter((r) => r.driver_id === c.id && r.total_ms <= now).at(-1)?.tyre ?? 'M';
      });
      carsRef.current = list;
    }, 200);
    return () => clearInterval(id);
  }, [sim, speed]);

  if (!b) return <div className="wrap section"><Loading /></div>;
  return (
    <div className="wrap section">
      <h1 className="h2">Laboratorio 3D</h1>
      <p className="btn-row">
        <select value={slug} onChange={(e) => setParams({ c: e.target.value })}>
          {b.circuits.map((c) => <option key={c.id} value={c.slug}>{c.name}</option>)}
        </select>
        <span className="faint">t = {(t / 1000).toFixed(1)} s · {sim?.out.events.length ?? 0} eventos</span>
      </p>
      {sim && circuit && (
        <Suspense fallback={<Loading />}>
          <Map3D key={slug} track={trackFor(circuit)} circuitSlug={slug} baseLapMs={sim.input.circuit.base_lap_ms} timing="sector" events={sim.out.events.map((e, i) => ({ ...e, t: e.t_ms ?? e.t, seq: i }))} simT={t}
            lengthKm={circuit.length_km} carsRef={carsRef} info={sim.info} initialMode={params.get('cam') ?? 'director'} />
        </Suspense>
      )}
    </div>
  );
}
