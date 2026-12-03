// Pruebas del motor: node web/src/sim/engine.test.mjs  (o: npm run test:sim)
import assert from 'node:assert/strict';
import { simulate, commitHash, outputHash, canonical } from './engine.js';

export function sampleInput({ levels = null, rain = 10, kind = 'mixto', laps = 18, sprint = false } = {}) {
  const teams = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, name: `Equipo ${i + 1}` }));
  const lv = levels ?? teams.map((_, i) => 75 - i * 3); // del 75 al 48
  return {
    engine: 'cmsf1-sim/1',
    race: { id: 1, name: 'GP de Prueba', round: 1, sprint },
    circuit: { slug: 'prueba', name: 'Prueba', laps, real_laps: 57, base_lap_ms: 92000, kind, overtaking: 50, pit_loss_ms: 21000, corners: [], turns: 15 },
    weather: { air_c: 24, track_c: 34, wind_kmh: 10, wind_dir: 180, humidity: 50, rain_prob: rain },
    teams,
    drivers: teams.flatMap((t) => [1, 2].map((k) => ({ id: t.id * 10 + k, name: `P${t.id}-${k}`, team_id: t.id, rating: 72, number: t.id * 2 + k }))),
    cars: teams.map((t, i) => ({ team_id: t.id, power: lv[i], drag: 100 - lv[i], downforce: lv[i], grip: lv[i], efficiency: lv[i], tyre_wear: lv[i], reliability: 60, pit_crew: 60 })),
  };
}

const seed = '0123456789abcdef0123456789abcdef';
const input = sampleInput();

// 1) Determinismo: misma semilla + mismas entradas = mismo resultado, bit a bit
const a = simulate(input, seed);
const b = simulate(structuredClone(input), seed);
assert.equal(canonical(a), canonical(b), 'la misma semilla tiene que dar la misma carrera');
assert.equal(await outputHash(a), await outputHash(b));
const c = simulate(input, 'ffffffffffffffffffffffffffffffff');
assert.notEqual(canonical(a), canonical(c), 'otra semilla tiene que dar otra carrera');
// El hash de compromiso cambia si cambia cualquier entrada
const h1 = await commitHash(seed, input);
const changed = structuredClone(input); changed.drivers[0].rating = 73;
assert.notEqual(h1, await commitHash(seed, changed));
// Coherencia básica
assert.equal(a.results.length, 20);
assert.equal(a.results.filter((r) => r.status === 'fin').map((r) => r.position).join(','), a.results.filter((r) => r.status === 'fin').map((_, i) => i + 1).join(','));
for (const r of a.laps) assert.ok(r.status === 'dnf' || r.lap_ms > 60000, 'tiempos de vuelta razonables');
console.log('✓ determinismo, hash y coherencia');
console.log(`  ganador: ${a.results[0].driver_id}  eventos: ${a.events.length}  vueltas guardadas: ${a.laps.length}`);

// 2) Calibración: 1.000 carreras, autos del mejor (75) al peor (48)
if (!process.argv.includes('--rapido')) {
  const N = 1000;
  const wins = Array(10).fill(0), pods = Array(10).fill(0), dnf = Array(10).fill(0);
  let sc = 0, rainy = 0, stops = 0, cars = 0;
  for (let i = 0; i < N; i++) {
    const s = (i * 2654435761 >>> 0).toString(16).padStart(8, '0').repeat(4);
    const inp = sampleInput({ rain: 15, kind: ['velocidad', 'mixto', 'lento'][i % 3] });
    const out = simulate(inp, s);
    const team = (id) => Math.floor(id / 10) - 1;
    wins[team(out.results[0].driver_id)]++;
    out.results.slice(0, 3).forEach((r) => pods[team(r.driver_id)]++);
    out.results.filter((r) => r.status === 'dnf').forEach((r) => dnf[team(r.driver_id)]++);
    if (out.events.some((e) => e.kind === 'sc' || e.kind === 'vsc' || e.kind === 'red')) sc++;
    if (out.weather.some((w) => w.rain > 0)) rainy++;
    out.results.forEach((r) => { stops += r.pits; cars++; });
  }
  console.log(`\nCalibración (${N} carreras, 18 vueltas, 2 autos por equipo, pilotos iguales)`);
  console.log('Auto  Nivel  Victorias  Podios   Abandonos/carrera');
  for (let i = 0; i < 10; i++) {
    console.log(`${String(i + 1).padStart(3)}   ${String(75 - i * 3).padStart(4)}   ${String((wins[i] / N * 100).toFixed(1)).padStart(6)} %  ${String((pods[i] / N * 100).toFixed(1)).padStart(6)} %   ${(dnf[i] / N / 2).toFixed(3)}`);
  }
  console.log(`Carreras con SC/VSC/roja: ${(sc / N * 100).toFixed(0)} %   con lluvia: ${(rainy / N * 100).toFixed(0)} %   paradas promedio: ${(stops / cars).toFixed(2)}`);
}

// 3) Regresión: un auto que abandona conserva sus vueltas anteriores
{
  let checked = 0;
  for (let i = 0; i < 200 && checked < 20; i++) {
    const out = simulate(sampleInput(), (i * 7919 + 1).toString(16).padStart(32, '3'));
    for (const r of out.results.filter((x) => x.status === 'dnf' && x.laps > 0)) {
      const rows = out.laps.filter((l) => l.driver_id === r.driver_id);
      assert.equal(rows.length, r.laps + 1, 'vueltas completas + la del abandono');
      checked++;
    }
  }
  console.log(`✓ abandonos conservan sus vueltas (${checked} casos)`);
}

// 4) Clasificación y prácticas como sesiones propias; la carrera usa la grilla
{
  const base = sampleInput();
  const q = simulate({ ...base, race: { ...base.race, session: 'clasificacion' } }, seed);
  const q2 = simulate(structuredClone({ ...base, race: { ...base.race, session: 'clasificacion' } }), seed);
  assert.equal(canonical(q), canonical(q2), 'qualy determinista');
  assert.equal(q.results.length, 20);
  assert.equal(new Set(q.grid).size, 20);
  assert.ok(q.events.some((e) => e.kind === 'finish'), 'anuncia la pole');
  const r = simulate({ ...base, grid: q.grid }, seed);
  assert.deepEqual(r.results.map((x) => x.grid).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
  assert.equal(r.results.find((x) => x.grid === 1).driver_id, q.grid[0], 'larga primero el que hizo la pole');
  const fp = simulate({ ...base, race: { ...base.race, session: 'practica1' }, format: { duration_ms: 600000 } }, seed);
  assert.ok(fp.laps.length > 40 && fp.results[0].best_ms > 60000);
  console.log(`✓ clasificación (${q.laps.length} vueltas lanzadas, pole ${q.grid[0]}) y práctica (${fp.laps.length} vueltas)`);
}

// 5) Estrategias elegidas y penalizaciones de grilla
{
  const base = sampleInput();
  const a = simulate({ ...base, strategies: [{ driver_id: 11, plan: 'SMS' }] }, seed);
  assert.deepEqual(a.strategies.find((x) => x.driver_id === 11).plan.map((x) => x.tyre), ['S', 'M', 'S']);
  const g = simulate(base, seed).grid;
  const team = Math.floor(g[0] / 10);
  const p = simulate({ ...base, grid_penalties: [{ team_id: team, places: 5 }] }, seed);
  assert.ok(p.grid.indexOf(g[0]) >= 5, 'el que hizo la pole larga 5 lugares atrás');
  console.log(`✓ estrategias elegidas y penalización de grilla (pole ${g[0]} larga P${p.grid.indexOf(g[0]) + 1})`);
}
