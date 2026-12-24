// Placas para redes (Panel → Placas). Se dibujan en un canvas, sin librerías ni servicios de afuera.
export const FORMATS = { feed: ['Publicación (4:5)', 1080, 1350], story: ['Historia (9:16)', 1080, 1920], square: ['Cuadrada (1:1)', 1080, 1080], wide: ['Pantalla (16:9)', 1920, 1080] };

/** Cada placa: qué dibujo usa y qué se le puede escribir. [campo, etiqueta, texto de ejemplo, tipo] */
export const PLACAS = {
  news: { name: 'Último momento', draw: 'hero', people: 1, fields: [['kicker', 'Arriba', 'Último momento'], ['title', 'Título', 'Bombazo en el mercado de pilotos', 'area'], ['sub', 'Bajada', 'Los detalles, en la página de la liga', 'area']] },
  signing: { name: 'Fichaje / oficial', draw: 'hero', people: 1, team: true, fields: [['kicker', 'Arriba', 'Oficial'], ['title', 'Título (vacío: el nombre del piloto)', '', 'area'], ['sub', 'Bajada', 'Nuevo piloto de la escudería', 'area']] },
  winner: { name: 'Ganador', draw: 'hero', people: 1, auto: 'winner', fields: [['kicker', 'Arriba', 'Ganador'], ['title', 'Título (vacío: el nombre del piloto)', '', 'area'], ['sub', 'Bajada', '', 'area']] },
  pole: { name: 'Pole position', draw: 'hero', people: 1, auto: 'pole', fields: [['kicker', 'Arriba', 'Pole position'], ['title', 'Título (vacío: el nombre del piloto)', '', 'area'], ['sub', 'Tiempo o bajada', '', 'area']] },
  dotd: { name: 'Piloto del día', draw: 'hero', people: 1, auto: 'dotd', fields: [['kicker', 'Arriba', 'Piloto del día'], ['title', 'Título (vacío: el nombre del piloto)', '', 'area'], ['sub', 'Bajada', '', 'area']] },
  dnf: { name: 'Abandono', draw: 'hero', people: 1, dark: true, fields: [['kicker', 'Arriba', 'Abandono'], ['title', 'Título (vacío: el nombre del piloto)', '', 'area'], ['sub', 'Motivo', 'Problemas en la unidad de potencia', 'area']] },
  podium: { name: 'Podio / los tres mejores', draw: 'top3', people: 3, auto: 'podium', fields: [['kicker', 'Arriba', 'Podio'], ['title', 'Título', '', 'area'], ['v1', 'Dato del 1°', ''], ['v2', 'Dato del 2°', ''], ['v3', 'Dato del 3°', '']] },
  versus: { name: 'Cara a cara', draw: 'versus', people: 2, fields: [['kicker', 'Arriba', 'Cara a cara'], ['rows', 'Datos: uno por renglón (izquierda | dato | derecha)', '3 | Victorias | 2\n145 | Puntos | 131\n4 | Poles | 1', 'area']] },
  quote: { name: 'Frase', draw: 'quote', people: 1, fields: [['kicker', 'Arriba', 'La frase'], ['title', 'Frase', 'Dejamos todo en la pista', 'area'], ['sub', 'Quién lo dijo (vacío: el piloto)', '']] },
  stat: { name: 'Dato', draw: 'stat', people: 1, fields: [['kicker', 'Arriba', 'El dato'], ['big', 'Número', '3'], ['title', 'Qué es', 'victorias seguidas', 'area'], ['sub', 'Bajada', '', 'area']] },
  next: { name: 'Próxima carrera', draw: 'next', people: 0, fields: [['kicker', 'Arriba', 'Próxima carrera'], ['title', 'Título', '', 'area'], ['sub', 'Fecha y hora', '', 'area']] },
  stewards: { name: 'Comunicado de los comisarios', draw: 'doc', people: 1, fields: [['kicker', 'De', 'Los comisarios deportivos'], ['title', 'Asunto', 'Decisión', 'area'], ['fact', 'Hecho', 'El auto excedió los límites de pista en reiteradas ocasiones.', 'area'], ['rule', 'Infracción', 'Reglamento deportivo de la liga.', 'area'], ['decision', 'Decisión', '5 segundos de sanción.', 'area'], ['sub', 'Motivo', '', 'area']] },
};

