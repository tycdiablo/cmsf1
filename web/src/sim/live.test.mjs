// Pruebas del motor en tiempo real (cmsf1-sim/9).  Uso: node src/sim/live.test.mjs
import { initState, advance, replay, toOutput, outputHash, ENGINE_VERSION, fmtLap } from './live.js';

const fail = (m) => { console.error('✗ ' + m); process.exit(1); };
const ok = (m) => console.log('✓ ' + m);

function makeInput(n = 16, laps = 12, extra = {}) {
  const drivers = [...Array(n)].map((_, i) => ({ id: i + 1, name: 'Piloto ' + (i + 1), team_id: (i >> 1) + 1, rating: 55 + ((i * 7) % 40), number: i + 1 }));
  const teams = [...new Set(drivers.map((d) => d.team_id))];
  return {
    engine: ENGINE_VERSION, race: { id: 1, name: 'GP de Prueba', round: 1, sprint: false, session: 'carrera' },
    circuit: { slug: 'x', name: 'X', laps, real_laps: 53, base_lap_ms: 82000, kind: 'mixto', overtaking: 55, pit_loss_ms: 21000, corners: ['la Ascari', 'la Parabólica'], turns: 11 },
    weather: { air_c: 22, track_c: 33, wind_kmh: 6, wind_dir: 90, humidity: 50, rain_prob: extra.rain ?? 5 },
    teams: teams.map((id) => ({ id, name: 'Equipo ' + id })), drivers,
    cars: teams.map((id) => ({ team_id: id, power: 40 + id * 3, drag: 50, downforce: 45 + id * 2, grip: 50, efficiency: 50, tyre_wear: 50, reliability: extra.rel ?? 40, pit_crew: 50 })),
    ...extra.input,
  };
}

const seeds = ['1f2e3d4c5b6a79881f2e3d4c5b6a7988', 'a1b2c3d4e5f60718293a4b5c6d7e8f90', '0badc0de0badc0de0badc0de0badc0de', 'feedfacecafebeef0011223344556677', '1234567890abcdef1234567890abcdef'];
const decisions = [
  { id: 1, t: 150000, driver_id: 3, kind: 'pace', value: 'push' },
  { id: 2, t: 200000, driver_id: 5, kind: 'box', value: { tyre: 'H' } },
  { id: 3, t: 420000, driver_id: 3, kind: 'auto' },
  { id: 4, t: 500000, driver_id: 7, kind: 'box', value: { tyre: 'S' } },
];

let sc = 0, dnf = 0;
for (const [i, seed] of seeds.entries()) {
  const input = makeInput(16, 12, { rain: i === 2 ? 90 : 5, rel: i === 3 ? 5 : 40 });
  // 1) De una (lo que corre /verificar)
  const full = replay(input, seed, decisions);
  // 2) De a pedacitos de 3 a 9 segundos, guardando y leyendo el estado como JSON (lo que hace el servidor)
  let state = JSON.parse(JSON.stringify(initState(input, seed)));
  const acc = { laps: [], events: [], weather: [] };
  let h = -1, step = 0;
  while (!state.done && step < 100000) {
    h += 3000 + ((step * 7919) % 6000); step++;
    const got = advance(state, input, seed, decisions, h);
    for (const x of got.laps) { if (x.total_ms > h) fail(`vuelta del futuro (${x.total_ms} > ${h})`); acc.laps.push(x); }
    for (const x of got.events) { if (x.t > h) fail(`evento del futuro (${x.t} > ${h}): ${x.text}`); acc.events.push(x); }
    for (const x of got.weather) { if (x.t > h) fail('clima del futuro'); acc.weather.push(x); }
    state = JSON.parse(JSON.stringify(state));
  }
  const chunked = toOutput(state, acc);
  const [h1, h2] = [await outputHash(full), await outputHash(chunked)];
  if (h1 !== h2) fail(`seed ${i}: de a pedacitos ≠ de una`);
  if (JSON.stringify(full.events) !== JSON.stringify(chunked.events)) fail(`seed ${i}: eventos distintos`);
  const seqs = chunked.events.map((e) => e.seq);
  if (new Set(seqs).size !== seqs.length) fail('seq repetido');
  const classified = full.results.filter((r) => r.status === 'fin').length;
  if (!full.results.length || full.results.length !== 16) fail('resultado incompleto');
  if (full.events.some((e) => e.kind === 'sc')) sc++;
  dnf += full.results.filter((r) => r.status === 'dnf').length;
  const pitBox = full.events.filter((e) => e.kind === 'pit' && e.text.includes('Decisión del jefe')).length;
  ok(`semilla ${i}: ${full.laps.length} vueltas, ${classified} clasificados, ${full.events.length} eventos, paradas ordenadas por el jefe: ${pitBox}, de a pedacitos = de una (${step} pasos)`);
}
ok(`carreras con Safety Car: ${sc}/${seeds.length}, abandonos totales: ${dnf}`);

// 3) Una decisión que llega después no cambia el pasado
{
  const input = makeInput(10, 8), seed = seeds[0];
  const a = replay(input, seed, []);
  const b = replay(input, seed, [{ id: 9, t: 300000, driver_id: 2, kind: 'box', value: { tyre: 'S' } }]);
  const before = (o) => JSON.stringify(o.laps.filter((x) => x.total_ms - (x.lap_ms ?? 0) < 300000 - 90000));
  if (before(a) !== before(b)) fail('una orden cambió vueltas anteriores a la orden');
  if (JSON.stringify(a.laps) === JSON.stringify(b.laps)) fail('la orden de parar no tuvo efecto');
  ok('las órdenes valen desde el sector siguiente y no cambian el pasado');
}

// 4) Con Safety Car la fila queda a 0,1 s
{
  let seen = false;
  for (const seed of seeds) {
    const o = replay(makeInput(16, 14, { rel: 2 }), seed, []);
    const scEv = o.events.find((e) => e.kind === 'sc');
    if (!scEv) continue;
    const lap = scEv.lap + 2;
    const rows = o.laps.filter((x) => x.lap === lap && x.status !== 'dnf').sort((a, b) => a.pos - b.pos);
    const ints = rows.slice(1, 6).map((r) => r.int_ms);
    if (ints.every((x) => x <= 400)) { seen = true; ok(`Safety Car: intervalos en la vuelta ${lap}: ${ints.map((x) => (x / 1000).toFixed(1)).join(' ')}`); break; }
  }
  if (!seen) console.log('… no apareció un Safety Car con la fila armada en estas semillas (no es error)');
}

// 4b) sc_v2: bajo SC el tiempo propio se respeta (la fila ya no se fija a 0,1 s) y lo anterior no cambia
{
  let seen = false;
  for (const seed of seeds) {
    const base = makeInput(16, 14, { rel: 2 });
    const a = replay(base, seed, []);
    const scEv = a.events.find((e) => e.kind === 'sc');
    if (!scEv) continue;
    const b = replay(makeInput(16, 14, { rel: 2, input: { features: { sc_v2: true } } }), seed, []);
    const pre = (o) => JSON.stringify(o.laps.filter((x) => x.total_ms < scEv.t));
    if (pre(a) !== pre(b)) fail('sc_v2 cambió vueltas anteriores al Safety Car');
    if (JSON.stringify(a.laps) === JSON.stringify(b.laps)) continue;
    const lap = scEv.lap + 2;
    const rows = b.laps.filter((x) => x.lap === lap && x.status !== 'dnf').sort((x, y) => x.pos - y.pos);
    const ints = rows.slice(1, 6).map((r) => r.int_ms);
    seen = true;
    ok(`Safety Car (sc_v2): intervalos en la vuelta ${lap}: ${ints.map((x) => (x / 1000).toFixed(1)).join(' ')} — el tiempo propio ya no se anula`);
    break;
  }
  if (!seen) console.log('… sc_v2 no se distinguió del comportamiento anterior en estas semillas (no es error)');
}

