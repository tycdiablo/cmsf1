// node src/lib/incidents.test.mjs
import assert from 'assert';
import { countIncidents, typeOf } from './incidents.js';
const d = { sessions: [{ id: 1, ses: 'practica1' }, { id: 2, ses: 'carrera' }, { id: 3, ses: 'sprint' }, { id: 4, ses: 'clasificacion_sprint' }], events: [
  { s: 1, k: 'crash', x: 'x', w: [[10, 1]] }, { s: 2, k: 'collision', x: 'x', w: [[10, 1], [20, 2]] }, { s: 2, k: 'collision', x: 'x', w: [[10, 1], [11, 1]] },
  { s: 2, k: 'dnf', x: '🔧 abandona por falla de turbo.', w: [[20, 2]] }, { s: 3, k: 'dnf', x: '💥 pincha y no llega a boxes', w: [[20, 2]] }, { s: 3, k: 'incident', x: '¡Pinchazo de X!', w: [[20, 2]] },
  { s: 2, k: 'dnf', x: 'retira el auto por decisión del equipo.', w: [[11, 1]] }, { s: 4, k: 'spin', x: 'x', w: [[11, 1]] }] };
const t = countIncidents(d, 'todo', 'equipos'), a = t.rows.get(1), b = t.rows.get(2);
assert.deepEqual([a.choque, a.toque, a.trompo, a.fuera, a.rotura], [1, 2, 1, 1, undefined]);
assert.deepEqual([b.toque, b.rotura, b.pinchazo, b.fuera], [1, 1, 2, 2]);
assert.equal(countIncidents(d, 'carreras', 'equipos').sessions, 2); assert.equal(countIncidents(d, 'practicas', 'equipos').rows.size, 1);
assert.equal(countIncidents(d, 'todo', 'pilotos').rows.get(11).toque, 1); assert.equal(typeOf(d.events[6]), null);
console.log('✓ incidentes');