const imgs = new Map();
export function loadImage(src) {
  if (!src) return Promise.resolve(null);
  if (!imgs.has(src)) imgs.set(src, new Promise((res) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => { imgs.delete(src); res(null); }; i.src = src; }));
  return imgs.get(src);
}

export const rgb = (hex) => { const n = parseInt(/^#[0-9a-f]{6}$/i.test(hex ?? '') ? hex.slice(1) : 'e10600', 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
export const rgba = (hex, a) => `rgba(${rgb(hex).join(',')},${a})`;
export const lum = (hex) => { const [r, g, b] = rgb(hex); return (r * 299 + g * 587 + b * 114) / 1000; };
export const ink = (hex) => (lum(hex) > 150 ? '#101016' : '#ffffff');
/** El color del equipo, aclarado si es tan oscuro que no se lee sobre el fondo negro */
export const bright = (hex) => { const m = Math.max(...rgb(hex)); if (m > 150) return hex; const k = 0.35 + (150 - m) / 400; return '#' + rgb(hex).map((v) => Math.round(v + (255 - v) * k).toString(16).padStart(2, '0')).join(''); };

function wrap(ctx, text, max) {
  const out = [];
  for (const par of String(text ?? '').split('\n')) {
    let line = '';
    for (const w of par.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${w}` : w;
      if (line && ctx.measureText(next).width > max) { out.push(line); line = w; } else line = next;
    }
    out.push(line);
  }
  return out;
}
/** Texto en varios renglones que se achica hasta entrar. `y` es la base del último renglón si `up`, si no el techo. Devuelve el alto. */
export function block(ctx, text, { x, y, w, h, size, min = 22, weight = 900, font, color = '#fff', align = 'left', up = false, lh = 1.06, upper = false }) {
  if (!String(text ?? '').trim()) return 0;
  const str = upper ? String(text).toUpperCase() : String(text);
  let s = size, lines;
  for (;;) {
    ctx.font = `${weight} ${s}px ${font}`;
    lines = wrap(ctx, str, w);
    if (s <= min || (lines.length * s * lh <= h && lines.every((l) => ctx.measureText(l).width <= w))) break;
    s = Math.max(min, s * 0.94);
  }
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
  const total = lines.length * s * lh, top = up ? y - total : y;
  lines.forEach((l, i) => ctx.fillText(l, x, top + s * 0.86 + i * s * lh));
  ctx.textAlign = 'left';
  return total;
}
function slash(ctx, x, y, w, h, k = 0.35) { ctx.beginPath(); ctx.moveTo(x + h * k, y); ctx.lineTo(x + w + h * k, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); ctx.fill(); }
function cover(ctx, im, x, y, w, h, { zoom = 1, dx = 0, dy = 0, top = false } = {}) {
  const k = Math.max(w / im.width, h / im.height) * zoom, iw = im.width * k, ih = im.height * k;
  ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.drawImage(im, x + (w - iw) / 2 + dx * w, y + (top ? 0 : (h - ih) / 2) + dy * h, iw, ih); ctx.restore();
}
export const contain = (ctx, im, x, y, w, h) => { const k = Math.min(w / im.width, h / im.height); ctx.drawImage(im, x + (w - im.width * k) / 2, y + (h - im.height * k) / 2, im.width * k, im.height * k); };

/**
 * d = { type, format, f: {campos}, people: [{ name, num, team, color, logo, photo }], color, photo, zoom, dx, dy, track: { d, viewBox }, event, sponsor }
 */
export async function drawPlaca(cv, d) {
  const [, W, H] = FORMATS[d.format] ?? FORMATS.feed, spec = PLACAS[d.type];
  const css = getComputedStyle(document.documentElement);
  const display = css.getPropertyValue('--display').trim() || 'sans-serif', body = "'Titillium Web', system-ui, sans-serif";
  try { await Promise.all([document.fonts.load(`900 60px ${display}`), document.fonts.load(`700 40px ${body}`), document.fonts.load("60px 'F1 Pos'")]); } catch { /* usa las del sistema */ }
  const people = (d.people ?? []).filter(Boolean);
  const [logo, photo, faces, logos] = await Promise.all([loadImage('/logo-cmsf1.webp'), loadImage(d.photo), Promise.all(people.map((p) => loadImage(p.photo))), Promise.all(people.map((p) => loadImage(p.logo)))]);
  // Se dibuja aparte y se copia al final: así no parpadea mientras se escribe
  const off = document.createElement('canvas'); off.width = W; off.height = H;
  const ctx = off.getContext('2d');
  const wide = W > H, P = 64, f = d.f ?? {}, p0 = people[0];
  const col = d.color || p0?.color || '#e10600', acc = bright(col), font = display;
  const T = (text, o) => block(ctx, text, { font, ...o });

  if (spec.draw === 'doc') { drawDoc(); return copy(); }

  // Fondo: negro con el color del equipo, franjas y trama
  ctx.fillStyle = '#0b0b11'; ctx.fillRect(0, 0, W, H);
  const g = ctx.createRadialGradient(W * 0.72, H * 0.32, 0, W * 0.72, H * 0.32, Math.max(W, H) * 0.75);
  g.addColorStop(0, rgba(col, spec.dark ? 0.28 : 0.75)); g.addColorStop(1, rgba(col, 0));
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  if (photo && spec.draw !== 'versus') {
    ctx.save(); if (spec.dark) ctx.filter = 'grayscale(1) contrast(1.1)';
    cover(ctx, photo, 0, 0, W, H, d); ctx.restore();
  } else {
    ctx.fillStyle = rgba(col, 0.18);
    for (let i = 0; i < 4; i++) slash(ctx, W * 0.28 + i * W * 0.2, 0, W * 0.07, H, 0.3);
    ctx.fillStyle = 'rgba(255,255,255,.035)';
    for (let y = 0; y < H; y += 22) for (let x = (y / 22) % 2 ? 11 : 0; x < W; x += 22) ctx.fillRect(x, y, 3, 3);
  }

  const shade = (from, a = 0.94) => { const s = ctx.createLinearGradient(0, H * from, 0, H); s.addColorStop(0, 'rgba(7,7,11,0)'); s.addColorStop(0.55, `rgba(7,7,11,${a * 0.85})`); s.addColorStop(1, `rgba(7,7,11,${a})`); ctx.fillStyle = s; ctx.fillRect(0, H * from, W, H * (1 - from)); };
  const top = () => {
    const s = ctx.createLinearGradient(0, 0, 0, 190); s.addColorStop(0, 'rgba(7,7,11,.75)'); s.addColorStop(1, 'rgba(7,7,11,0)'); ctx.fillStyle = s; ctx.fillRect(0, 0, W, 190);
    if (logo) contain(ctx, logo, P, 52, 170, 70);
    if (d.event) T(d.event, { x: W - P, y: 68, w: W - P * 2 - 230, h: 40, size: 28, weight: 700, align: 'right', upper: true });
    ctx.fillStyle = acc; ctx.fillRect(0, 0, W, 12);
  };
  const foot = () => {
    ctx.fillStyle = acc; ctx.fillRect(0, H - 12, W, 12);
    ctx.font = `600 24px ${body}`; ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.textAlign = 'left'; ctx.fillText('cms-f1.netlify.app', P, H - 44);
    if (d.sponsor) { ctx.textAlign = 'right'; ctx.fillText(d.sponsor, W - P, H - 44); ctx.textAlign = 'left'; }
  };
  const tag = (text, x, y, size = 40) => {
    if (!text) return;
    ctx.font = `900 ${size}px ${font}`; const t = text.toUpperCase(), w = ctx.measureText(t).width + size * 1.5, h = size * 1.7;
    ctx.fillStyle = col; slash(ctx, x - h * 0.12, y, w, h, 0.22); ctx.fillStyle = ink(col); ctx.textAlign = 'left'; ctx.fillText(t, x + size * 0.7, y + h * 0.66);
  };
  // Sin foto: el número gigante y el logo del equipo
  const figure = (p, i, x, y, w, h, top_ = true) => {
    if (faces[i]) { cover(ctx, faces[i], x, y, w, h, { top: top_ }); return; }
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.textAlign = 'center'; ctx.font = `900 ${Math.min(w * 0.5, h * 0.7)}px ${font}`; ctx.fillStyle = rgba(bright(p?.color ?? col), 0.9);
    if (p?.num != null) ctx.fillText(String(p.num), x + w / 2, y + h * 0.62);
    ctx.textAlign = 'left'; ctx.restore();
    if (logos[i]) contain(ctx, logos[i], x + w * 0.3, y + h * 0.7, w * 0.4, h * 0.2);
  };
  const who = p0 ? p0.name : '';

  if (spec.draw === 'hero') {
    const textW = wide ? W * 0.56 : W - P * 2;
    if (!photo && p0) { if (wide) figure(p0, 0, W * 0.58, 120, W * 0.38, H - 220); else figure(p0, 0, P, 150, W - P * 2, H * 0.46); }
    if (photo) shade(0.3); else if (!wide) shade(0.5);
    top();
    let y = H - 100;
    y -= T(f.sub, { x: P, y, w: textW, h: H * 0.12, size: 36, weight: 600, font: body, color: '#d8d8e2', up: true, lh: 1.25 });
    if (p0?.team && spec !== PLACAS.news) { y -= 14; y -= T(p0.team, { x: P, y, w: textW, h: 50, size: 40, weight: 700, color: acc, up: true }); }
    y -= 18;
    y -= T(f.title || who, { x: P, y, w: textW, h: H * 0.3, size: wide ? 118 : 124, min: 40, up: true, upper: true });
    tag(f.kicker, P, y - 100, 44);
    foot();
  } else if (spec.draw === 'quote') {
    if (!photo && p0) figure(p0, 0, W * 0.5, 130, W * 0.46, H * (wide ? 0.75 : 0.4));
    shade(photo ? 0.25 : 0.2); top();
    let y = H - 110;
    y -= T([f.sub || who, p0?.team && !f.sub ? p0.team : ''].filter(Boolean).join(' · '), { x: P, y, w: W - P * 2, h: 60, size: 38, weight: 700, color: acc, up: true });
    y -= 30;
    y -= T(f.title ? `“${f.title}”` : '', { x: P, y, w: W - P * 2, h: H * 0.42, size: wide ? 92 : 96, min: 34, up: true });
    tag(f.kicker, P, y - 100, 38); foot();
  } else if (spec.draw === 'stat') {
    if (!photo && logos[0]) { ctx.globalAlpha = 0.16; contain(ctx, logos[0], W * 0.45, H * 0.12, W * 0.5, H * 0.5); ctx.globalAlpha = 1; }
    shade(0.2); top();
    let y = H - 110;
    y -= T(f.sub, { x: P, y, w: W - P * 2, h: H * 0.1, size: 34, weight: 600, font: body, color: '#d8d8e2', up: true, lh: 1.25 }); y -= 14;
    y -= T([who, p0?.team].filter(Boolean).join(' · '), { x: P, y, w: W - P * 2, h: 50, size: 38, weight: 700, color: acc, up: true }); y -= 14;
    y -= T(f.title, { x: P, y, w: W - P * 2, h: H * 0.18, size: 84, up: true, upper: true });
    y -= T(f.big, { x: P, y, w: W - P * 2, h: H * 0.34, size: H * 0.32, min: 60, color: acc, up: true, lh: 1 });
    tag(f.kicker, P, Math.max(150, y - 90), 38); foot();
  } else if (spec.draw === 'top3') {
    if (photo) shade(0, 0.8);
    top(); tag(f.kicker, P, 160, 44);
    const th = T(f.title || d.event, { x: P, y: 260, w: W - P * 2, h: H * 0.13, size: 80, upper: true });
    const y0 = 260 + th + 40, rowH = Math.min(wide ? 200 : 330, (H - 110 - y0 - 40) / 3);
    people.slice(0, 3).forEach((p, i) => {
      const y = y0 + i * (rowH + 20), c = p.color ?? '#888';
      const bg = ctx.createLinearGradient(P, 0, W - P, 0); bg.addColorStop(0, rgba(c, 0.95)); bg.addColorStop(1, rgba(c, 0.25));
      ctx.fillStyle = 'rgba(10,10,16,.8)'; ctx.fillRect(P, y, W - P * 2, rowH); ctx.fillStyle = bg; ctx.fillRect(P, y, W - P * 2, rowH);
      const fw = rowH * 1.05;
      if (faces[i]) cover(ctx, faces[i], W - P - fw, y, fw, rowH, { top: true }); else if (logos[i]) contain(ctx, logos[i], W - P - fw * 0.9, y + rowH * 0.2, fw * 0.75, rowH * 0.6);
      const on = ink(c), tx = P + rowH * 0.62, tw = W - P * 2 - rowH * 0.62 - fw - 20;
      ctx.fillStyle = on; ctx.textAlign = 'center'; ctx.font = `${rowH * 0.55}px 'F1 Pos', ${font}`; ctx.fillText(String(i + 1), P + rowH * 0.32, y + rowH * 0.7);
      T(p.name, { x: tx, y: y + rowH * 0.16, w: tw, h: rowH * 0.36, size: 54, min: 24, color: on, upper: true });
      T(p.team, { x: tx, y: y + rowH * 0.54, w: tw, h: 34, size: 28, min: 18, weight: 600, font: body, color: on });
      T(f[`v${i + 1}`], { x: tx, y: y + rowH * 0.72, w: tw, h: 40, size: 32, min: 18, weight: 700, font: body, color: on });
    });
    foot();
  } else if (spec.draw === 'versus') {
    const mid = W / 2, fh = wide ? H * 0.62 : H * 0.5;
    [0, 1].forEach((i) => {
      const p = people[i], c = p?.color ?? '#555', x = i ? mid : 0;
      const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, rgba(c, 0.95)); bg.addColorStop(1, '#0b0b11'); ctx.fillStyle = '#0b0b11'; ctx.fillRect(x, 0, mid, H); ctx.fillStyle = bg; ctx.fillRect(x, 0, mid, H);
      if (p) { ctx.save(); const own = p.color; if (!faces[i]) p.color = '#ffffff'; figure(p, i, x + 10, 200, mid - 20, fh - 250); p.color = own; ctx.restore(); }
    });
    const s = ctx.createLinearGradient(0, fh * 0.6, 0, fh + 90); s.addColorStop(0, 'rgba(7,7,11,0)'); s.addColorStop(1, 'rgba(7,7,11,.96)'); ctx.fillStyle = s; ctx.fillRect(0, fh * 0.6, W, H); ctx.fillStyle = 'rgba(7,7,11,.9)'; ctx.fillRect(0, fh + 90, W, H);
    top();
    [0, 1].forEach((i) => { const p = people[i]; if (!p) return; const x = i ? W - P : P, a = i ? 'right' : 'left';
      T(p.name, { x, y: fh - 40, w: mid - P - 50, h: 110, size: 56, min: 26, align: a, upper: true });
      T(p.team, { x, y: fh + 74, w: mid - P - 50, h: 34, size: 28, min: 18, weight: 700, font: body, color: bright(p.color), align: a }); });
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = `900 70px ${font}`; ctx.fillText('VS', mid, fh * 0.55); ctx.textAlign = 'left';
    ctx.font = `900 40px ${font}`; const kw = ctx.measureText((f.kicker ?? '').toUpperCase()).width; tag(f.kicker, mid - kw / 2 - 30, 150, 40);
    const rows = String(f.rows ?? '').split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((r) => r.length >= 3).slice(0, 7);
    const y0 = fh + 140, rh = Math.min(104, (H - 100 - y0) / Math.max(1, rows.length));
    rows.forEach(([a, l, b], i) => { const y = y0 + i * rh, na = parseFloat(a.replace(',', '.')), nb = parseFloat(b.replace(',', '.'));
      ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fillRect(P, y, W - P * 2, rh - 10);
      const s2 = Math.min(54, rh * 0.52), yy = y + (rh - 10 - s2) / 2;
      T(a, { x: P + 24, y: yy, w: W * 0.25, h: s2 * 1.1, size: s2, color: na < nb ? '#9a9aab' : '#fff' });
      T(b, { x: W - P - 24, y: yy, w: W * 0.25, h: s2 * 1.1, size: s2, align: 'right', color: nb < na ? '#9a9aab' : '#fff' });
      T(l, { x: mid, y: y + (rh - 10 - s2 * 0.6) / 2, w: W * 0.4, h: s2, size: s2 * 0.6, min: 18, weight: 700, font: body, align: 'center', color: '#d8d8e2' }); });
    foot();
  } else if (spec.draw === 'next') {
    if (photo) shade(0, 0.7);
    if (d.track?.d) {
      const vb = d.track.viewBox.split(/[\s,]+/).map(Number), bx = wide ? W * 0.5 : P, by = 170, bw = wide ? W * 0.44 : W - P * 2, bh = wide ? H * 0.68 : H * 0.44;
      const k = Math.min(bw / vb[2], bh / vb[3]), path = new Path2D(d.track.d);
      ctx.save(); ctx.translate(bx + (bw - vb[2] * k) / 2, by + (bh - vb[3] * k) / 2); ctx.scale(k, k); ctx.translate(-vb[0], -vb[1]); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(255,255,255,.16)'; ctx.lineWidth = 34 / k; ctx.stroke(path); ctx.strokeStyle = '#fff'; ctx.lineWidth = 12 / k; ctx.stroke(path); ctx.restore();
    }
    shade(0.45, 0.8); top();
    const tw = wide ? W * 0.5 : W - P * 2; let y = H - 100;
    y -= T(f.sub, { x: P, y, w: tw, h: H * 0.12, size: 42, weight: 700, font: body, color: '#fff', up: true, lh: 1.25 }); y -= 16;
    y -= T(f.title || d.event, { x: P, y, w: tw, h: H * 0.26, size: 116, min: 40, up: true, upper: true });
    tag(f.kicker, P, y - 100, 42); foot();
  }
  return copy();

  function drawDoc() {
    ctx.fillStyle = '#f7f7f4'; ctx.fillRect(0, 0, W, H); ctx.fillStyle = '#15151e'; ctx.fillRect(0, 0, W, 170);
    if (logo) contain(ctx, logo, P, 50, 190, 76);
    if (d.event) T(d.event, { x: W - P, y: 68, w: W - P * 2 - 240, h: 42, size: 30, weight: 700, align: 'right', upper: true });
    ctx.fillStyle = '#e10600'; ctx.fillRect(0, 170, W, 10);
    let y = 220; const lw = wide ? 300 : 230, tx = P + lw, tw = W - P - tx, k = H > 1500 ? 1.2 : H < 1100 ? 0.82 : 1;
    const rows = [['De', f.kicker], ['Fecha', new Date().toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' })], ['Asunto', f.title], ['Piloto', p0 ? `${p0.num != null ? `N.° ${p0.num} · ` : ''}${p0.name}` : ''], ['Equipo', p0?.team], ['Hecho', f.fact], ['Infracción', f.rule], ['Decisión', f.decision], ['Motivo', f.sub]].filter(([, v]) => String(v ?? '').trim());
    const each = (H - 140 - y) / rows.length;
    for (const [l, v] of rows) {
      const strong = l === 'Decisión';
      T(l, { x: P, y, w: lw - 20, h: 40, size: 28 * k, weight: 700, font: body, color: '#6a6a78' });
      const h = T(v, { x: tx, y, w: tw, h: Math.max(each * 1.35, 44), size: (strong ? 38 : 30) * k, min: 18, weight: strong ? 700 : 500, font: body, color: strong ? '#b00500' : '#15151e', lh: 1.28 });
      y += h + 20 * k; ctx.fillStyle = '#d9d9d2'; ctx.fillRect(P, y - 10 * k, W - P * 2, 2); y += 6 * k;
    }
    ctx.font = `600 22px ${body}`; ctx.fillStyle = '#6a6a78'; ctx.fillText("Comisarios deportivos de CM'S F1 · cms-f1.netlify.app", P, H - 46);
  }
  function copy() { cv.width = W; cv.height = H; cv.getContext('2d').drawImage(off, 0, 0); return cv; }
}
