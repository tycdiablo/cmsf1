// Pruebas del motor de resistencia. Uso: node src/sim/endurance.test.mjs [circuito] [carreras]
import assert from 'assert';
import { init, advance, results, snapshot, wall, CIRCUITS, CLASSES, driven, context, lapText } from './endurance.js';
export function makeCfg(circuit, o = {}) {
  const mix = circuit === 'nurburgring' ? ['GT3', 'GT3', 'CUP', 'GT4'] : ['HYP', 'LMP2', 'GT3', 'GT3'];
  const entries = [...Array(o.n ?? 32)].map((_, i) => ({ id: i + 1, num: i + 1, team: `Equipo ${i + 1}`, cls: mix[i % 4], pace: ((i * 7) % 11 - 5) / 20, rel: 1, drivers: [0, 1, 2, 3].slice(0, i % 3 ? 4 : 3).map((k) => ({ n: `P${i + 1}${k}`, r: 90 - k * 3 - (i % 5) })) }));
  return { circuit, name: CIRCUITS[circuit].race, dur: o.dur ?? 86400, rain: o.rain, entries };
}
export function runAll(cfg, seed, orders = [], step = 1e9) { const st = init(cfg, seed), ev = [], laps = []; let h = 0; while (!st.done) { h += step; const g = advance(st, cfg, orders, h); ev.push(...g.events); laps.push(...g.laps); if (h > 2e5 && step < 1e8) throw new Error('no termina'); } return { st, ev, laps }; }
const only = process.argv[2], reps = Number(process.argv[3]) || 1;
for (const circuit of Object.keys(CIRCUITS).filter((c) => !only || c === only)) for (let i = 0; i < reps; i++) {
  const cfg = makeCfg(circuit), t0 = Date.now(), { st, ev, laps } = runAll(cfg, `s${i}`), res = results(st, cfg), n = {};
  for (const e of ev) n[e.kind] = (n[e.kind] ?? 0) + 1;
  const win = Object.keys(CLASSES).map((k) => { const r = res.find((x) => x.cls === k && x.pc === 1); return r ? `${k} ${r.laps}v ${r.pits}p ${Math.round(r.pitT / 60)}min ${lapText(r.best)}` : null; }).filter(Boolean);
  console.log(circuit, `${Date.now() - t0}ms`, win.join(' · '), '| llegan', res.filter((r) => r.st === 'fin').length, 'nc', res.filter((r) => r.st === 'nc').length, 'ab', res.filter((r) => r.st === 'out').length, `lluvia ${st.showers.length}`);
  if (reps === 1) console.log(JSON.stringify(n), 'estado KB', Math.round(JSON.stringify(st).length / 1024), 'foto KB', (JSON.stringify(snapshot(st, cfg)).length / 1024).toFixed(1), 'vueltas', laps.length);
  const X = context(cfg);
  for (const [id, c] of Object.entries(st.cars)) { for (const k of ['p', 'fuel', 'wear', 'brk', 'heat']) assert(Number.isFinite(c[k]), `${k} de ${id}`); c.dr.forEach((d, k) => { assert(d.t <= 14.2 * 3600, 'más de 14 h'); for (const [, b] of d.w) assert(driven({ ...c, s: 'x' }, k, b, 6 * 3600) <= X.C.maxRun * 3600 + 900, `se pasó de manejo: ${driven({ ...c, s: 'x' }, k, b, 21600)}`); }); }
  assert(new Set(ev.map((e) => e.seq)).size === ev.length);
}
if (!only) {
  // Cortado cada 5 s y pasado por JSON = de una vez
  const cfg = makeCfg('le-mans', { dur: 5400, rain: 90 }), ord = [{ id: 1, t: 600, car: 3, kind: 'box', value: { tyre: 'M', driver: 2, fuel: 0.6 } }, { id: 2, t: 900, car: 1, kind: 'mode', value: { mode: 'atacar' } }, { id: 3, t: 1000, car: 1, kind: 'manual', value: { on: true } }];
  const a = runAll(cfg, 'x', ord); let st = init(cfg, 'x'), n = 0; const ev = [];
  for (let h = 5; !st.done; h += 5) { ev.push(...advance(st, cfg, ord.filter((o) => o.t <= h), h).events); st = JSON.parse(JSON.stringify(st)); if (++n > 9000) throw new Error('no termina'); }
  assert.deepEqual(results(st, cfg), results(a.st, cfg)); assert.equal(ev.length, a.ev.length);
  const p = a.st.cars[3].hist; assert(p.length >= 1 && a.st.cars[3].dr[2].t > 0, 'no subió el piloto pedido');
  assert(wall(a.st, cfg, 3).log.length); assert(!('fuel' in snapshot(a.st, cfg).cars[0]));
  console.log('✓ de a pedacitos = de una · órdenes');
}
