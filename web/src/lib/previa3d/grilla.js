// «Grilla de largada» y la presentación de a dos por fila, desde el fondo hasta la primera, con la lista que se va armando.
import { BLACK, LIME, REG, SCRIPT, WIDE, bars, blocks, canvas, clamp, halftone, lerp, out, pixel, sm, stripes, text, tint, vivid } from './util';
import { drawPlacaF1 } from '../placasF1';

const names = (n) => { const w = String(n ?? '').trim().split(/\s+/); return w.length > 1 ? [w.slice(0, -1).join(' '), w.at(-1)] : ['', w.join(' ')]; };

/** Le saca al retrato los costados vacíos (se dibuja a pantalla completa en cada cuadro) y lo deja como imagen fija. x0: de dónde salió; W: ancho original */
async function trim(cv) {
  const k = 8, w = Math.ceil(cv.width / k), h = Math.ceil(cv.height / k), m = canvas(w, h), q = m.getContext('2d', { willReadFrequently: true }); q.drawImage(cv, 0, 0, w, h);
  const p = q.getImageData(0, 0, w, h).data; let a = w, b = -1; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (p[(y * w + x) * 4 + 3] > 0) { if (x < a) a = x; if (x > b) b = x; }
  const x0 = Math.max(0, (a - 1) * k), x1 = Math.min(cv.width, (b + 2) * k); if (b < 0) return { img: cv, x0: 0, w: cv.width, width: cv.width, height: cv.height };
  const o = canvas(x1 - x0, cv.height); o.getContext('2d').drawImage(cv, -x0, 0); let img = o; try { img = await createImageBitmap(o); } catch { /* queda el lienzo */ }
  return { img, x0, w: x1 - x0, width: cv.width, height: cv.height };
}

