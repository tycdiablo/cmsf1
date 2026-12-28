// Escucha la transmisión de una sesión y mide cortes.  Uso: node scripts/escuchar-transmision.mjs <sim> <segundos> [inicio ISO]
// (clave pública, sólo lectura; no consulta la base). Imprime sólo lo raro y un resumen al final.
import fs from 'fs';
import tls from 'tls';
import http from 'http';
import { randomBytes } from 'crypto';
const env = Object.fromEntries(fs.readFileSync(new URL('../.env', import.meta.url), 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim().replace(/^"|"$/g, '')]));
const [sim, secs, start] = process.argv.slice(2), host = new URL(env.VITE_SUPABASE_URL).host, key = env.VITE_SUPABASE_KEY;
const t0 = start ? Date.parse(start) : null;
let last = null, n = 0, gaps = 0, back = 0, maxGap = 0, bytes = 0, done = false, evs = new Set(), laps = new Map(), changed = 0; const lags = [], between = [];
const tick = (m, size) => {
  const now = Date.now(); n++; bytes += size;
  if (last) {
    const d = (now - last.at) / 1000; between.push(d); if (d > maxGap) maxGap = d; if (d > 5) console.log(new Date().toISOString(), `silencio de ${d.toFixed(1)} s`);
    if (m.h <= last.h) { back++; console.log('retrocede', last.h, m.h); }
    else if (m.prev !== last.h) { const covered = m.from != null && m.from <= last.h; if (!covered) gaps++; console.log(new Date().toISOString(), `salto ${last.h}→prev ${m.prev}`, covered ? '(cubierto)' : '(FALTAN DATOS)'); }
  }
  if (t0) lags.push((now - t0 - m.h) / 1000);
  for (const e of m.events) evs.add(e.seq);
  for (const l of m.laps) { const k = l.lap + ':' + l.driver_id, v = l.total_ms + ':' + l.pos; if (laps.has(k) && laps.get(k) !== v) { changed++; console.log('cambió una vuelta ya transmitida', k, laps.get(k), v); } laps.set(k, v); }
  last = { h: m.h, at: now }; if (m.done) { done = true; console.log('terminó'); setTimeout(end, 1500); }
};
const q = (a, p) => [...a].sort((x, y) => x - y)[Math.floor(a.length * p)]?.toFixed(2);
const end = () => { const s = [...evs].sort((a, b) => a - b); console.log(JSON.stringify({ sim, mensajes: n, terminó: done, huecosSinCubrir: gaps, retrocesos: back, vueltasCambiadas: changed, silencioMax: maxGap.toFixed(1), entre: [q(between, 0.5), q(between, 0.95)], atraso: [q(lags, 0.5), q(lags, 0.95), q(lags, 0.999)], eventos: s.length, eventosFaltantes: s.length ? s.at(-1) - s[0] + 1 - s.length : 0, vueltas: laps.size, kB: Math.round(bytes / 1024) })); process.exit(0); };
const run = (sock) => {
  sock.write(`GET /realtime/v1/websocket?apikey=${key}&vsn=1.0.0 HTTP/1.1\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\n\r\n`);
  let buf = Buffer.alloc(0), up = false, part = []; let ref = 0;
  const frame = (op, s) => { const p = Buffer.from(s), k = randomBytes(4), h = p.length < 126 ? Buffer.from([0x80 | op, 0x80 | p.length]) : Buffer.from([0x80 | op, 0xfe, p.length >> 8, p.length & 255]); for (let i = 0; i < p.length; i++) p[i] ^= k[i & 3]; sock.write(Buffer.concat([h, k, p])); };
  const say = (topic, event, payload) => frame(1, JSON.stringify({ topic, event, payload, ref: String(++ref) }));
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    if (!up) { const i = buf.indexOf('\r\n\r\n'); if (i < 0) return; if (!/ 101 /.test(buf.subarray(0, 40))) { console.log(String(buf.subarray(0, 200))); process.exit(1); } buf = buf.subarray(i + 4); up = true; say(`realtime:live:${sim}`, 'phx_join', { config: { broadcast: { self: false }, private: true, postgres_changes: [], presence: { key: '' } } }); setInterval(() => say('phoenix', 'heartbeat', {}), 20000); }
    for (;;) {
      if (buf.length < 2) return; let l = buf[1] & 127, o = 2; if (l === 126) { if (buf.length < 4) return; l = buf.readUInt16BE(2); o = 4; } else if (l === 127) { if (buf.length < 10) return; l = Number(buf.readBigUInt64BE(2)); o = 10; }
      if (buf.length < o + l) return; const fin = buf[0] & 128, op = buf[0] & 15, p = Buffer.from(buf.subarray(o, o + l)); buf = buf.subarray(o + l);
      if (op === 9) { frame(10, p); continue; } if (op === 8) { console.log('cerrado por el servidor'); return end(); } if (op > 2) continue;
      part.push(p); if (!fin) continue; const s = Buffer.concat(part); part = []; const m = JSON.parse(s);
      if (m.event === 'broadcast' && m.payload.event === 'tick') tick(m.payload.payload, s.length); else if (m.event === 'phx_reply' && m.payload.status !== 'ok') console.log('respuesta', JSON.stringify(m.payload));
    }
  });
  sock.on('close', () => { console.log('se cortó'); end(); });
};
const px = process.env.HTTPS_PROXY && new URL(process.env.HTTPS_PROXY), opt = { servername: host, ca: process.env.NODE_EXTRA_CA_CERTS ? [...tls.rootCertificates, fs.readFileSync(process.env.NODE_EXTRA_CA_CERTS)] : undefined };
if (px) http.request({ host: px.hostname, port: px.port, method: 'CONNECT', path: `${host}:443`, headers: px.username ? { 'Proxy-Authorization': 'Basic ' + Buffer.from(`${decodeURIComponent(px.username)}:${decodeURIComponent(px.password)}`).toString('base64') } : {} }).on('connect', (r, s) => { if (r.statusCode !== 200) { console.log('proxy', r.statusCode); process.exit(1); } const c = tls.connect({ ...opt, socket: s }, () => run(c)); }).end();
else { const c = tls.connect({ ...opt, host, port: 443 }, () => run(c)); }
setTimeout(end, Number(secs) * 1000);
