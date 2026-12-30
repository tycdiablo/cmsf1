// node src/lib/h2h.test.mjs
import assert from 'assert';
import { ahead, cumulative, duels, statsOf, teammates, weekends } from './h2h.js';
const r = (race_id, season_id, driver_id, team_id, position, points, o = {}) => ({ race_id, season_id, round: race_id, name: `GP ${race_id}`, driver_id, team_id, session: 'carrera', position, grid: 5, status: position ? 'fin' : 'dnf', points, fastest_lap: false, ...o });
const res = [r(1, 9, 1, 7, 1, 25), r(1, 9, 2, 7, 3, 15), r(2, 9, 1, 7, null, 0), r(2, 9, 2, 7, 12, 0), r(2, 9, 1, 7, 8, 1, { session: 'sprint' }), r(2, 9, 2, 7, 1, 8, { session: 'sprint' }),
  r(3, 9, 1, 7, null, 0), r(3, 9, 2, 7, null, 0), r(4, 9, 1, 8, 2, 18, { grid: 2 }), r(4, 9, 2, 7, 4, 12, { grid: 1 }), r(5, 8, 2, 7, 1, 25)];
const q = [[1, 1, 2], [1, 2, 1], [2, 1, 3], [2, 2, 4], [3, 1, 9]].map(([race_id, driver_id, pos]) => ({ race_id, driver_id, pos, session: 'clasificacion' }));
const ws = weekends(res, q, [1, 2], { 8: 1, 9: 2 });
assert.deepEqual(ws.map((w) => w.id), [5, 1, 2, 3, 4]); // la temporada más vieja primero
const d = duels(ws);
assert.deepEqual([d.juntos, d.carrera, d.ambos, d.sprint, d.puntos], [4, [2, 1], [2, 0], [0, 1], [44, 35]]);
assert.deepEqual(d.clasificacion, [1, 2]); // la fecha 3 tiene a uno solo; la 4 no tiene clasificación y usa la grilla
const s = statsOf(ws, 0);
assert.deepEqual([s.starts, s.points, s.wins, s.podiums, s.dnf, s.streak, s.avgFinish, s.gained], [4, 44, 1, 2, 2, 1, 1.5, 2]);
assert.deepEqual(statsOf(ws, 1).spread, [1, 1, 1, 1, 1]);
assert.deepEqual(cumulative(ws).at(-1), [44, 60]);
assert.equal(ahead(res[6], res[7]), null);
const [t] = teammates(res, q, { 8: 1, 9: 2 }); // la fecha 4 no cuenta: corrieron para equipos distintos
assert.deepEqual([t.team, t.ids, t.d.juntos, t.d.carrera, t.d.puntos], [7, [1, 2], 3, [1, 1], [26, 23]]);
console.log('✓ cara a cara');