// 4c) defend_v2 + team_radios: la radio sale como evento y nada de lo anterior a la orden cambia
{
  const decs = [
    { id: 1, t: 150000, driver_id: 2, kind: 'defend', value: { for: 1 } },
    { id: 2, t: 160000, driver_id: 3, kind: 'radio', value: { text: 'Atacá cuando puedas' } },
  ];
  let seen = false;
  for (const seed of seeds) {
    const input = makeInput(16, 12, { input: { features: { defend_v2: true, team_radios: true } } });
    const withDec = replay(input, seed, decs);
    const radioEv = withDec.events.find((e) => e.kind === 'radio' && e.text.includes('Atacá cuando puedas'));
    if (!radioEv) continue;
    const plain = replay(input, seed, []);
    const pre = (o) => JSON.stringify(o.laps.filter((x) => x.total_ms < 150000));
    if (pre(withDec) !== pre(plain)) fail('defend/radio cambiaron vueltas anteriores a la orden');
    if (plain.events.some((e) => e.text?.includes('Atacá cuando puedas'))) fail('la radio apareció sin la orden');
    seen = true;
    ok(`defend/radio: radio de equipo en t=${radioEv.t} («Atacá cuando puedas») y lo previo intacto`);
    break;
  }
  if (!seen) fail('la radio de equipo nunca salió en ninguna semilla');
}

// 5) Prácticas y clasificación en tiempo real
for (const session of ['practica1', 'clasificacion']) {
  const base = makeInput(16, 1);
  const input = { ...base, race: { ...base.race, session }, format: session === 'practica1' ? { duration_ms: 20 * 60000 } : { q1_ms: 300000, q2_ms: 240000, q3_ms: 200000, break_ms: 60000 } };
  const dec = [
    { id: 1, t: 30000, driver_id: 4, kind: 'manual' },
    { id: 2, t: 90000, driver_id: 4, kind: 'go', value: { tyre: 'S', kind: 'push', laps: 2 } },
    { id: 3, t: 200000, driver_id: 4, kind: 'box' },
  ];
  for (const seed of seeds.slice(0, 3)) {
    const full = replay(input, seed, dec);
    let state = JSON.parse(JSON.stringify(initState(input, seed)));
    const acc = { laps: [], events: [], weather: [] };
    let h = -1, step = 0;
    while (!state.done && step < 100000) {
      h += 2000 + ((step * 7919) % 7000); step++;
      const got = advance(state, input, seed, dec, h);
      for (const x of got.laps) { if (x.total_ms > h) fail('vuelta del futuro en ' + session); acc.laps.push(x); }
      for (const x of got.events) { if (x.t > h) fail(`evento del futuro en ${session}: ${x.text}`); acc.events.push(x); }
      state = JSON.parse(JSON.stringify(state));
    }
    const chunked = toOutput(state, acc);
    if ((await outputHash(full)) !== (await outputHash(chunked))) fail(`${session}: de a pedacitos ≠ de una`);
    if (JSON.stringify(full.quali) !== JSON.stringify(chunked.quali)) fail(`${session}: tabla distinta`);
    if (full.quali.length !== 16 || !full.quali[0].best) fail(`${session}: tabla incompleta`);
    const mine = full.laps.filter((x) => x.driver_id === 4);
    const radio = full.events.find((e) => e.drivers?.includes(4) && e.kind === 'radio');
    ok(`${session} semilla ${seed.slice(0, 6)}: ${full.laps.length} vueltas cronometradas, pole/mejor ${fmtLap(full.quali[0].best)} · piloto en manual: ${mine.length} vueltas, salió por orden: ${!!radio}`);
  }
}

// 6) Juegos de neumáticos por fin de semana
{
  const alloc = { S: 3, M: 2, H: 2, I: 2, W: 1 };
  const total = (x) => Object.values(x.new_left).reduce((a, b) => a + b, 0) + Object.values(x.used).reduce((a, b) => a + b.length, 0);
  for (const session of ['practica1', 'clasificacion', 'carrera']) {
    const base = makeInput(12, session === 'carrera' ? 12 : 1);
    const input = { ...base, race: { ...base.race, session }, tyre_sets: { default: alloc },
      ...(session === 'practica1' ? { format: { duration_ms: 25 * 60000 } } : session === 'clasificacion' ? { format: { q1_ms: 300000, q2_ms: 240000, q3_ms: 200000, break_ms: 60000 } } : {}) };
    for (const seed of seeds.slice(0, 2)) {
      const full = replay(input, seed, []);
      let state = JSON.parse(JSON.stringify(initState(input, seed)));
      const acc = { laps: [], events: [], weather: [] };
      let h = -1, step = 0;
      while (!state.done && step < 100000) {
        h += 2500 + ((step * 7919) % 6000); step++;
        const got = advance(state, input, seed, [], h);
        acc.laps.push(...got.laps); acc.events.push(...got.events); acc.weather.push(...got.weather);
        state = JSON.parse(JSON.stringify(state));
      }
      const chunked = toOutput(state, acc);
      if ((await outputHash(full)) !== (await outputHash(chunked))) fail(`${session} con juegos: de a pedacitos ≠ de una`);
      if (JSON.stringify(full.tyres) !== JSON.stringify(chunked.tyres)) fail(`${session}: juegos distintos`);
      if (!full.tyres?.length) fail(`${session}: no informa juegos`);
      for (const x of full.tyres) {
        if (Object.values(x.new_left).some((v) => v < 0)) fail('juegos negativos');
        if (total(x) !== 10) fail(`${session}: se perdieron o aparecieron juegos (${total(x)})`);
      }
      const usedS = full.tyres.reduce((a, x) => a + (alloc.S - x.new_left.S), 0);
      ok(`${session} con juegos: ${full.tyres.length} pilotos, blandos nuevos usados en total ${usedS}, de a pedacitos = de una`);
    }
  }
  // Sin juegos en las entradas: resultado idéntico al de antes (no aparece "tyres")
  const o = replay(makeInput(8, 6), seeds[0], []);
  if (o.tyres) fail('sin juegos no debería informar tyres');
  ok('sin juegos configurados, el motor se comporta igual que antes');
}

// 7) Física (neumáticos, frenos, ERS, DRS, aire sucio, evolución de pista)
{
  const physics = { tyre: true, brakes: true, ers: true, drs: true, dirty: true, evo: true };
  let sumDelta = 0, n = 0, sameTop = 0;
  for (const [i, seed] of seeds.entries()) {
    const base = makeInput(16, 14, { rel: 40 });
    const input = { ...base, physics, circuit: { ...base.circuit, drs_zones: 2 }, weather: { ...base.weather, track_c: 20 + i * 8 } };
    const full = replay(input, seed, [{ id: 1, t: 100000, driver_id: 4, kind: 'ers', value: 'attack' }]);
    let state = JSON.parse(JSON.stringify(initState(input, seed)));
    const acc = { laps: [], events: [], weather: [] };
    let h = -1, step = 0;
    while (!state.done && step < 100000) {
      h += 3000 + ((step * 7919) % 6000); step++;
      const got = advance(state, input, seed, [{ id: 1, t: 100000, driver_id: 4, kind: 'ers', value: 'attack' }], h);
      for (const x of got.laps) { if (x.total_ms > h) fail('vuelta del futuro con física'); acc.laps.push(x); }
      for (const x of got.events) { if (x.t > h) fail('evento del futuro con física'); acc.events.push(x); }
      acc.weather.push(...got.weather);
      state = JSON.parse(JSON.stringify(state));
    }
    if ((await outputHash(full)) !== (await outputHash(toOutput(state, acc)))) fail(`física semilla ${i}: de a pedacitos ≠ de una`);
    // Calibración: misma carrera sin física → tiempos parecidos y mismo tipo de orden
    const plain = replay(base, seed, []);
    const avg = (o) => { const v = o.laps.filter((x) => x.lap_ms && x.lap > 1).map((x) => x.lap_ms); return v.reduce((a, b) => a + b, 0) / v.length; };
    sumDelta += avg(full) - avg(plain); n++;
    const top = (o) => o.results.slice(0, 5).map((r) => r.driver_id);
    sameTop += top(full).filter((x) => top(plain).includes(x)).length;
    if (!state.cars[4].ers && !Object.values(state.cars).some((c) => c.ers)) fail('ERS sin estado');
  }
  ok(`física: de a pedacitos = de una; diferencia media de vuelta vs. sin física ${(sumDelta / n / 1000).toFixed(3)} s; top 5 compartido ${sameTop}/${n * 5}`);
  if (Math.abs(sumDelta / n) > 1500) fail('la física cambia demasiado el ritmo medio (descalibra la liga)');
  if (sameTop < n * 2) fail('la física desordena demasiado la liga');
}

