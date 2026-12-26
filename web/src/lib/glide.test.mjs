import assert from 'node:assert';
import { smoothTrail, makeClock, tick, makeGlide, glide } from './glide.js';
import { makeFollower, follow } from './carMotion.js';
// Camino con ritmo distinto en cada tramo (±5 %) y datos que llegan cada 3 s con el final del tramo en curso
const LAP = 84000, pts = []; let T = 0, P = 0, sd = 7; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
for (let i = 0; i < 200; i++) { pts.push([Math.round(P * 1e4) / 1e4, Math.round(T), 0]); P += 1 / 20; T += (LAP / 20) * (0.95 + rnd() * 0.1); }
for (const [p, t] of pts.slice(0, -1)) assert(Math.abs(smoothTrail(pts, t) - p) < 1e-9);
let prev = -1; for (let t = 0; t < 6e5; t += 7) { const p = smoothTrail(pts, t); assert(p >= prev - 1e-12); prev = p; }
// Cuadros de 60 Hz con tirones; el camino conocido llega 7 s adelantado
const run = (exact) => {
  const f = makeFollower(), g = makeGlide(), ck = makeClock(); let now = 0, last = null, vPrev = null, sample = 0, sampleAt = -1e9; const acc = [], err = [];
  while (now < 300000) {
    const dtm = rnd() < 0.05 ? 50 : 16.7; now += dtm; const dt = dtm / 1000, sess = now + (rnd() - 0.5) * 8;
    const known = Math.floor((now + 7000) / 3000) * 3000, tr = pts.filter((x, i) => x[1] <= known || (pts[i - 1] && pts[i - 1][1] <= known)).slice(-8);
    let s;
    if (exact) { const t = tick(ck, sess, 1, dt); s = glide(g, (x) => smoothTrail(tr, x), t, dt, LAP, ck.jump); } else { if (now - sampleAt > 100 + rnd() * 80) { sample = smoothTrail(tr, now); sampleAt = now; } s = follow(f, sample, now, dt, LAP); }
    if (last != null) { const v = ((s - last) / dt) * 4650; if (vPrev != null && now > 15000) { acc.push(Math.abs(v - vPrev) / dt); err.push(Math.abs(s - smoothTrail(pts, now)) * 4650); } vPrev = v; }
    last = s;
  }
  const q = (a, x) => a.sort((m, n) => m - n)[Math.floor(a.length * x)];
  return { tiron95: q(acc, 0.95).toFixed(2), tironMax: q(acc, 0.9999).toFixed(1), errorM95: q(err, 0.95).toFixed(2) };
};
const antes = run(false), ahora = run(true);
console.log({ antes, ahora });
assert(Number(ahora.errorM95) < 1.5);
console.log('ok');
