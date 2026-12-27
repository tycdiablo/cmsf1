// Pruebas de la transmisión por WebSocket.  Uso: node src/lib/feedMerge.test.mjs
import { mergeFeed, takePush } from './feedMerge.js';
const eq = (a, b, m) => { if (a !== b) { console.error('✗', m, a, b); process.exit(1); } console.log('✓', m); };
const st = () => ({ maxLap: 0, seq: -1, laps: new Map(), events: [], weather: new Map(), lastLap: new Map(), out: new Set(), loaded: true, h: null });
const ev = (seq) => ({ seq, t: seq * 1000, kind: 'x' });
const s = st(); s.h = 30000; mergeFeed(s, { events: [ev(0), ev(1)] });
eq(takePush(s, { prev: 30000, h: 33000, from: 3000, laps: [], events: [ev(1), ev(2)] }), 'ok', 'sigue al anterior');
eq(s.events.length, 3, 'lo repetido no se duplica');
eq(takePush(s, { prev: 42000, h: 45000, from: 30000, laps: [{ lap: 1, driver_id: 5 }], events: [ev(2), ev(3)] }), 'ok', 'un corte corto se pone al día solo');
eq(s.events.length, 4, 'no pierde ni repite eventos');
eq(takePush(s, { prev: 87000, h: 90000, from: 60000, laps: [], events: [] }), 'gap', 'un corte largo sí pregunta');
eq(takePush(s, { prev: 60000, h: 63000, from: 30000 }), 'skip', 'un mensaje viejo no cuenta');