// 8) Carrera de prueba como jefe de equipo: todas las órdenes juntas, de a pedacitos = de una
{
  const chief = [
    { id: 1, t: 120000, driver_id: 2, kind: 'pace', value: 'push' },
    { id: 2, t: 180000, driver_id: 2, kind: 'pace', value: 'conserve' },
    { id: 3, t: 200000, driver_id: 2, kind: 'ers', value: 'attack' },
    { id: 4, t: 220000, driver_id: 4, kind: 'radio', value: { text: 'Atacá cuando puedas' } },
    { id: 5, t: 260000, driver_id: 5, kind: 'pilot_radio', value: { text: 'Las gomas se están cayendo' } },
    { id: 6, t: 350000, driver_id: 2, kind: 'defend', value: { for: 1 } },
    { id: 7, t: 400000, driver_id: 3, kind: 'box', value: { tyre: 'H' } },
    { id: 8, t: 520000, driver_id: 6, kind: 'retire', value: null },
    { id: 9, t: 100000, driver_id: 7, kind: 'manual', value: null },
    { id: 10, t: 600000, driver_id: 7, kind: 'box', value: { tyre: 'S' } },
  ];
  const features = { orders_v2: true, defend_v2: true, team_radios: true };
  let scRaces = 0;
  for (const [name, extra] of [['normal', {}], ['con safety car', { rel: 2 }]]) {
    for (const seed of seeds) {
      const input = makeInput(16, 14, { ...extra, input: { features } });
      const full = replay(input, seed, chief);
      let state = JSON.parse(JSON.stringify(initState(input, seed)));
      const acc = { laps: [], events: [], weather: [] };
      let h = -1, step = 0;
      while (!state.done && step < 100000) {
        h += 2500 + ((step * 7919) % 6000); step++;
        const got = advance(state, input, seed, chief, h);
        for (const x of got.laps) { if (x.total_ms > h) fail(`jefe ${name}: vuelta del futuro`); acc.laps.push(x); }
        for (const x of got.events) { if (x.t > h) fail(`jefe ${name}: evento del futuro`); acc.events.push(x); }
        acc.weather.push(...got.weather);
        state = JSON.parse(JSON.stringify(state));
      }
      const chunked = toOutput(state, acc);
      if ((await outputHash(full)) !== (await outputHash(chunked))) fail(`jefe ${name} semilla ${seed.slice(0, 6)}: de a pedacitos ≠ de una`);
      if (full.results.length !== 16) fail(`jefe ${name}: resultado incompleto`);
      if (full.events.some((e) => e.kind === 'sc')) scRaces++;
      for (const d of [...Array(16).keys()].map((i) => i + 1)) {
        const rows = full.laps.filter((x) => x.driver_id === d);
        for (let i = 0; i < rows.length; i++) {
          if (!Number.isFinite(rows[i].total_ms)) fail(`jefe ${name}: total_ms no finito (piloto ${d})`);
          if (rows[i].lap_ms == null && rows[i].status !== 'dnf') fail(`jefe ${name}: vuelta sin tiempo que no es abandono (piloto ${d})`);
          if (i && rows[i].total_ms <= rows[i - 1].total_ms) fail(`jefe ${name}: tiempos no crecientes (piloto ${d})`);
        }
      }
      if (!full.events.some((e) => e.kind === 'radio' && e.text.includes('Atacá cuando puedas'))) fail(`jefe ${name}: no salió la radio del jefe`);
      if (!full.events.some((e) => e.kind === 'radio' && e.text.includes('Las gomas se están cayendo'))) fail(`jefe ${name}: no salió la radio del piloto`);
      const r6 = full.results.find((r) => r.driver_id === 6);
      if (r6.status !== 'dnf') fail(`jefe ${name}: el retiro no dejó DNF al piloto 6 (quedó ${r6.status})`);
      const pits3 = full.laps.filter((x) => x.driver_id === 3).reduce((m, x) => Math.max(m, x.pits), 0);
      if (!pits3) fail(`jefe ${name}: la orden de boxes al 3 no se cumplió`);
      const rows3 = full.laps.filter((x) => x.driver_id === 3).sort((a, b) => a.lap - b.lap);
      const i3 = rows3.findIndex((x) => x.total_ms >= 400000);
      const lap3 = rows3[i3]?.lap;
      if (i3 < 0 || rows3[i3].pits <= (rows3[i3 - 1]?.pits ?? 0)) fail(`jefe ${name}: boxes del 3 no fue en la vuelta de la orden (orden v${lap3})`);
    }
    ok(`jefe (${name}): órdenes, radios, defend, boxes en la vuelta y retiro OK en 5 semillas`);
  }
  console.log(`… carreras con Safety Car en la prueba de jefe: ${scRaces}/10`);
}

// 9) orders_v2 en sesiones: rebufo con proximidad y bloqueo mutuo, salir sin la espera de boxes, batería que varía
{
  const base = makeInput(16, 1);
  const input = { ...base, race: { ...base.race, session: 'practica1' }, format: { duration_ms: 20 * 60000 }, features: { orders_v2: true, manual_hold: true, run_laps: true, team_orders: true } };
  const decGo = (d, t, laps) => ({ id: t, t, driver_id: d, kind: 'go', value: { tyre: 'S', kind: 'push', laps } });
  const baseDec = [
    { id: 1, t: 10000, driver_id: 1, kind: 'manual', value: null },
    { id: 2, t: 10000, driver_id: 2, kind: 'manual', value: null },
    decGo(1, 90000, 3), decGo(2, 91000, 3),
  ];
  const bestOf = (o, d) => o.quali.find((x) => x.driver_id === d)?.best ?? null;
  const plain = replay(input, seeds[0], baseDec);
  const towed = replay(input, seeds[0], [...baseDec, { id: 9, t: 80000, driver_id: 1, kind: 'tow', value: { for: 2 } }]);
  if (!(bestOf(towed, 2) < bestOf(plain, 2))) fail(`rebufo: el 2 no mejoró con rebufo (${bestOf(towed, 2)} vs ${bestOf(plain, 2)})`);
  const mutual = replay(input, seeds[0], [...baseDec,
    { id: 9, t: 80000, driver_id: 1, kind: 'tow', value: { for: 2 } },
    { id: 10, t: 85000, driver_id: 2, kind: 'tow', value: { for: 1 } }]);
  if (!(bestOf(mutual, 2) <= bestOf(towed, 2) + 300 && bestOf(mutual, 2) < bestOf(plain, 2))) fail('rebufo mutuo: el que recibe tiene que seguir beneficiándose de la primera orden');
  if (bestOf(mutual, 1) < bestOf(plain, 1) - 1) fail('rebufo mutuo: el que da no debería mejorar por la vuelta');
  ok(`rebufo en sesión: el 2 mejora (${fmtLap(bestOf(plain, 2))} → ${fmtLap(bestOf(towed, 2))}) y sin doble sentido a la vez`);

  // Salir a pista ni bien lo ordena el jefe (sin esperar el tiempo mínimo de boxes)
  const decInOut = [
    { id: 1, t: 30000, driver_id: 4, kind: 'manual', value: null },
    decGo(4, 90000, 3),
    { id: 3, t: 130000, driver_id: 4, kind: 'box', value: null },
    decGo(4, 280000, 2),
  ];
  const o2 = replay(input, seeds[0], decInOut);
  const radios = o2.events.filter((e) => e.kind === 'radio' && e.drivers?.includes(4) && e.text.includes('sale a pista'));
  if (radios.length < 2) fail(`salir sin espera: no salió dos veces (${radios.length})`);
  if (!(radios[1].t >= 280000 && radios[1].t < 315000)) fail(`salir sin espera: la segunda salida fue en t=${radios[1].t} (esperado apenas ordenado, antes de 315000)`);
  ok(`salir a pista al instante: segunda salida ${fmtLap(radios[1].t)} tras la orden, sin la espera de boxes`);

  // Batería en automático: oscila sola (no queda clavada)
  const rInput = makeInput(16, 14, { input: { features: { orders_v2: true }, physics: { ers: true } } });
  let st8 = JSON.parse(JSON.stringify(initState(rInput, seeds[0])));
  const bats = new Set();
  for (let h = 100000; h <= 900000; h += 100000) {
    advance(st8, rInput, seeds[0], [], h);
    st8 = JSON.parse(JSON.stringify(st8));
    if (st8.cars[1].bat != null) bats.add(Math.round(st8.cars[1].bat));
  }
  if (bats.size < 2) fail(`batería automática: no varió (${[...bats].join(',')})`);
  ok(`batería en automático: varía sola durante la carrera (${[...bats].sort((a, b) => a - b).join(' → ')})`);
}