export function grilla(R, d) {
  const N = d.grid.length, faces = [], logos = d.logos;
  const red = d.logo ? tint(d.logo, '#ff0a00') : null;
  const ready = (async () => { for (let i = 0; i < N; i++) { const p = d.grid[i], c = canvas(8, 8); try { await drawPlacaF1(c, { type: 'retrato', side: i % 2 ? 'izquierda' : 'derecha', people: [p] }); faces[i] = await trim(c); } catch { /* sin retrato */ } } })();
  const chip = (c, i, x, y, a) => {
    const p = d.grid[i]; if (!p || a <= 0) return; c.save(); c.globalAlpha = a; const w = 150, h = 38;
    c.fillStyle = 'rgba(6,6,18,.82)'; c.fillRect(x, y, w, h); c.strokeStyle = LIME; c.lineWidth = 2; c.beginPath(); c.moveTo(x, y + 9); c.lineTo(x, y); c.lineTo(x + w, y); c.lineTo(x + w, y + 9); c.moveTo(x, y + h - 9); c.lineTo(x, y + h); c.lineTo(x + w, y + h); c.lineTo(x + w, y + h - 9); c.stroke();
    text(c, String(i + 1), x + 42, y + 28, 24, { font: REG, weight: 700, align: 'right' }); const g = logos.get(p.logo); if (g) { const k = Math.min(32 / g.width, 26 / g.height); c.drawImage(g, x + 66 - (g.width * k) / 2, y + 19 - (g.height * k) / 2, g.width * k, g.height * k); }
    text(c, p.code, x + 88, y + 28, 24, { font: REG, weight: 700, w: 56 }); c.restore();
  };
  const half = (c, i, x, w, H, t, k, bye) => { // un piloto en su mitad; k: 0 → 1 entra
    const p = d.grid[i]; if (!p) return; const left = i % 2 === 0, por = w < 700, col = vivid(p.color), cx = x + w / 2 + (por ? 0 : left ? -20 : 20);
    c.save(); c.beginPath(); c.rect(x, 0, w, H); c.clip();
    const f = faces[i], fh = por ? H * 0.62 : H * 0.98, top = por ? H * 0.2 : H * 0.07;
    if (f) { const z = (fh / f.height) * (1.02 + 0.012 * t) * (por ? 0.82 : 1.08), fw = f.width * z; c.globalAlpha = clamp(k * 2); c.drawImage(f.img, cx - fw / 2 + f.x0 * z + (left ? 1 : -1) * (1 - k) * -60, top, f.w * z, f.height * z); c.globalAlpha = 1; }
    const sh = c.createLinearGradient(0, H * (por ? 0.5 : 0.55), 0, H * (por ? 0.735 : 1)); sh.addColorStop(0, 'rgba(3,3,12,0)'); sh.addColorStop(1, 'rgba(3,3,12,.94)'); c.fillStyle = sh; c.fillRect(x, H * 0.5, w, H * 0.5);
    // Equipo en vertical, contra el borde
    const bx = left ? x : x + w - 66; c.fillStyle = 'rgba(10,12,40,.72)'; c.fillRect(bx, 0, 66, H); const g = logos.get(p.logo), dn = bye * 120;
    if (g) { const q = Math.min(58 / g.width, 58 / g.height); c.drawImage(g, bx + 33 - (g.width * q) / 2, H - 120 - (g.height * q) / 2 + dn, g.width * q, g.height * q); }
    c.save(); c.translate(bx + 44, H - 172 + (1 - k) * 200 + dn); c.rotate(-Math.PI / 2); text(c, p.team, 0, 0, 34, { font: REG, weight: 700, sp: 0.16, w: H * 0.76 }); c.restore();
    // Puesto
    const px = left ? x + w - (por ? 150 : 66) : x + (por ? 150 : 44), py = (por ? 0.17 : left ? 0.545 : 0.61) * H + dn, n = String(i + 1), s = por ? 150 : 128;
    c.save(); c.globalAlpha = k; const suf = 'º'; if (left) { const sw = text(c, suf, px, py - s * 0.32, s * 0.56, { font: REG, weight: 700, align: 'right', shadow: 0.6 }); text(c, n, px - sw - 6, py, s, { align: 'right', shadow: 0.6 }); } else { const nw = text(c, n, px, py, s, { shadow: 0.6 }); text(c, suf, px + nw + 6, py - s * 0.32, s * 0.56, { font: REG, weight: 700, shadow: 0.6 }); } c.restore();
    // Nombre
    const [a, b] = names(p.name), ny = (por ? 0.8 : 0.842) * H + dn, sl = (1 - k) * 90 * (left ? -1 : 1), mw = w - (por ? 110 : 330);
    const nx = por ? cx + (left ? 24 : -24) : cx + (left ? -56 : 56); text(c, b, nx + sl, ny, por ? 92 : 98, { font: REG, weight: 700, color: col, align: 'center', w: mw, a: k, shadow: 0.85 }); if (a) text(c, a, nx + sl, ny - (por ? 74 : 72), por ? 84 : 88, { font: SCRIPT, weight: 400, up: false, align: 'center', w: mw, a: k, shadow: 0.7 });
    c.restore();
  };
  return {
    dur: 5.1, ready, two: true,
    /** Cartel «Grilla de largada» */
    title(t, D, c, W, H) {
      stripes(c, W, H, t); const e = sm(D - 0.75, D, t), dy = e * H * 0.7, k = out(0, 0.5, t), por = W < H, z = por ? 0.62 : 1;
      c.save(); c.translate(W / 2, H / 2 + dy); c.scale(z, z);
      if (red) { const w = 236; c.globalAlpha = k; c.drawImage(red, -w / 2, -212 - (w * red.height) / red.width / 2, w, (w * red.height) / red.width); c.globalAlpha = 1; }
      c.font = `400 44px ${REG}`; const A = `${d.round} · `; const wa = text(c, A, 0, 9999, 44, { font: REG, weight: 400, sp: 0.12 }), wb = text(c, d.country, 0, 9999, 44, { font: REG, weight: 700, sp: 0.12 }), x0 = -(wa + wb + 10) / 2; text(c, A, x0, -58, 44, { font: REG, weight: 400, sp: 0.12, a: k }); text(c, d.country, x0 + wa + 10, -58, 44, { font: REG, weight: 700, sp: 0.12, a: k });
      text(c, d.sprint ? 'Grilla de la sprint' : 'Grilla de largada', (1 - k) * -120, 82, 138, { font: WIDE, align: 'center', w: 1560, a: k });
      const wr = sm(0.5, 1.7, t); if (wr > 0) { c.save(); c.font = `400 104px ${SCRIPT}`; const w = c.measureText(d.place).width + 60; c.beginPath(); c.rect(-w / 2, 60, w * wr, 190); c.clip(); text(c, d.place, 0, 176, 104, { font: SCRIPT, weight: 400, up: false, color: '#ff1a10', align: 'center' }); c.restore(); }
      c.restore();
      const b = out(0, 0.45, t); bars(c, W / 2, lerp(-90, por ? H * 0.27 : H * 0.15, b) + e * H * 0.42, true, H); if (e < 1) bars(c, W / 2, lerp(H, por ? H * 0.68 : H * 0.685, b) + e * H * 0.4, false, H);
      const la = d.grid[N - 1], pe = d.grid[N - 2]; if (e > 0) { blocks(c, W, H, e * 0.8, vivid((N % 2 ? la : pe)?.color), -1, 1); blocks(c, W, H, e * 0.8, vivid((N % 2 ? pe : la)?.color), 1, 2); }
    },
    /** Filas. `row`: fila que se ve (0 = primera), `rt`: segundos que lleva, `next`: 0 → 1 se está yendo, `end`: 0 → 1 a negro */
    rows(t, { row, rt, next = 0, end = 0, first = false }, c, W, H) {
      stripes(c, W, H, t + 5); const por = W < H, k = out(0.12, 0.85, rt), A = row * 2, B = A + 1, a = vivid(d.grid[A]?.color), b = vivid(d.grid[B]?.color ?? d.grid[A]?.color), mid = W / 2;
      half(c, A, 0, mid, H, rt, k, next * next); half(c, B, mid, mid, H, rt, k, next * next);
      const ht = 1 - sm(0, 0.75, rt); if (ht > 0) { c.save(); c.globalAlpha = 0.95; halftone(c, 0, 0, mid, H, ht, a, 1); if (d.grid[B]) halftone(c, mid, 0, mid, H, ht, b, -1); c.restore(); }
      if (next > 0 && row > 0) { blocks(c, W, H, next * 0.75, vivid(d.grid[A - 2]?.color), -1, row + 2); blocks(c, W, H, next * 0.75, vivid(d.grid[A - 1]?.color), 1, row + 5); }
      const yt = lerp(0.24, 0.255, sm(0, 6, rt)) * H; bars(c, mid, yt, true, H); bars(c, mid, H * 0.69, false, H);
      const lab = pixel(d.sprint ? 'Grilla sprint' : 'Grilla de largada', LIME, 2.6); c.save(); c.translate(mid, H * 0.505); c.rotate(-Math.PI / 2); const lz = Math.min(1, (H * 0.33) / lab.width); c.drawImage(lab, (-lab.width / 2) * lz, (-lab.height / 2) * lz, lab.width * lz, lab.height * lz); c.restore();
      // Lista: se apila desde abajo; al llegar al puesto y al nombre sigue arriba
      const step = 48, low = por ? 3 : 6, y0 = H - 56, rows = Math.ceil(N / 2);
      for (let r = rows - 1; r >= row; r--) {
        const s = rows - 1 - r, y = s < low ? y0 - s * step : (por ? 40 : 28) + (rows - 1 - s) * step, al = r === row ? sm(0.7, 1.1, rt) : 1;
        if (por && s >= low) continue; chip(c, r * 2, mid - 38 - 24 - 150, y, al); chip(c, r * 2 + 1, mid + 38 + 24, y + (por ? 0 : 18) - (por ? 0 : 18), al);
      }
      if (end > 0) { c.fillStyle = `rgba(0,0,0,${end})`; c.fillRect(0, 0, W, H); }
    },
  };
}
