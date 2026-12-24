import { useEffect, useMemo, useRef, useState } from 'react';
import { trackFor } from '../lib/track';
import { trackProfile } from '../lib/telemetry';
import { fmtMs } from '../lib/sim';

/**
 * CMS F1 Simulador: carrera vista desde arriba sobre el trazado real del circuito, contra los pilotos de la liga.
 * Física del auto (unidades reales): aceleración por potencia y arrastre de un F1, frenada de ~5 g, agarre lateral
 * que crece con la velocidad (carga aerodinámica) y pasto que frena. La IA va a la velocidad que da el perfil
 * físico del trazado (el mismo de la telemetría), un poco más rápida o más lenta según la valoración de cada piloto.
 */
const G = 9.81, VMAX = 94.5, WIDTH_M = 15, CAR_L = 5.6, CAR_W = 2;
const accOf = (v) => Math.min(11, 937 / Math.max(v, 5)) - 0.00111 * v * v;
const brakeOf = (v) => G * (1.3 + 0.00053 * v * v) + 0.00111 * v * v;
const gripOf = (v) => G * (1.8 + 0.00067 * v * v);
const KEYS = { ArrowUp: 'thr', KeyW: 'thr', ArrowDown: 'brk', KeyS: 'brk', ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };

export default function SimGame({ circuit, me, rivals, laps, onFinish }) {
  const canvasRef = useRef(null);
  const input = useRef({ thr: 0, brk: 0, left: 0, right: 0 });
  const [hud, setHud] = useState(null);
  const track = useMemo(() => trackFor(circuit), [circuit]);

  useEffect(() => {
    const down = (e) => { const k = KEYS[e.code]; if (k) { input.current[k] = 1; e.preventDefault(); } };
    const up = (e) => { const k = KEYS[e.code]; if (k) { input.current[k] = 0; e.preventDefault(); } };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); };
  }, []);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return undefined;
    const ctx = cv.getContext('2d');
    const prof = trackProfile(track, { lengthKm: circuit?.length_km, baseLapMs: (circuit?.base_lap_s ?? 90) * 1000 });
    const pts = prof.pts, N = pts.length, L = prof.lengthM, mpu = L / prof.len; // metros por unidad del SVG
    const path = new Path2D(track.d);
    const at = (s) => { // punto y rumbo a s metros de la largada
      const u = ((((s / L) % 1) + 1) % 1) * N, i = Math.floor(u) % N, f = u - Math.floor(u), j = (i + 1) % N;
      const x = pts[i].x + (pts[j].x - pts[i].x) * f, y = pts[i].y + (pts[j].y - pts[i].y) * f;
      return { x, y, h: Math.atan2(pts[j].y - pts[i].y, pts[j].x - pts[i].x), v: prof.v[i] };
    };
    // Grilla: el jugador larga último; la IA, por valoración
    const grid = [...rivals].sort((a, b) => b.rating - a.rating);
    const gap = 9; // metros entre autos en la grilla
    const ai = grid.map((d, k) => ({ ...d, s: -gap * (k + 1), k: 0.955 + (Math.min(100, d.rating ?? 70) - 60) * 0.0012, laps: 0, best: null, lapT0: 0, done: false }));
    const p0 = at(-gap * (grid.length + 1));
    const car = { x: p0.x, y: p0.y, h: p0.h, v: 0, steer: 0, idx: Math.floor(((((-gap * (grid.length + 1)) / L) % 1 + 1) % 1) * N), lap: 0, lapT0: 0, best: null, last: null, half: true, done: false, off: false };
    let t = -3000, last = performance.now(), raf, finishedAt = null, reported = false;

    function nearest(x, y, from) {
      let bi = from, bd = Infinity;
      for (let k = -40; k <= 40; k++) { const i = (from + k + N) % N, dx = pts[i].x - x, dy = pts[i].y - y, d = dx * dx + dy * dy; if (d < bd) { bd = d; bi = i; } }
      return { i: bi, dist: Math.sqrt(bd) * mpu };
    }

    function step(dt) {
      t += dt * 1000;
      if (t < 0) return; // semáforo
      // ── Jugador
      if (!car.done) {
        const inp = input.current;
        const target = (inp.right - inp.left);
        car.steer += (target - car.steer) * Math.min(1, dt * 8);
        const surf = car.off ? 0.55 : 1;
        let a = inp.thr ? accOf(car.v) * surf : -0.00111 * car.v * car.v - 0.6;
        if (inp.brk) a = -brakeOf(car.v) * surf;
        if (car.off) a -= car.v * 0.6;
        car.v = Math.max(0, Math.min(VMAX, car.v + a * dt));
        // Giro limitado por el agarre: a más velocidad, menos ángulo
        const maxYaw = Math.min(2.2, (gripOf(car.v) * surf) / Math.max(car.v, 1));
        car.h += car.steer * maxYaw * dt * (car.v > 0.5 ? 1 : 0);
        car.x += (Math.cos(car.h) * car.v * dt) / mpu; car.y += (Math.sin(car.h) * car.v * dt) / mpu;
        const n = nearest(car.x, car.y, car.idx);
        // Vuelta: cruzar la meta después de haber pasado la mitad
        if (n.i > N * 0.45 && n.i < N * 0.55) car.half = true;
        if (car.half && car.idx > N * 0.9 && n.i < N * 0.1) {
          car.half = false;
          const lt = t - car.lapT0;
          if (car.lap > 0) { car.last = lt; car.best = car.best == null ? lt : Math.min(car.best, lt); }
          car.lap += 1; car.lapT0 = t;
          if (car.lap > laps) { car.done = true; finishedAt = finishedAt ?? t; }
        }
        car.idx = n.i; car.off = n.dist > WIDTH_M / 2;
      }
      // ── IA
      for (const c of ai) {
        if (c.done) continue;
        const p = at(c.s);
        c.s += p.v * c.k * dt;
        const lapsNow = Math.floor(c.s / L);
        if (lapsNow > c.laps) {
          if (c.laps >= 1) { const lt = t - c.lapT0; c.best = c.best == null ? lt : Math.min(c.best, lt); }
          c.laps = lapsNow; c.lapT0 = t;
          if (c.laps >= laps) c.done = true;
        }
      }
    }

    function order() {
      const me2 = { id: 'me', name: me.name, num: me.number, color: me.color, dist: (car.lap - 1) * L + (car.idx / N) * L + (car.lap === 0 && car.idx < N / 2 ? L : 0), best: car.best, you: true };
      const list = [me2, ...ai.map((c) => ({ id: c.id, name: c.name, num: c.number, color: c.color, dist: c.s, best: c.best }))];
      return list.sort((a, b) => b.dist - a.dist);
    }

    function draw() {
      const W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1;
      if (cv.width !== W * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#2f6b2f'; ctx.fillRect(0, 0, W, H);
      const zoom = Math.min(W, H) / (190 / mpu); // ~190 m a la vista
      ctx.save();
      ctx.translate(W / 2, H / 2); ctx.rotate(-car.h - Math.PI / 2); ctx.scale(zoom, zoom); ctx.translate(-car.x, -car.y);
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = '#d9d9d9'; ctx.lineWidth = (WIDTH_M + 2) / mpu; ctx.stroke(path); // pianos
      ctx.strokeStyle = '#3a3a40'; ctx.lineWidth = WIDTH_M / mpu; ctx.stroke(path);
      // Línea de largada
      const s0 = at(0); ctx.save(); ctx.translate(s0.x, s0.y); ctx.rotate(s0.h); ctx.fillStyle = '#fff'; ctx.fillRect(-1 / mpu, -WIDTH_M / 2 / mpu, 2 / mpu, WIDTH_M / mpu); ctx.restore();
      const drawCar = (x, y, h, color, num, you) => {
        ctx.save(); ctx.translate(x, y); ctx.rotate(h);
        ctx.fillStyle = color || '#888'; ctx.fillRect(-CAR_L / 2 / mpu, -CAR_W / 2 / mpu, CAR_L / mpu, CAR_W / mpu);
        ctx.fillStyle = you ? '#fff' : '#111'; ctx.fillRect((CAR_L / 2 - 1) / mpu, -CAR_W / 2 / mpu, 1 / mpu, CAR_W / mpu);
        ctx.rotate(Math.PI / 2 + 0); ctx.fillStyle = '#fff'; ctx.font = `${1.6 / mpu}px sans-serif`; ctx.textAlign = 'center';
        if (num != null) ctx.fillText(String(num), 0, 0.6 / mpu);
        ctx.restore();
      };
      for (const c of ai) { const p = at(c.s); drawCar(p.x, p.y, p.h, c.color, c.number); }
      drawCar(car.x, car.y, car.h, me.color, me.number, true);
      ctx.restore();
      // Minimapa: el circuito entero con todos los autos
      const vb = track.viewBox.split(/[\s,]+/).map(Number), mm = Math.min(170, W * 0.32), k = mm / Math.max(vb[2], vb[3]);
      ctx.save();
      ctx.translate(10, H - mm - (W < 700 ? 80 : 10));
      ctx.fillStyle = 'rgba(15,15,20,.6)'; ctx.fillRect(0, 0, mm, mm);
      ctx.scale(k, k); ctx.translate(-vb[0], -vb[1]);
      ctx.strokeStyle = '#ccc'; ctx.lineWidth = 3 / k; ctx.stroke(path);
      for (const c of ai) { const p = at(c.s); ctx.fillStyle = c.color || '#888'; ctx.beginPath(); ctx.arc(p.x, p.y, 3.5 / k, 0, 7); ctx.fill(); }
      ctx.fillStyle = '#ffd400'; ctx.beginPath(); ctx.arc(car.x, car.y, 5 / k, 0, 7); ctx.fill();
      ctx.restore();
    }

    let hudT = 0;
    function frame(now) {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      step(dt); draw();
      hudT += dt;
      if (hudT > 0.15) {
        hudT = 0;
        const o = order();
        const pos = o.findIndex((x) => x.you) + 1;
        setHud({ t, lap: Math.min(laps, car.lap), cur: car.lap > 0 ? t - car.lapT0 : null, best: car.best, last: car.last, speed: Math.round(car.v * 3.6), pos, n: o.length, off: car.off, lights: t < 0 ? Math.min(5, Math.floor((t + 3000) / 600) + 1) : 0, done: car.done, order: o.slice(0, 8) });
        if (car.done && !reported && finishedAt != null && onFinish) { reported = true; onFinish({ pos, best: car.best, order: o }); }
      }
      raf = requestAnimationFrame(frame);
    }
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [track, circuit, me, rivals, laps]); // eslint-disable-line react-hooks/exhaustive-deps

  const press = (k, v) => (e) => { e.preventDefault(); input.current[k] = v; };
  const pad = (k, label) => <button type="button" className="sim-pad" onTouchStart={press(k, 1)} onTouchEnd={press(k, 0)} onMouseDown={press(k, 1)} onMouseUp={press(k, 0)} onMouseLeave={press(k, 0)}>{label}</button>;

  return (
    <div className="sim-game">
      <canvas ref={canvasRef} className="sim-canvas" aria-label="Simulador: tu auto visto desde arriba" />
      {hud && (
        <div className="sim-hud" aria-live="off">
          <div><small>Posición</small><b>{hud.pos}/{hud.n}</b></div>
          <div><small>Vuelta</small><b>{Math.max(1, hud.lap)}/{laps}</b></div>
          <div><small>Velocidad</small><b>{hud.speed} km/h</b></div>
          <div><small>Vuelta actual</small><b>{hud.cur != null ? fmtMs(Math.max(0, Math.round(hud.cur))) : '—'}</b></div>
          <div><small>Mejor</small><b>{hud.best != null ? fmtMs(Math.round(hud.best)) : '—'}</b></div>
          {hud.off && <div className="sim-off">FUERA DE PISTA</div>}
        </div>
      )}
      {hud?.lights > 0 && <div className="sim-lights">{[1, 2, 3, 4, 5].map((i) => <i key={i} className={i <= hud.lights ? 'on' : ''} />)}</div>}
      {hud && (
        <ol className="sim-tower">
          {hud.order.map((o, i) => <li key={o.id} className={o.you ? 'you' : ''}><span>{i + 1}</span><i style={{ background: o.color }} />{o.name}</li>)}
        </ol>
      )}
      <div className="sim-pads">
        <div>{pad('left', '◀')}{pad('right', '▶')}</div>
        <div>{pad('brk', 'Freno')}{pad('thr', 'Acelerar')}</div>
      </div>
    </div>
  );
}