// 8b) Sesión con orders_v2: la orden de boxes entra al terminar la vuelta en curso, sin in-lap
{
  const base = makeInput(16, 1);
  const input = { ...base, race: { ...base.race, session: 'practica1' }, format: { duration_ms: 20 * 60000 }, features: { orders_v2: true, manual_hold: true, run_laps: true } };
  const dec = [
    { id: 1, t: 30000, driver_id: 4, kind: 'manual', value: null },
    { id: 2, t: 90000, driver_id: 4, kind: 'go', value: { tyre: 'S', kind: 'push', laps: 6 } },
    { id: 3, t: 210000, driver_id: 4, kind: 'box', value: null },
  ];
  const full = replay(input, seeds[0], dec);
  const mine = full.laps.filter((x) => x.driver_id === 4 && x.lap_ms).sort((a, b) => a.total_ms - b.total_ms);
  const boxLap = mine.find((x) => x.total_ms >= 210000);
  if (!boxLap) fail('sesión orders_v2: el piloto 4 no marcó vueltas tras salir');
  const after = mine.filter((x) => x.total_ms > boxLap.total_ms);
  if (after.length) fail(`sesión orders_v2: siguió cronometrando tras la orden de boxes (${after.length} vueltas de más)`);
  ok(`sesión orders_v2: boxes al terminar la vuelta ${boxLap.lap} de la orden, sin in-lap extra (${mine.length} vueltas cronometradas)`);
}

// sc_v2: con Safety Car la fila se arma detrás del líder (no quedan diferencias de 15 s) y parar cuesta tiempo
{
  let checked = 0;
  for (let k = 0; k < 200 && checked < 3; k++) {
    const seed = (k.toString(16).padStart(4, '0')).repeat(8);
    const input = makeInput(18, 26, { rel: 8, input: { features: { race_v2: true, wear_v2: true, tyre_wear: true, sc_v2: true } } });
    const out = replay(input, seed, []);
    const sc = out.events.find((e) => e.kind === 'sc');
    const green = sc && out.events.find((e) => e.kind === 'green' && e.t > sc.t);
    if (!sc || !green || green.lap - sc.lap < 2) continue;
    const rows = out.laps.filter((l) => l.lap === green.lap - 1 && l.status === 'run' && l.gap_ms != null).sort((a, b) => a.pos - b.pos);
    const p8 = rows[7]?.gap_ms;
    if (p8 == null) continue;
    if (p8 > 4000) fail(`sc_v2: con Safety Car el P8 sigue a ${(p8 / 1000).toFixed(1)} s del líder (semilla ${k})`);
    checked++;
  }
  if (!checked) fail('sc_v2: no encontré ninguna carrera de prueba con Safety Car');
  ok(`sc_v2: con Safety Car la fila se arma detrás del líder (${checked} carreras de prueba)`);
}

// luck_v2: mismo sorteo, la mitad de azar (forma + setup) — el resto de la carrera no cambia de forma
{
  const a = makeInput(16, 8), b = makeInput(16, 8, { input: { features: { luck_v2: true } } });
  const sa = initState(a, seeds[0]), sb = initState(b, seeds[0]);
  if (JSON.stringify(Object.keys(sa)) !== JSON.stringify(Object.keys(sb))) fail('luck_v2 cambia el estado');
  const ra = replay(a, seeds[0], []), rb = replay(b, seeds[0], []);
  if (!rb.results.length || rb.results.length !== ra.results.length) fail('luck_v2: resultado incompleto');
  ok('luck_v2: la carrera corre completa con la mitad de azar');
}

// Cronometraje en vivo (lib/timing.js): con el estado del motor adelantado ~9 s respecto de la transmisión,
// el orden por líneas de cronometraje coincide con el real en todo momento.
{
  const { timingTower } = await import('../lib/timing.js');
  const input = makeInput(16, 10, { input: { features: { race_v2: true, wear_v2: true, tyre_wear: true, sc_v2: true } } });
  const full = replay(input, seeds[1], []);
  const byAll = new Map(); for (const r of full.laps) { if (!byAll.has(r.driver_id)) byAll.set(r.driver_id, []); byAll.get(r.driver_id).push(r); }
  const truth = (t) => [...byAll.entries()].map(([id, rows]) => {
    let g = 0, at = 0, out = false;
    for (const r of [...rows].sort((a, b) => a.lap - b.lap)) {
      if (r.status === 'dnf') { if (r.total_ms <= t) out = true; break; }
      const st = r.total_ms - (r.lap_ms ?? 0);
      for (let k = 0; k < 3; k++) { const ln = st + (r.secs ?? []).slice(0, k).reduce((a, b) => a + b, 0); if (ln <= t) { g = 3 * (r.lap - 1) + k; at = ln; } }
      if (r.total_ms <= t) { g = 3 * r.lap; at = r.total_ms; }
    }
    return { id, g, at, out };
  }).sort((a, b) => (a.out - b.out) || (b.g - a.g) || (a.at - b.at)).map((x) => x.id);
  let state = JSON.parse(JSON.stringify(initState(input, seeds[1]))); const pub = []; let h = 0, n = 0;
  while (!state.done) {
    h += 4000; pub.push(...advance(state, input, seeds[1], [], h).laps);
    const t = h - 9000; if (t < 60000) continue;
    const positions = { cars: Object.values(state.cars).map((c) => ({ id: c.id, w: c.out ? 'out' : c.done ? 'fin' : 'track', s: c.sec, t0: c.tStart, te: c.tEnd, ls: c.lapStart, sm: c.secMs, lap: c.laps })) };
    const by = new Map(); for (const r of pub.filter((r) => r.total_ms <= t)) { if (!by.has(r.driver_id)) by.set(r.driver_id, []); by.get(r.driver_id).push(r); }
    const got = [...timingTower(positions, by, t).entries()].sort((a, b) => a[1].pos - b[1].pos).map(([id]) => id);
    if (JSON.stringify(got) !== JSON.stringify(truth(t))) fail(`cronometraje en vivo: orden distinto del real en t=${t}`);
    n++;
  }
  ok(`cronometraje en vivo: orden igual al real en ${n} momentos de la transmisión`);
}

