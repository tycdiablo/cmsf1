// Pruebas del motor en tiempo real paso a paso (cmsf1-rt/1).  Uso: node src/sim/rt.test.mjs
import { makeRng } from './live.js';
import { initState, advance, runAll, toOutput, makeRnd, pathOf, radar, ENGINE_VERSION } from './rt.js';

import { liveTower, keepTrails, trailAt, replayPositions } from '../lib/timing.js';

const fail = (m) => { console.error('✗ ' + m); process.exit(1); };
const ok = (m) => console.log('✓ ' + m);
const rnd = (n) => makeRnd(makeRng((n * 7919 + 99).toString(16).padStart(32, 'c3d4')).u);
const physics = { brakes: true, tyre: true, ers: true, drs: true, dirty: true, evo: true };
export function makeInput({ session = 'carrera', n = 20, laps = 20, rain = 0, kind = 'mixto', sprint = false, extra = {} } = {}) {
  const drivers = [...Array(n)].map((_, i) => ({ id: i + 1, name: 'Piloto ' + (i + 1), team_id: (i >> 1) + 1, rating: 90 - i, number: i + 1 })), teams = [...new Set(drivers.map((d) => d.team_id))];
  return { engine: ENGINE_VERSION, race: { id: 1, name: 'GP de Prueba', round: 1, sprint, session }, grid: drivers.map((d) => d.id), physics, features: { team_orders: true, team_radios: true, defend_v2: true, box_v2: true },
    circuit: { slug: 'x', name: 'X', laps, real_laps: 53, base_lap_ms: 88000, kind, overtaking: 55, pit_loss_ms: 21000, corners: ['la 1'], turns: 14, drs_zones: 2, tyre_life: { S: 0.3, M: 0.5, H: 0.72 } },
    format: session.startsWith('practica') ? { duration_ms: 1500000 } : session.startsWith('clasificacion') ? { q1_ms: 480000, q2_ms: 420000, q3_ms: 360000, break_ms: 60000 } : undefined,
    tyre_sets: { default: { S: 8, M: 3, H: 2, I: 4, W: 3 } }, weather: { air_c: 22, track_c: 33, wind_kmh: 6, wind_dir: 90, humidity: 50, rain_prob: rain }, teams: teams.map((id) => ({ id, name: 'Equipo ' + id })), drivers,
    cars: teams.map((id) => ({ team_id: id, power: 60, drag: 45, downforce: 60, grip: 60, efficiency: 55, tyre_wear: 55, reliability: 60, pit_crew: 60 })), ...extra };
}
/** Como lo corre el servidor: cada ~3 s, guardando el estado como JSON y con las órdenes que llegaron hasta ese momento. */
function live(input, seed, decisions, onTick) {
  const R = rnd(seed); let st = JSON.parse(JSON.stringify(initState(input, R)));
  const all = { laps: [], events: [], weather: [] }; let h = 0, steps = 0;
  while (!st.done && steps++ < 20000) {
    h += 3000;
    const got = advance(st, input, R, decisions.filter((d) => d.t <= h), h);
    for (const x of got.laps) if (x.total_ms > h) fail(`vuelta del futuro (${x.total_ms} > ${h})`);
    for (const x of got.events) if (x.t > h && !/reanuda/.test(x.text)) fail(`evento del futuro (${x.t} > ${h}): ${x.text}`);
    for (const k of ['laps', 'events', 'weather']) all[k].push(...got[k]);
    for (const c of Object.values(st.cars)) {
      const p = pathOf(st, c); if (!p) continue;
      for (let i = 1; i < p.length; i++) if (p[i][0] < p[i - 1][0] - 1e-6 || p[i][1] < p[i - 1][1]) fail(`camino para atrás del auto ${c.id}: ${JSON.stringify(p)}`);
    }
    onTick?.(st, h);
    st = JSON.parse(JSON.stringify(st));
  }
  if (!st.done) fail('no terminó');
  return { ...toOutput(st, all), state: st };
}
const base = (o) => { if (new Set(o.events.map((e) => e.seq)).size !== o.events.length) fail('seq repetido'); for (const c of Object.values(o.state?.cars ?? {})) for (const k of ['wear', 'bat', 'brk', 'tt']) if (c[k] != null && !Number.isFinite(c[k])) fail(`${k} inválido`); };

