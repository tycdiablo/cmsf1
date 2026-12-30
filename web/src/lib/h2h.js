// Cuentas del «Cara a cara» entre dos pilotos (sin dependencias; prueba: h2h.test.mjs).
//  results: race_results de carrera y sprint con { race_id, season_id, round, name, driver_id, team_id, session, position, grid, status, points, fastest_lap }
//  quali:   [{ race_id, driver_id, session: 'clasificacion' | 'clasificacion_sprint', pos }]

const avg = (l) => (l.length ? l.reduce((a, x) => a + x, 0) / l.length : null);
const fin = (r) => r?.status === 'fin' && r.position != null;

/** Quién terminó adelante: 0, 1 o null. Si uno abandonó gana el que llegó; si abandonaron los dos, no cuenta. */
export function ahead(a, b) {
  if (!a || !b) return null;
  if (fin(a) && fin(b)) return a.position < b.position ? 0 : 1;
  return fin(a) ? 0 : fin(b) ? 1 : null;
}
const less = (x, y) => (x == null || y == null || x === y ? null : x < y ? 0 : 1);

/** Una fila por fin de semana, en orden, con lo que hizo cada uno. `order`: id de temporada → número de temporada. */
export function weekends(results, quali, ids, order) {
  const m = new Map();
  for (const r of results) {
    const i = ids.indexOf(r.driver_id);
    if (i < 0) continue;
    if (!m.has(r.race_id)) m.set(r.race_id, { id: r.race_id, season: r.season_id, round: r.round, name: r.name, carrera: [null, null], sprint: [null, null], q: [null, null], sq: [null, null], grilla: false });
    m.get(r.race_id)[r.session === 'sprint' ? 'sprint' : 'carrera'][i] = r;
  }
  for (const x of quali) {
    const w = m.get(x.race_id), i = ids.indexOf(x.driver_id);
    if (w && i >= 0) w[x.session === 'clasificacion' ? 'q' : 'sq'][i] = x.pos;
  }
  // Sin clasificación cargada (temporada 2): vale el lugar de largada
  for (const w of m.values()) {
    if (w.q[0] == null && w.q[1] == null && (w.carrera[0]?.grid || w.carrera[1]?.grid)) { w.q = w.carrera.map((r) => r?.grid ?? null); w.grilla = true; }
  }
  return [...m.values()].sort((a, b) => order[a.season] - order[b.season] || a.round - b.round);
}

/** Los duelos: cuántas veces ganó cada uno cuando estuvieron los dos. */
export function duels(ws) {
  const d = { carrera: [0, 0], ambos: [0, 0], clasificacion: [0, 0], sprint: [0, 0], puntos: [0, 0], juntos: 0 };
  const add = (k, w) => { if (w != null) d[k][w]++; };
  for (const w of ws) {
    const [a, b] = w.carrera;
    if (a && b) {
      d.juntos++;
      add('carrera', ahead(a, b));
      if (fin(a) && fin(b)) add('ambos', ahead(a, b));
      d.puntos[0] += Number(a.points); d.puntos[1] += Number(b.points);
    }
    if (w.sprint[0] && w.sprint[1]) { add('sprint', ahead(...w.sprint)); d.puntos[0] += Number(w.sprint[0].points); d.puntos[1] += Number(w.sprint[1].points); }
    add('clasificacion', less(...w.q));
  }
  return d;
}

/** Los números de un piloto (i = 0 o 1) en esos fines de semana. */
export function statsOf(ws, i) {
  const rs = ws.map((w) => w.carrera[i]).filter(Boolean), done = rs.filter(fin), sp = ws.map((w) => w.sprint[i]).filter(Boolean);
  const pts = [...rs, ...sp].reduce((a, r) => a + Number(r.points), 0);
  const count = (f) => done.filter((r) => f(r.position)).length;
  let run = 0, streak = 0;
  for (const r of rs) { run = Number(r.points) > 0 ? run + 1 : 0; streak = Math.max(streak, run); }
  const gridded = done.filter((r) => r.grid);
  return {
    starts: rs.length, points: pts, perRace: rs.length ? pts / rs.length : null, wins: count((p) => p === 1), podiums: count((p) => p <= 3), top10: count((p) => p <= 10),
    fast: rs.filter((r) => r.fastest_lap).length, best: done.length ? Math.min(...done.map((r) => r.position)) : null, avgFinish: avg(done.map((r) => r.position)),
    avgQuali: avg(ws.map((w) => w.q[i]).filter((x) => x != null)), gained: avg(gridded.map((r) => r.grid - r.position)),
    dnf: rs.filter((r) => r.status === 'dnf').length, streak, sprints: sp.length, sprintWins: sp.filter((r) => r.position === 1).length,
    spread: [count((p) => p === 1), count((p) => p === 2 || p === 3), count((p) => p >= 4 && p <= 10), count((p) => p > 10), rs.length - done.length],
  };
}

/** Puntos acumulados después de cada fecha: [[a, b], …] */
export function cumulative(ws) {
  const acc = [0, 0];
  return ws.map((w) => { for (const i of [0, 1]) acc[i] += Number(w.carrera[i]?.points ?? 0) + Number(w.sprint[i]?.points ?? 0); return [...acc]; });
}

/** Duelos entre compañeros de una temporada: sólo las carreras en que los dos corrieron para el mismo equipo. */
export function teammates(results, quali, order) {
  const pairs = new Map(), cars = new Map();
  for (const r of results) {
    if (r.session !== 'carrera' || !r.team_id) continue;
    const k = `${r.race_id}:${r.team_id}`;
    if (!cars.has(k)) cars.set(k, []);
    cars.get(k).push(r);
  }
  for (const l of cars.values()) {
    if (l.length !== 2) continue;
    const ids = l.map((r) => r.driver_id).sort((a, b) => a - b), k = `${l[0].team_id}:${ids.join('-')}`;
    if (!pairs.has(k)) pairs.set(k, { key: k, team: l[0].team_id, ids, races: new Set() });
    pairs.get(k).races.add(l[0].race_id);
  }
  return [...pairs.values()].map((p) => {
    const mine = results.filter((r) => p.races.has(r.race_id));
    const d = duels(weekends(mine, quali.filter((x) => p.races.has(x.race_id)), p.ids, order));
    // Primero el que va ganando el duelo de carrera (y si no, el que sumó más)
    const flip = d.carrera[1] - d.carrera[0] || d.puntos[1] - d.puntos[0];
    if (flip > 0) for (const x of [p.ids, d.carrera, d.ambos, d.clasificacion, d.sprint, d.puntos]) x.reverse();
    return { key: p.key, team: p.team, ids: p.ids, d };
  });
}