// Cronometraje CONTINUO (liveTower): en cualquier instante, orden y diferencia con el líder iguales a los reales
// (posición interpolada dentro de cada sector), con Safety Car y abandonos incluidos.
{
  const { liveTower } = await import('../lib/timing.js');
  let n = 0, worst = 0;
  for (const seed of [seeds[1], '13572468'.repeat(4)]) {
    const input = makeInput(16, 12, { input: { features: { race_v2: true, wear_v2: true, tyre_wear: true, sc_v2: true, luck_v2: true } } });
    const full = replay(input, seed, []);
    const byAll = new Map(); for (const r of full.laps) { if (!byAll.has(r.driver_id)) byAll.set(r.driver_id, []); byAll.get(r.driver_id).push(r); }
    const lines = new Map(), dnfAt = new Map();
    for (const [id, rows] of byAll) {
      rows.sort((a, b) => a.lap - b.lap); const L = [];
      for (const r of rows) { if (r.status === 'dnf' || r.lap_ms == null) break; let a = r.total_ms - r.lap_ms; for (let k = 0; k < 3; k++) { L.push([3 * (r.lap - 1) + k, a]); a += r.secs[k]; } }
      const last = rows.filter((r) => r.status !== 'dnf').at(-1); if (last) L.push([3 * last.lap, last.total_ms]);
      lines.set(id, L); dnfAt.set(id, rows.find((r) => r.status === 'dnf')?.total_ms ?? Infinity);
    }
    const posAt = (id, t) => { const L = lines.get(id); for (let i = L.length - 1; i >= 0; i--) if (L[i][1] <= t) { const nx = L[i + 1]; return nx ? (L[i][0] + (t - L[i][1]) / (nx[1] - L[i][1])) / 3 : L[i][0] / 3; } return 0; };
    const timeAtP = (id, p) => { const L = lines.get(id), g = p * 3; for (let i = 0; i < L.length - 1; i++) if (L[i][0] <= g && g <= L[i + 1][0]) return L[i][1] + (g - L[i][0]) * (L[i + 1][1] - L[i][1]); return null; };
    // Fuera de la comparación: autos que ya no cruzan otra línea (abandonan antes; la "verdad" los deja quietos)
    const skip = (id, t) => t >= dnfAt.get(id) || (dnfAt.get(id) < Infinity && (!lines.get(id).length || lines.get(id).at(-1)[1] <= t));
    let state = JSON.parse(JSON.stringify(initState(input, seed))); const pub = []; let h = 0;
    while (!state.done) {
      h += 3000; pub.push(...advance(state, input, seed, [], h).laps);
      for (const t of [h - 12000, h - 10500, h - 9000]) {
        if (t < 60000) continue;
        const positions = { cars: Object.values(state.cars).map((c) => ({ id: c.id, w: c.out ? 'out' : c.done ? 'fin' : 'track', s: c.sec, t0: c.tStart, te: c.tEnd, ls: c.lapStart, sm: [...c.secMs], lap: c.laps })) };
        const by = new Map(); for (const r of pub.filter((r) => r.total_ms <= t)) { if (!by.has(r.driver_id)) by.set(r.driver_id, []); by.get(r.driver_id).push(r); }
        const tm = liveTower(positions, by, t);
        const got = [...tm.entries()].sort((a, b) => a[1].pos - b[1].pos).map(([id]) => id).filter((id) => !skip(id, t));
        const truth = [...byAll.keys()].filter((id) => !skip(id, t)).map((id) => [id, posAt(id, t)])
          .sort((a, b) => (b[1] - a[1]) || (lines.get(a[0]).at(-1)[1] - lines.get(b[0]).at(-1)[1])).map(([id]) => id);
        if (JSON.stringify(got) !== JSON.stringify(truth)) fail(`cronometraje continuo: orden distinto del real en t=${t}`);
        const lead = truth[0];
        for (const id of got.slice(1)) {
          const x = tm.get(id); if (x.lapsDown || x.gapMs == null || x.fin) continue;
          const T = timeAtP(lead, posAt(id, t)); if (T == null) continue;
          worst = Math.max(worst, Math.abs(t - T - x.gapMs));
        }
        n++;
      }
    }
  }
  if (worst > 100) fail(`cronometraje continuo: diferencia con el líder errada en ${Math.round(worst)} ms`);
  ok(`cronometraje continuo: orden y diferencias iguales a las reales en ${n} momentos (error máx. ${Math.round(worst)} ms)`);
}

// realism_v1: DRS con aviso (desde la vuelta 3 y dos vueltas después de cada relargada), aire sucio según la pista,
// bloqueos y más errores bajo presión; la sanción de grilla con driver_id va sólo a ese auto. Determinista en pedacitos.
{
  const physics = { tyre: true, brakes: true, ers: true, drs: true, dirty: true, evo: true };
  const feats = { tyre_wear: true, wear_v2: true, race_v2: true, sc_v2: true, orders_v2: true, luck_v2: true, react_v1: true, punctures: true };
  let lock = 0, drs = 0, ot = [0, 0], err = [0, 0], runs = 0;
  for (const [i, seed] of seeds.entries()) {
    for (const rv of [false, true]) {
      const input = makeInput(20, 20, { input: { physics, features: { ...feats, ...(rv ? { realism_v1: true } : {}) },
        grid_penalties: rv ? [{ team_id: 2, places: 5, driver_id: 3, reason: 'cambio de unidad de potencia' }] : undefined } });
      input.circuit = { ...input.circuit, drs_zones: 2, kind: i % 2 ? 'lento' : 'mixto' };
      const full = replay(input, seed, []);
      let state = JSON.parse(JSON.stringify(initState(input, seed))); const evs = []; let h = -1, k = 0;
      while (!state.done && k < 100000) { h += 2000 + ((k * 7919) % 7000); k++; evs.push(...advance(state, input, seed, [], h).events); state = JSON.parse(JSON.stringify(state)); }
      if (JSON.stringify(evs) !== JSON.stringify(full.events)) fail(`realism_v1=${rv}: de a pedacitos no da lo mismo que de una`);
      if (!full.results?.length) fail('realism_v1: la carrera no terminó');
      ot[+rv] += full.events.filter((e) => e.kind === 'overtake').length;
      err[+rv] += full.events.filter((e) => ['error', 'spin', 'lockup'].includes(e.kind)).length;
      if (rv) {
        runs++;
        lock += full.events.filter((e) => e.kind === 'lockup').length;
        const d = full.events.filter((e) => e.kind === 'drs');
        drs += d.length;
        if (d.length && d[0].lap < 3) fail('realism_v1: DRS habilitado antes de la vuelta 3');
        const g = initState(input, seed).grid;
        if (g.indexOf(3) < 5) fail('realism_v1: la sanción del piloto 3 no se aplicó');
        if (Math.abs(g.indexOf(4) - initState({ ...input, grid_penalties: undefined }, seed).grid.indexOf(4)) > 1) fail('realism_v1: la sanción le tocó también al compañero');
        if (!full.events.some((e) => e.kind === 'penalty' && /Piloto 3 larga con 5/.test(e.text))) fail('realism_v1: falta el aviso de la sanción');
      }
    }
  }
  if (!drs) fail('realism_v1: no hubo aviso de DRS');
  ok(`realism_v1: ${runs} carreras deterministas · ${drs} avisos de DRS · ${lock} bloqueos · adelantamientos ${ot[0]} → ${ot[1]} · errores ${err[0]} → ${err[1]} · sanción sólo al piloto`);
}

// auto_tyres_v1: sin aprobación el automático no estrena juegos (en prácticas se queda en boxes si no hay usados);
// con aprobación estrena como mucho los aprobados; en la clasificación sale igual. Determinista de a pedacitos.
{
  const alloc = { S: 3, M: 2, H: 2, I: 2, W: 1 };
  const newUsed = (out, id) => { const t = out.tyres.find((x) => x.driver_id === id); return Object.entries(alloc).reduce((a, [k, n]) => a + n - (t?.new_left?.[k] ?? 0), 0); };
  for (const session of ['practica1', 'clasificacion']) {
    const base = makeInput(8, 1);
    const mk = (auto_new) => ({ ...base, race: { ...base.race, session }, tyre_sets: { default: alloc }, features: { auto_tyres_v1: true, manual_hold: true, run_laps: true },
      ...(auto_new ? { auto_new } : {}),
      ...(session === 'practica1' ? { format: { duration_ms: 25 * 60000 } } : { format: { q1_ms: 300000, q2_ms: 240000, q3_ms: 200000, break_ms: 60000 } }) });
    const seed = seeds[0];
    const none = replay(mk(null), seed, []), two = replay(mk({ 1: 2, 2: 2 }), seed, []);
    let state = JSON.parse(JSON.stringify(initState(mk({ 1: 2 }), seed))); const acc = { laps: [], events: [], weather: [] }; let h = -1, k = 0;
    while (!state.done && k < 100000) { h += 3000 + ((k * 7919) % 5000); k++; const g = advance(state, mk({ 1: 2 }), seed, [], h); acc.laps.push(...g.laps); acc.events.push(...g.events); acc.weather.push(...g.weather); state = JSON.parse(JSON.stringify(state)); }
    if ((await outputHash(replay(mk({ 1: 2 }), seed, []))) !== (await outputHash(toOutput(state, acc)))) fail(`auto_tyres_v1 ${session}: de a pedacitos ≠ de una`);
    for (const id of [1, 2, 3]) {
      if (session === 'practica1' && newUsed(none, id) !== 0) fail(`auto_tyres_v1: en prácticas estrenó ${newUsed(none, id)} juegos sin aprobación`);
      if (newUsed(two, id) > (id <= 2 ? 2 : session === 'practica1' ? 0 : 3)) fail(`auto_tyres_v1: el piloto ${id} estrenó de más (${newUsed(two, id)})`);
    }
    const lapsNone = none.laps.filter((r) => r.lap_ms).length, lapsTwo = two.laps.filter((r) => r.driver_id <= 2 && r.lap_ms).length;
    if (session === 'practica1' && lapsNone !== 0) fail('auto_tyres_v1: sin usados ni aprobación igual giró en prácticas');
    if (lapsTwo === 0) fail(`auto_tyres_v1 ${session}: con aprobación no giró`);
    if (session === 'clasificacion' && !none.laps.some((r) => r.lap_ms)) fail('auto_tyres_v1: en la clasificación no salió nadie');
    // auto_tyres_v2: sin aprobación cargada sale como siempre; con aprobación respeta el límite
    const v2 = (auto_new) => { const x = mk(auto_new); x.features = { ...x.features, auto_tyres_v2: true }; return x; };
    const freeV2 = replay(v2({ 1: 2 }), seed, []);
    const lapsOf = (out, id) => out.laps.filter((r) => r.driver_id === id && r.lap_ms).length;
    if (!lapsOf(freeV2, 3)) fail(`auto_tyres_v2 ${session}: sin aprobación no salió a pista`);
    if (newUsed(freeV2, 1) > 2) fail(`auto_tyres_v2 ${session}: con límite 2 estrenó ${newUsed(freeV2, 1)}`);
    ok(`auto_tyres_v2 ${session}: sin aprobación ${lapsOf(freeV2, 3)} vueltas y ${newUsed(freeV2, 3)} juegos nuevos · con límite 2 usó ${newUsed(freeV2, 1)}`);
    ok(`auto_tyres_v1 ${session}: sin aprobación ${newUsed(none, 1)} juegos nuevos · aprobados 2 → usó ${newUsed(two, 1)} · vueltas con aprobación ${lapsTwo}`);
  }
}