// 1) De a pedacitos (como el servidor) = de una, y nada del futuro
for (const [i, cfg] of [{}, { rain: 95 }, { kind: 'lento' }, { kind: 'velocidad', laps: 12, sprint: true, session: 'sprint' }, { session: 'practica1' }, { session: 'practica2', rain: 90 }, { session: 'clasificacion' }, { session: 'clasificacion', rain: 95 }].entries()) {
  const input = makeInput(cfg), a = live(input, i + 1, []), b = runAll(input, rnd(i + 1), []); base(a);
  if (JSON.stringify(a.results) !== JSON.stringify(b.results) || a.events.length !== b.events.length) fail(`caso ${i}: de a pedacitos ≠ de una`);
  if (a.results.length !== 20 || new Set(a.results.map((r) => r.driver_id)).size !== 20) fail('faltan autos en el resultado');
  ok(`${input.race.session}${cfg.rain ? ' con lluvia' : ''} (${cfg.kind ?? 'mixto'}): ${a.laps.length} vueltas, ${a.events.length} eventos`);
}
// 2) Parada pedida, cancelada y cambio de goma
{
  const input = makeInput({ laps: 14 }); let seen = 0;
  for (const seed of [21, 22, 23, 24, 25, 26]) for (const cancel of [false, true]) {
    // Como un jefe: pide la parada al empezar la vuelta 5 y, si cancela, lo hace a mitad de esa vuelta
    const dec = [{ id: 1, t: 10, driver_id: 5, kind: 'manual' }]; let asked = null, off = false;
    const o = live(input, seed, dec, (st, h) => {
      const c = st.cars[5]; if (c.out || c.done || c.laps < 4) return;
      if (!asked && !c.limp && c.k < 6) { asked = c.laps + 1; dec.push({ id: 2, t: h, driver_id: 5, kind: 'box', value: { tyre: 'H' } }); } else if (cancel && asked && !off) { if (c.laps + 1 !== asked || c.k >= 18) fail('la prueba canceló tarde'); off = true; dec.push({ id: 3, t: h, driver_id: 5, kind: 'cancel_box' }); }
    });
    const pits = o.events.filter((e) => e.kind === 'pit' && e.drivers[0] === 5);
    if (!asked || o.state.cars[5].out || o.events.some((e) => e.kind === 'incident' && e.drivers[0] === 5)) continue; // abandonó o pinchó: entra igual
    if (pits.some((e) => /bandera roja/.test(e.text))) continue;
    if (cancel ? pits.length : pits.length !== 1 || !/duro/.test(pits[0].text) || pits[0].lap !== asked) fail(`semilla ${seed}: ${cancel ? 'paró igual después de cancelar' : 'la orden no se cumplió una sola vez'} (${pits.map((e) => e.lap + ' ' + e.text)})`);
    seen++;
  }
  if (seen < 4) fail('muy pocos casos de boxes');
  ok(`boxes: la orden se cumple una vez y la cancelación vale (${seen} casos)`);
}
// 3) Las órdenes pegan enseguida: batería, frenos y ritmo a mitad de vuelta
{
  const input = makeInput({ laps: 14 }), at = {};
  live(input, 31, [{ id: 1, t: 100000, driver_id: 8, kind: 'ers', value: 'attack' }, { id: 2, t: 100000, driver_id: 8, kind: 'pace', value: 'push' }, { id: 3, t: 400000, driver_id: 8, kind: 'pace', value: 'conserve' }, { id: 4, t: 400000, driver_id: 8, kind: 'ers', value: 'recharge' }], (st, h) => { at[h] = { ...st.cars[8] }; });
  if (!(at[111000].ers === 'attack' && at[111000].pace === 'push')) fail('la orden no se aplicó en 10 s');
  if (!(at[111000].bat < at[99000].bat)) fail('atacar no gastó batería');
  if (!(at[492000].brk < at[399000].brk - 15)) fail(`los frenos no se enfriaron en una vuelta (${at[399000].brk} → ${at[492000].brk})`);
  ok(`frenos: ${at[399000].brk} % atacando → ${at[492000].brk} % una vuelta después de cuidar; batería ${at[399000].bat} % → ${at[492000].bat} %`);
}
// 4) Bandera roja a mano, retiro, dejar pasar, defender y órdenes rotas: no se cuelga
{
  const input = makeInput({ laps: 12, extra: { grid_penalties: [{ team_id: 1, places: 5, driver_id: 1 }], pit_start: [{ driver_id: 2 }] } });
  const o = live(input, 41, [{ id: 1, t: 200000, driver_id: 0, kind: 'red', value: { minutes: 2 } }, { id: 2, t: 500000, driver_id: 9, kind: 'retire' }, { id: 3, t: 450000, driver_id: 3, kind: 'let_pass', value: { for: 4 } }, { id: 4, t: 450000, driver_id: 6, kind: 'defend', value: {} },
    { id: 5, t: 100000, driver_id: 7, kind: 'plan', value: { stints: [{ tyre: 'X' }, null, { tyre: 'H', until: 'a' }] } }, { id: 6, t: 100000, driver_id: 8, kind: 'box', value: null }]);
  if (o.results.find((r) => r.driver_id === 9).status !== 'dnf') fail('no retiró el auto'); if (o.state.grid.at(-1) !== 2) fail('el de boxes no largó último');
  ok('bandera roja, retiro, sanción sólo al auto sancionado y órdenes inválidas');
}
{ // sin autos o sin grilla
  runAll(makeInput({ n: 0 }), rnd(1)); runAll(makeInput({ n: 0, session: 'clasificacion' }), rnd(1)); runAll(makeInput({ n: 1, laps: 5 }), rnd(1)); const i = makeInput(); delete i.grid; runAll(i, rnd(2)); ok('sesiones vacías o sin grilla no rompen');
  const s = initState(makeInput({ rain: 95 }), rnd(3)), r = radar(s, makeInput()); if (!Array.isArray(r) || r.length < 5) fail('radar'); ok('radar');
}
// 5) La transmisión (7 s atrasada): nadie va para atrás ni salta, y el orden en la meta es el oficial
{
  const input = makeInput({ laps: 8 }), by = new Map(); let pos = null; const last = {}; let jump = 0, checked = 0, bad = 0;
  const R = rnd(51), st = initState(input, R), all = { laps: [], events: [], weather: [] }; let h = 0;
  const cars = () => Object.values(st.cars).map((c) => ({ id: c.id, w: c.out ? 'out' : c.done ? 'fin' : 'track', s: c.sec, t0: c.tStart, te: c.tEnd, ls: c.lapStart, sm: c.secMs, lap: c.laps, ...(c.out ? {} : { tr: c.nx ? [...c.tr, c.nx] : c.tr }) }));
  while (!st.done) {
    h += 3000; const g = advance(st, input, R, [], h);
    for (const l of g.laps) { if (l.lap_ms == null) continue; if (!by.has(l.driver_id)) by.set(l.driver_id, []); by.get(l.driver_id).push(l); }
    pos = keepTrails(pos, JSON.parse(JSON.stringify({ kind: 'race', cars: cars() })));
    for (let t = Math.max(0, h - 10000); t < h - 7000; t += 250) {
      const tw = liveTower(pos, by, t);
      for (const [id, x] of tw) { if (x.out) continue; if (last[id] != null) { if (x.p < last[id] - 1e-6) fail(`auto ${id} para atrás en ${t}: ${last[id]} → ${x.p}`); jump = Math.max(jump, x.p - last[id]); } last[id] = x.p; if (x.intMs != null && x.intMs > 60000) bad++; }
      checked++;
    }
  }
  if (jump > 0.02) fail(`salto de ${(jump * 100).toFixed(1)} % de vuelta en un cuarto de segundo`); if (bad) fail(`${bad} diferencias absurdas`);
  ok(`transmisión continua: ${checked} cuadros sin saltos (máximo ${(jump * 100).toFixed(2)} % de vuelta por cuadro)`);
}
{ // Safety Car: con gomas casi nuevas no para, y la estrategia del jefe no gana paradas (Portugal: duros de 4 vueltas por blandos)
  let sc = 0, boss = 0;
  for (let k = 0; k < 50; k++) {
    const life = { S: 0.419, M: 0.605, H: 0.791 }, input = makeInput({ laps: 43, extra: { custom_strategies: [5, 6].map((id) => ({ driver_id: id, start: 'S', stops: [{ pct: 0.37, tyre: 'H', set: 'new' }] })) } });
    input.features.auto_brain_v1 = true; input.circuit.tyre_life = life;
    const o = runAll(input, rnd(300 + k)), row = new Map(o.laps.map((l) => [`${l.driver_id}:${l.lap}`, l]));
    const free = new Set(o.events.filter((e) => /bandera roja/.test(e.text) && e.kind === 'pit').flatMap((e) => e.drivers));
    for (const e of o.events.filter((x) => x.kind === 'pit' && /Aprovecha/.test(x.text))) {
      const id = e.drivers[0], was = row.get(`${id}:${e.lap - 1}`); sc++;
      if (was && was.tyre_age + 1 < life[was.tyre] * 43 * 0.17) fail(`paró con Safety Car con ${was.tyre} de ${was.tyre_age + 1} vueltas`);
      if (id === 5 || id === 6) { if (free.has(id) || o.events.some((x) => x.kind === 'incident' && x.drivers[0] === id)) continue; boss++; if (!/blando → duro/.test(e.text)) fail(`rompió la estrategia del jefe: ${e.text}`); }
    }
  }
  if (sc < 50 || !boss) fail(`pocos casos con Safety Car (${sc}, ${boss})`); ok(`Safety Car: ${sc} paradas, ninguna con gomas casi nuevas; la estrategia del jefe sólo se adelanta (${boss})`);
}
{ // Clasificación: cada eliminado queda en el orden de su tiempo en la tanda donde quedó afuera, y la torre de la página da lo mismo
  for (let k = 0; k < 4; k++) {
    const q = runAll(makeInput({ session: 'clasificacion', extra: { grid: undefined } }), rnd(70 + k)).quali, t = (r) => r ?? 9e9;
    const tail = [['q1', q.slice(15)], ['q2', q.slice(10, 15)], ['q3', q.slice(0, 10)]];
    for (const [key, rows] of tail) for (let i = 1; i < rows.length; i++) if (t(rows[i][key]) < t(rows[i - 1][key])) fail(`clasificación desordenada en la ${key}: ${rows.map((r) => r[key]).join(' ')}`);
  }
  ok('clasificación: los eliminados de la Q1 y la Q2 quedan ordenados por su tiempo');
}
{ // Torre de la repetición: en la meta da el resultado oficial, al empezar da la grilla y las diferencias siempre crecen
  const input = makeInput({ laps: 15, rain: 40 }), o = runAll(input, rnd(81)), by = new Map();
  for (const r of o.laps) { if (!by.has(r.driver_id)) by.set(r.driver_id, []); by.get(r.driver_id).push(r); }
  for (const a of by.values()) a.sort((x, y) => x.lap - y.lap);
  const at = (t) => [...liveTower(replayPositions(by, t, input.grid), by, t, input.grid)].sort((a, b) => a[1].pos - b[1].pos);
  const got = at(9e9).map((x) => x[0]).join(), want = o.results.map((r) => r.driver_id).join();
  if (got !== want) fail(`torre final ${got} ≠ resultado ${want}`);
  if (at(0).map((x) => x[0]).join() !== input.grid.join()) fail('al empezar no es la grilla');
  for (let t = 1000; t < 15 * 100000; t += 1700) { let g = -1; for (const [, v] of at(t)) { if (v.out || v.lapsDown || v.gapMs == null) continue; if (v.gapMs < g - 60) fail(`diferencias desordenadas en ${t}`); g = Math.max(g, v.gapMs); } }
  ok('repetición: orden de la grilla al empezar, resultado oficial al final y diferencias ordenadas');
}
{ // Circuito real (sectores y rectas medidos): cada sector dura lo suyo, el auto de motor gana en las rectas y el de carga en las curvas
  const { trazado } = await import('../../../supabase/functions/simulate-race/trazados.js'), med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  const run = (slug, ex) => runAll(makeInput({ laps: 12, extra: { circuit: { ...makeInput({ laps: 12 }).circuit, ...(slug ? trazado(slug) : {}) }, ...ex } }), rnd(90));
  const share = (o, id) => { const L = o.laps.filter((l) => l.secs && l.lap > 3 && l.lap < 9 && (!id || l.driver_id === id)); return [0, 1, 2].map((k) => med(L.map((l) => l.secs[k] / l.lap_ms))); };
  for (const slug of ['spa-francorchamps', 'suzuka', 'yas-marina', 'montecarlo']) {
    const want = trazado(slug).sectors, got = share(run(slug)); if (want.some((x, k) => Math.abs(x - got[k]) > 0.012)) fail(`sectores de ${slug}: ${got.map((x) => x.toFixed(3))} ≠ ${want}`);
  }
  const { context } = await import('./rt.js'), car = (id, power, downforce) => ({ team_id: id, power, drag: 45, downforce, grip: 60, efficiency: 55, tyre_wear: 55, reliability: 60, pit_crew: 60 });
  for (const slug of [null, 'spa-francorchamps', 'monza', 'montecarlo']) {
    const i = makeInput({ n: 4, extra: { cars: [car(1, 85, 45), car(2, 45, 85)] } }); if (slug) Object.assign(i.circuit, trazado(slug));
    const X = context(i), full = i.circuit.full ?? X.isStraight.map((x) => (x ? 100 : 0)), a = X.cars[1].seg, b = X.cars[3].seg, top = full.indexOf(Math.max(...full)), low = full.indexOf(Math.min(...full));
    if (!(a[top] - b[top] > a[low] - b[low])) fail(`${slug}: el auto de motor no gana en las rectas`);
    const flat = makeInput({ n: 4, extra: { cars: i.cars } }), Y = context(flat), avg = (Z, id) => Z.FR.reduce((s, f, k) => s + f * Z.cars[id].seg[k], 0);
    if (Math.abs(avg(X, 1) - avg(Y, 1)) > 0.5 || Math.abs(avg(X, 3) - avg(Y, 3)) > 0.5) fail(`${slug}: cambió el promedio de la vuelta`);
  }
  ok('sectores y rectas reales: cada sector dura lo del circuito y la vuelta de cada auto no cambia');
}
// Fin del Safety Car y del VSC: siempre se avisa antes, el líder maneja la relanzada y nadie pasa hasta la bandera verde
{
  let sc = 0, vsc = 0;
  for (let i = 0; i < 60; i++) {
    const o = runAll(makeInput({ laps: 14, kind: ['mixto', 'lento', 'velocidad'][i % 3] }), rnd(900 + i), []), E = [...o.events].sort((a, b) => a.t - b.t || a.seq - b.seq);
    let open = null, end = null, lead = null;
    for (const e of E) {
      if (e.kind === 'sc' || e.kind === 'vsc') { open = e.kind; end = lead = null; } else if (e.kind === 'red') open = null;
      else if (e.kind === 'sc_end' || e.kind === 'vsc_end') { if (e.kind !== `${open}_end`) fail('aviso de fin sin neutralización'); end = e; } else if (e.kind === 'restart') lead = e;
      else if (e.kind === 'overtake' && lead) fail(`pasada antes de la bandera verde: ${e.text}`);
      else if (e.kind === 'green' && open) {
        if (!end || end.t >= e.t || end.lap !== e.lap) fail(`${open} terminó sin aviso en la misma vuelta`);
        if (open === 'sc') { if (!lead || lead.t <= end.t || lead.t >= e.t) fail('la relanzada no la maneja el líder'); sc++; } else vsc++;
        open = end = lead = null;
      }
    }
  }
  if (sc < 5 || vsc < 5) fail(`pocos casos (${sc} SC, ${vsc} VSC)`);
  ok(`fin de Safety Car (${sc}) y VSC (${vsc}): avisado antes y relanzada con el líder`);
}