// pits_v2: sanciones cumplidas en la parada, doble parada y liberación insegura. Determinista de a pedacitos.
{
  const physics = { tyre: true, brakes: true, ers: true, drs: true, dirty: true, evo: true };
  const feats = { tyre_wear: true, wear_v2: true, race_v2: true, sc_v2: true, orders_v2: true, luck_v2: true, react_v1: true, realism_v1: true, pits_v2: true };
  let served = 0, waits = 0, unsafe = 0, runs = 0;
  for (const seed of seeds) {
    const input = makeInput(20, 24, { input: { physics, features: feats } });
    input.cars = input.cars.map((c) => ({ ...c, pit_crew: 30 }));
    const full = replay(input, seed, []);
    let state = JSON.parse(JSON.stringify(initState(input, seed))); const evs = []; let h = -1, k = 0;
    while (!state.done && k < 100000) { h += 2000 + ((k * 7919) % 7000); k++; evs.push(...advance(state, input, seed, [], h).events); state = JSON.parse(JSON.stringify(state)); }
    if (JSON.stringify(evs) !== JSON.stringify(full.events)) fail('pits_v2: de a pedacitos no da lo mismo que de una');
    if (!full.results?.length) fail('pits_v2: la carrera no terminó');
    served += full.events.filter((e) => /cumple su sanción/.test(e.text)).length;
    waits += full.events.filter((e) => e.kind === 'pit_wait').length;
    unsafe += full.events.filter((e) => e.kind === 'investigation').length;
    runs++;
  }
  ok(`pits_v2: ${runs} carreras deterministas · ${served} sanciones cumplidas en boxes · ${waits} dobles paradas con espera · ${unsafe} liberaciones inseguras`);
}

// cancel_v2: en prácticas, "Cancelar parada" antes de terminar la vuelta → sigue en pista
{
  const base = makeInput(6, 10);
  const mk = (cancel) => ({ ...base, race: { ...base.race, session: 'practica1' }, format: { duration_ms: 20 * 60000 },
    features: { manual_hold: true, run_laps: true, orders_v2: true, ...(cancel ? { cancel_v2: true } : {}) } });
  const dec = (withCancel) => [
    { id: 1, t: 1000, driver_id: 1, kind: 'manual' },
    { id: 2, t: 2000, driver_id: 1, kind: 'go', value: { kind: 'push', tyre: 'M' } },
    { id: 3, t: 300000, driver_id: 1, kind: 'box' },
    ...(withCancel ? [{ id: 4, t: 303000, driver_id: 1, kind: 'cancel_box' }] : []),
  ];
  const laps = (out) => out.laps.filter((r) => r.driver_id === 1 && r.lap_ms).length;
  const seed = seeds[1];
  const noCancel = replay(mk(true), seed, dec(false)), cancelled = replay(mk(true), seed, dec(true)), oldEngine = replay(mk(false), seed, dec(true));
  if (laps(cancelled) <= laps(noCancel)) fail(`cancel_v2: cancelada dio ${laps(cancelled)} vueltas y sin cancelar ${laps(noCancel)}`);
  if (laps(oldEngine) !== laps(noCancel)) fail('cancel_v2: sin la función, cancelar cambió algo (carreras viejas)');
  if (!cancelled.events.some((e) => /parada cancelada/.test(e.text))) fail('cancel_v2: no avisó por radio');
  ok(`cancel_v2: sin cancelar ${laps(noCancel)} vueltas · cancelando ${laps(cancelled)} vueltas · motor viejo igual que antes`);
}

// life_v2: en prácticas el desgaste sale de la duración del Panel (duro 47,1 % de 51 vueltas = 24 vueltas hasta el bajón)
{
  const base = makeInput(4, 51);
  base.circuit.tyre_life = { S: 0.255, M: 0.353, H: 0.471 };
  const mk = (v2) => ({ ...base, race: { ...base.race, session: 'practica2' }, format: { duration_ms: 90 * 60000 },
    features: { manual_hold: true, run_laps: true, orders_v2: true, tyre_wear: true, wear_v2: true, ...(v2 ? { life_v2: true } : {}) } });
  const dec = [{ id: 1, t: 1000, driver_id: 1, kind: 'manual' }, { id: 2, t: 2000, driver_id: 1, kind: 'go', value: { kind: 'long', tyre: 'H', laps: 30 } }];
  const out = replay(mk(true), seeds[2], dec), old = replay(mk(false), seeds[2], dec);
  const wearAt = (o) => { const st = o.state ?? null; return st; };
  // vueltas de la tanda larga hasta pasar 70 % (estimado con el mismo cálculo: 70 / vida × factor de ritmo de tanda larga)
  const longLaps = out.laps.filter((r) => r.driver_id === 1 && r.lap_ms).length;
  if (longLaps < 20) fail(`life_v2: la tanda larga hizo sólo ${longLaps} vueltas`);
  // la tanda vieja y la nueva tienen que dar tiempos distintos (cambió el desgaste) y la vieja igual que siempre
  const sum = (o) => o.laps.filter((r) => r.driver_id === 1 && r.lap_ms).slice(15, 25).reduce((a, r) => a + r.lap_ms, 0);
  if (sum(out) <= sum(old)) fail('life_v2: con 24 vueltas de vida el duro tendría que caer más que con el desgaste viejo');
  ok(`life_v2: tanda larga de ${longLaps} vueltas · vueltas 16-25 ${((sum(out) - sum(old)) / 10000).toFixed(2)} s más lentas en promedio que con el desgaste viejo`);
}

// sprint_strat_v1: en la sprint vale la estrategia del jefe (también sin paradas); sin la función, medio de punta a punta
{
  const base = makeInput(6, 12);
  const mk = (v1, custom) => ({ ...base, race: { ...base.race, session: 'sprint', sprint: true }, features: { race_v2: true, ...(v1 ? { sprint_strat_v1: true } : {}) },
    custom_strategies: custom });
  const startTyre = (out, id) => out.laps.find((r) => r.driver_id === id && r.lap === 1)?.tyre;
  const pits = (out, id) => Math.max(...out.laps.filter((r) => r.driver_id === id).map((r) => r.pits ?? 0));
  const cs = [{ driver_id: 1, start: 'S', stops: [] }, { driver_id: 2, start: 'H', stops: [{ pct: 0.5, tyre: 'S' }] }];
  const nw = replay(mk(true, cs), seeds[0], []), old = replay(mk(false, cs), seeds[0], []);
  if (startTyre(nw, 1) !== 'S' || pits(nw, 1) !== 0) fail(`sprint_strat_v1: el 1 tenía que largar con blandos sin parar (${startTyre(nw, 1)}, ${pits(nw, 1)} paradas)`);
  if (startTyre(nw, 2) !== 'H' || pits(nw, 2) !== 1) fail(`sprint_strat_v1: el 2 tenía que largar con duros y parar una vez (${startTyre(nw, 2)}, ${pits(nw, 2)})`);
  if (startTyre(nw, 3) !== 'M' || startTyre(old, 1) !== 'M') fail('sprint_strat_v1: sin estrategia (o sin la función) tiene que ir con medios');
  ok(`sprint_strat_v1: blando sin parar ✓ · duro con una parada ✓ · sin estrategia y motor viejo con medios ✓`);
}

// pit_start_v1: el que rompe el parc fermé larga último desde boxes y pasa la vuelta 1 lejos del resto; sin la función nada cambia
{
  const base = makeInput(10, 12);
  const mk = (on) => ({ ...base, grid: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], features: { react_v1: true, ...(on ? { pit_start_v1: true } : {}) }, pit_start: [{ driver_id: 1, reason: 'Cambio de setup en parc fermé' }] });
  for (const seed of seeds) {
    const on = replay(mk(true), seed, []), off = replay(mk(false), seed, []), none = replay({ ...mk(false), pit_start: undefined }, seed, []);
    if (JSON.stringify(off.laps) !== JSON.stringify(none.laps)) fail('pit_start_v1: sin la función cambió la carrera');
    if (on.results.find((r) => r.driver_id === 1).grid !== 10 || on.results.find((r) => r.driver_id === 2).grid !== 1) fail('pit_start_v1: grilla mal armada');
    if (!on.events.some((e) => /1 larga desde la calle de boxes/.test(e.text))) fail('pit_start_v1: no avisó');
    if (on.events.find((e) => e.kind === 'reaction')?.reactions?.[1] != null) fail('pit_start_v1: figura en la reacción de largada');
  }
  const l1 = replay(mk(true), seeds[0], []).laps.filter((r) => r.lap === 1).sort((a, b) => a.total_ms - b.total_ms);
  ok(`pit_start_v1: larga último y avisa ✓ · fin de la vuelta 1: P${l1.findIndex((r) => r.driver_id === 1) + 1} de ${l1.length}, a ${((l1.find((r) => r.driver_id === 1).total_ms - l1[0].total_ms) / 1000).toFixed(1)} s del primero`);
}

// Estrategia cambiada con la carrera ya armada: larga con lo que quedó sellado y el automático para donde dice la orden
{
  const base = makeInput(10, 40);
  const input = { ...base, features: { race_v2: true, orders_v2: true, tyre_wear: true, pit_defer_v1: true }, custom_strategies: [{ driver_id: 1, start: 'M', stops: [{ pct: 0.8, tyre: 'H' }] }],
    tyre_sets: Object.fromEntries(base.drivers.map((d) => [d.id, { S: 2, M: 2, H: 2, I: 2, W: 2 }])) };
  const dec = [{ id: 1, t: 0, driver_id: 1, kind: 'plan', value: { stints: [{ tyre: 'M', until: 15 }, { tyre: 'H', until: 40 }] } }];
  let good = 0;
  for (const seed of seeds) {
    const out = replay(input, seed, dec), mine = out.laps.filter((r) => r.driver_id === 1);
    if (mine[0].tyre !== 'M') { if (['I', 'W'].includes(mine[0].tyre)) continue; fail('plan sellado: cambió el neumático de largada'); }
    const first = out.events.find((e) => e.kind === 'pit' && e.drivers?.[0] === 1);
    if (first && first.lap <= 15 && first.lap >= 11 && /Duro/i.test(first.text)) good += 1;
    // de a pedazos da lo mismo que de corrido
    const st = initState(input, seed), laps = []; for (let h = 5000; !st.done && h < 3e7; h += 5000) laps.push(...advance(st, input, seed, dec, h).laps);
    if (JSON.stringify(laps.filter((r) => r.driver_id === 1)) !== JSON.stringify(mine)) fail('plan sellado: en vivo y recalculado no coinciden');
  }
  if (!good) fail('plan sellado: nunca paró donde dice la orden');
  ok(`plan cambiado con la carrera armada: larga con medio y para entre la 11 y la 15 en ${good} de ${seeds.length} carreras ✓`);
}

// Carrera reanudada: hasta el corte es idéntica a la original y después sigue con otra suerte; en vivo = recalculada
{
  const input = makeInput(10, 30); let distintas = 0;
  for (const [i, seed] of seeds.entries()) {
    const orig = replay(input, seed, []), at = orig.laps.find((r) => r.lap === 20 && r.pos === 1).total_ms, luck = seeds[(i + 1) % seeds.length];
    const ri = { ...input, resume: { at, seed, lap: 21 } }, res = replay(ri, luck, []);
    const pre = (o) => JSON.stringify(o.laps.filter((r) => r.total_ms <= at));
    if (pre(orig) !== pre(res)) fail('reanudada: cambió algo de antes del corte');
    if (!res.events.some((e) => /se reanuda desde la vuelta 21/.test(e.text))) fail('reanudada: no avisó');
    if (new Set(res.events.map((e) => e.seq)).size !== res.events.length) fail('reanudada: eventos con el mismo número');
    if (JSON.stringify(orig.results) !== JSON.stringify(res.results)) distintas += 1;
    const st0 = initState(ri, luck), laps = [...advance(st0, ri, luck, [], at).laps]; let st = JSON.parse(JSON.stringify(st0));
    for (let h = at + 200; !st.done && h < 3e7; h += 3000) { laps.push(...advance(st, ri, luck, [], h).laps); st = JSON.parse(JSON.stringify(st)); }
    if (JSON.stringify(st.results) !== JSON.stringify(res.results) || laps.length !== res.laps.length) fail('reanudada: en vivo y recalculada no coinciden');
  }
  if (!distintas) fail('reanudada: el final salió siempre igual');
  ok(`carrera reanudada: mismas vueltas hasta el corte, final distinto en ${distintas} de ${seeds.length}, en vivo = recalculada ✓`);
}

// box_v2: cancelar en el último sector anda, y volver a pedir la parada no la duplica (caso Nachoklz en Indianápolis)
{
  const mk = (on) => { const b = makeInput(10, 24); return { ...b, features: { race_v2: true, sc_v2: true, orders_v2: true, tyre_wear: true, pits_v2: true, pit_defer_v1: true, cancel_v2: true, ...(on ? { box_v2: true } : {}) } }; };
  const man = { id: 1, t: 0, driver_id: 1, kind: 'manual', value: null }, box = (id, t, tyre = 'S', x = {}) => ({ id, t, driver_id: 1, kind: 'box', value: { tyre, ...x } });
  const cx = (id, t) => ({ id, t, driver_id: 1, kind: 'cancel_box', value: null });
  const pits = (o) => o.events.filter((e) => e.kind === 'pit' && e.drivers?.[0] === 1);
  const vivo = (input, seed, dec, o) => {
    let st = initState(input, seed), n = 0; for (let h = 3000; !st.done && h < 3e7; h += 3000) { n += advance(st, input, seed, dec.filter((d) => d.t <= h), h).laps.length; st = JSON.parse(JSON.stringify(st)); }
    if (JSON.stringify(st.results) !== JSON.stringify(o.results) || n !== o.laps.length) fail('box_v2: en vivo y recalculada no coinciden');
  };
  let doble = 0, casos = 0;
  for (const seed of seeds) {
    const free = replay(mk(true), seed, [man]), row = (l) => free.laps.find((r) => r.driver_id === 1 && r.lap === l && r.status !== 'dnf');
    if (!row(10) || pits(free).length) continue;
    const a = row(8).total_ms, b = row(9).total_ms, at = (f) => Math.round(a + (b - a) * f); casos += 1;
    const run = (on, dec) => { const i = mk(on), o = replay(i, seed, dec); vivo(i, seed, dec, o); return pits(o).filter((e) => e.lap <= 13); };
    const nacho = [man, box(2, at(0.05)), cx(3, at(0.85)), box(4, at(0.95))];
    if (run(false, nacho).length === 2) doble += 1;
    const r = run(true, nacho); if (r.length !== 1 || r[0].lap !== 9) fail('box_v2: cancelar y volver a pedir tiene que dar una sola parada: ' + r.map((e) => e.lap));
    if (run(true, [man, box(2, at(0.05)), cx(3, at(0.85))]).length) fail('box_v2: cancelada en el último sector y paró igual');
    const p0 = replay(mk(true), seed, [man, box(2, at(0.05))]), tp = pits(p0)[0].t;
    if (run(true, [man, box(2, at(0.05)), box(3, tp + 9000)]).length !== 1) fail('box_v2: repetir la orden recién parado no puede dar otra parada');
    if (run(true, [man, box(2, at(0.05)), box(3, tp + 9000, 'M', { again: true })]).length !== 2) fail('box_v2: la segunda parada confirmada tiene que valer');
    const ch = run(true, [man, box(2, at(0.05)), box(3, tp - 500, 'H')]); if (ch.length !== 1 || !/→ duro/i.test(ch[0].text)) fail('box_v2: la orden mientras para cambia el neumático');
    if (run(true, [man, box(2, at(0.05)), cx(3, tp - 500)]).length !== 1) fail('box_v2: ya adentro no se cancela');
  }
  if (!casos || !doble) fail('box_v2: no se pudo reproducir el caso');
  ok(`box_v2: cancelar en el último sector vale y no hay paradas repetidas (${casos} carreras; con el motor viejo paraba dos veces en ${doble}) ✓`);
}