// Dos compuestos: en seco son obligatorios; si la carrera fue de mojado, no se obliga a parar ni se sanciona
{
  const multas = (moj) => { // todos con una sola goma de seco a dos vueltas del final
    const input = makeInput({ laps: 8 }), R = rnd(5), st = initState(input, R); let h = 0; const ev = [];
    const llega = (n) => { while (!st.done && Math.max(...Object.values(st.cars).map((c) => c.laps)) < n) { h += 3000; ev.push(...advance(st, input, R, [], h).events); } };
    llega(7); if (st.done) fail('terminó antes de tiempo');
    for (const c of Object.values(st.cars)) { c.used = [c.tyre]; c.pitThisLap = null; }
    if (moj) st.wx.moj = true; llega(99);
    return ev.filter((e) => /dos compuestos/.test(e.text)).length;
  };
  const seco = multas(false), moj = multas(true);
  if (!seco || moj) fail(`regla de dos compuestos: ${seco} sanciones en seco, ${moj} en mojado`);
  let n = 0; for (let i = 1; i <= 12; i++) { const o = runAll(makeInput({ laps: 12, rain: 95 }), rnd(i + 400), []); if (o.weather.some((w) => w.wet > 0.25)) { n++; if (o.events.some((e) => /dos compuestos/.test(e.text))) fail('sancionó en una carrera de mojado'); } }
  if (n < 3) fail(`pocas carreras de mojado (${n})`);
  ok(`dos compuestos: ${seco} sanciones en seco, ninguna en ${n} carreras de mojado`);
}
{ // Lluvia (sprint de Reino Unido, 28/12): el automático pasaba blando → intermedio → lluvia en dos vueltas seguidas
  let n = 0, stops = 0, twice = 0, late = 0;
  for (let i = 1; i <= 60; i++) {
    const o = runAll(makeInput({ laps: 14, rain: 85, sprint: true }), rnd(i + 900), []); if (!o.weather.some((w) => w.wet > 0.3)) continue; n++;
    const last = {}, hurt = new Set(o.events.filter((e) => e.kind === 'incident').flatMap((e) => e.drivers ?? []));
    for (const e of o.events.filter((x) => x.kind === 'pit')) { const id = e.drivers[0]; if (hurt.has(id)) continue; stops++; if (last[id] && e.lap - last[id] <= 1) twice++; if (e.lap >= 14) late++; last[id] = e.lap; }
  }
  if (n < 15 || stops < 100) fail(`pocas carreras de lluvia (${n}, ${stops})`);
  if (twice > stops * 0.02 || late) fail(`con lluvia paró dos vueltas seguidas ${twice} veces de ${stops}, y ${late} en la última vuelta`);
  ok(`lluvia: ${stops} paradas en ${n} carreras, ${twice} en vueltas seguidas`);
}
{ // «Lo decido yo» (Pancho, clasificación sprint de Reino Unido): el auto no sale solo ni estrena gomas que nadie pidió
  const q = makeInput({ session: 'clasificacion' }), salio = (o, id) => o.laps.some((l) => l.driver_id === id), man = (id, t) => ({ id: id * 10 + t, t, driver_id: id, kind: 'manual', value: null });
  let red = 0;
  for (let i = 1; i <= 12; i++) {
    // Autos 3 y 4, mismo equipo: el jefe pone a los dos en manual y sólo manda al 3. El 5 y el 6 arrancan en manual y no hay nadie en el muro
    const o = runAll(q, rnd(i + 1200), [man(3, 1000), man(4, 1000), { id: 9001, t: 60000, driver_id: 3, kind: 'go', value: { tyre: 'S', kind: 'push', set: 'new' } }, man(5, 0), man(6, 0)]);
    if (salio(o, 4)) fail(`semilla ${i}: salió solo en «Lo decido yo»`);
    if (!o.events.some((e) => /Piloto 4 sigue en boxes sin tiempo/.test(e.text))) fail('no avisó que faltaba mandarlo');
    if (!o.events.some((e) => /Nadie mandó a pista a Piloto 5/.test(e.text))) fail('sin nadie en el muro no lo sacó');
    // Bandera roja en práctica: pasa a manual durante la roja y no tiene que salir al reabrir
    const p = runAll(makeInput({ session: 'practica1' }), rnd(i + 1300), [{ id: 1, t: 200000, driver_id: 0, kind: 'red', value: { minutes: 8 } }, man(7, 500000), man(8, 500000)]);
    const from = p.events.find((e) => /Se reanuda la sesión/.test(e.text) && e.t > 500000); if (!from) continue; red++;
    if (p.laps.some((l) => [7, 8].includes(l.driver_id) && l.total_ms > from.t + 60000)) fail(`semilla ${i}: salió solo después de la bandera roja`);
  }
  if (red < 8) fail(`pocas banderas rojas (${red})`);
  ok(`«Lo decido yo»: nunca sale solo si hay jefe, avisa a tiempo, y la bandera roja no lo cambia (${red})`);
}