// Atraso de la transmisión: 7 s con la base sana, se estira si los datos llegan tarde, el reloj nunca retrocede y vuelve solo
{
  const { createBroadcast, DELAY_BASE } = await import('../lib/broadcast.js');
  const b = createBroadcast(); let prev = -1e9, peak = 0, h = null, dry = 0;
  for (let t = 0; t < 400000; t += 40) {
    const slow = t > 100000 && t < 140000, every = slow ? 7000 : 3000;
    if (t % every === 0) { h = t - 1200; b.data(h, t); }
    b.step(t); const show = t - b.delay;
    if (show < prev) fail('transmisión: el reloj fue para atrás'); prev = show;
    if (!slow && t > 20000 && t < 100000 && show > h) dry += 1;
    peak = Math.max(peak, b.delay);
  }
  if (dry || peak < 8000 || b.delay !== DELAY_BASE) fail(`transmisión: sin datos ${dry}, pico ${peak}, final ${b.delay}`);
  ok(`transmisión a ${DELAY_BASE / 1000} s: sin huecos, se estira a ${(peak / 1000).toFixed(1)} s con la base lenta y vuelve ✓`);
}

// auto_brain_v1: el automático que piensa
{
  const feats = { manual_hold: true, punctures: true, red_flags: true, run_laps: true, tyre_wear: true, box_once: true, team_orders: true, wear_v2: true, race_v2: true, sc_v2: true, orders_v2: true, luck_v2: true, realism_v1: true, cancel_v2: true, life_v2: true, pit_defer_v1: true, box_v2: true, sprint_strat_v1: true, auto_brain_v1: true };
  const mk = (session, extra = {}) => { const i = makeInput(16, 40, { rain: 0, rel: 60 }); i.race.session = session; i.features = feats; i.physics = { drs: true, ers: true, evo: true, tyre: true, dirty: true, brakes: true };
    i.circuit.tyre_life = { S: 0.2, M: 0.33, H: 0.45, I: 0.7, W: 0.85 }; i.tyre_sets = { default: { S: 8, M: 3, H: 2, I: 4, W: 3 } };
    if (session.startsWith('practica')) i.format = { duration_ms: 1200000 }; if (session === 'clasificacion') i.format = { q1_ms: 480000, q2_ms: 420000, q3_ms: 360000, break_ms: 60000 };
    return { ...i, ...extra }; };
  const live = async (input, sd, dec) => { // de a pedacitos = de una
    let st = JSON.parse(JSON.stringify(initState(input, sd))), h = -1, k = 0; const acc = { laps: [], events: [], weather: [] };
    while (!st.done && k < 100000) { h += 3000 + ((k++ * 7919) % 6000); const g = advance(st, input, sd, dec, h); acc.laps.push(...g.laps); acc.events.push(...g.events); acc.weather.push(...g.weather); st = JSON.parse(JSON.stringify(st)); }
    const full = replay(input, sd, dec);
    if ((await outputHash(full)) !== (await outputHash(toOutput(st, acc))) || JSON.stringify(full.events) !== JSON.stringify(acc.events)) fail(`auto_brain_v1 ${input.race.session}: en vivo ≠ recalculada`);
    return full; };
  let oldD = 0, newD = 0, scStops = 0, newSc = 0;
  for (let i = 0; i < 12; i++) {
    const sd = (i * 2654435761 >>> 0).toString(16).padStart(8, '0').repeat(4), input = mk('carrera');
    const r = await live(input, sd, []); newD += r.results.filter((x) => x.status === 'dnf').length;
    scStops += r.events.filter((e) => /Aprovecha/.test(e.text)).length; if (r.events.some((e) => e.kind === 'sc')) newSc++;
    oldD += replay({ ...input, features: { ...feats, auto_brain_v1: false } }, sd, []).results.filter((x) => x.status === 'dnf').length;
    if (r.results.some((x) => x.status === 'fin' && new Set(r.laps.filter((l) => l.driver_id === x.driver_id).map((l) => l.tyre)).size < 2)) fail('auto_brain_v1: terminó con un solo compuesto');
  }
  if (newD >= oldD || !scStops) fail(`auto_brain_v1: abandonos ${newD} contra ${oldD}, paradas con SC ${scStops}`);
  ok(`auto_brain_v1 carrera: abandonos ${oldD} → ${newD} en 12 carreras, ${scStops} paradas aprovechando el Safety Car (${newSc} carreras con SC), en vivo = recalculada`);
  // Con un blando de una vuelta y un medio usado, en la práctica usa ésos y no estrena
  const used = Object.fromEntries(makeInput().drivers.map((d) => [d.id, { S: [1], M: [2], H: [] }]));
  const sets = { default: { S: 6, M: 2, H: 1, I: 4, W: 3 } };
  const p = await live(mk('practica2', { tyre_sets: sets, tyre_used: used }), seeds[0], []);
  if (p.tyres.some((t) => t.new_left.S < 6 || t.new_left.M < 2)) fail('auto_brain_v1: estrenó un juego guardado teniendo usados');
  // Clasificación: con seis blandos nuevos llega a la Q3 con blandos nuevos
  const q = await live(mk('clasificacion', { tyre_sets: sets, tyre_used: used }), seeds[1], []);
  const top = q.quali.slice(0, 10), fresh = top.filter((x) => q.laps.some((l) => l.driver_id === x.driver_id && l.segment === 'Q3' && l.tyre === 'S' && l.tyre_age <= 2));
  if (fresh.length < 9) fail(`auto_brain_v1: sólo ${fresh.length} de 10 con blando nuevo en la Q3`);
  // «Lo decido yo» sin nadie en el muro: igual marca un tiempo; si el jefe lo saca, no se mete
  const man = [{ id: 1, t: 0, driver_id: 14, kind: 'manual' }, { id: 2, t: 0, driver_id: 7, kind: 'manual' }, { id: 3, t: 60000, driver_id: 7, kind: 'go', value: { tyre: 'S', laps: 1 } }];
  const m = await live(mk('clasificacion', { tyre_sets: sets, tyre_used: used }), seeds[1], man);
  if (!m.laps.some((l) => l.driver_id === 14 && l.segment === 'Q1' && l.lap_ms)) fail('auto_brain_v1: el auto sin jefe se quedó en boxes');
  if (m.events.some((e) => /Nadie mandó a pista a Piloto 7 y se termina la Q1/.test(e.text))) fail('auto_brain_v1: se metió con un auto que ya tenía tiempo');
  ok(`auto_brain_v1 gomas: en práctica usa los usados, ${fresh.length}/10 con blando nuevo en la Q3, y saca al auto olvidado en «Lo decido yo»`);
}
