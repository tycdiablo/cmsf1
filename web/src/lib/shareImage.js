// Imagen con los resultados de una sesión para compartir (WhatsApp, redes). Se dibuja en un canvas, sin librerías.
//
// spec = {
//   title: 'Mar del Plata', subtitle: 'Carrera · Temporada 4', note: 'Vuelta rápida: …' (opcional),
//   columns: ['Tiempo', 'Pts'] (títulos de las columnas de la derecha, opcional),
//   rows: [{ pos: '1', name: 'Meme Fútbol', team: 'Speed Pasión', color: '#e10600', values: ['1:02:15.705', '25'], dim: false }],
//   file: 'mar-del-plata-carrera' (nombre del archivo, sin extensión)
// }

const W = 1080;
const PAD = 56;
const ROW = 66;

function cssVar(name, fallback) {
  try { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback; } catch { return fallback; }
}

function fit(ctx, text, max) {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}

function readable(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return '#ffffff';
  const n = parseInt(m[1], 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  return (r * 299 + g * 587 + b * 114) / 1000 > 160 ? '#15151e' : '#ffffff';
}

/** Dibuja la imagen y devuelve un Blob PNG. */
export async function resultsImage(spec) {
  try { await document.fonts?.ready; } catch { /* sin fuentes cargadas: usa las del sistema */ }
  const display = cssVar('--display', 'system-ui, sans-serif');
  const body = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
  const rows = spec.rows ?? [];
  const head = 250, foot = 120 + (spec.note ? 40 : 0);
  const H = head + Math.max(1, rows.length) * ROW + foot;
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');

  // Fondo y franjas
  ctx.fillStyle = '#15151e'; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#e10600'; ctx.fillRect(0, 0, W, 14);
  ctx.fillRect(0, H - 8, W, 8);

  // Encabezado
  ctx.fillStyle = '#e10600';
  ctx.font = `800 30px ${display}`;
  ctx.fillText("CM'S F1", PAD, 82);
  ctx.fillStyle = '#ffffff';
  ctx.font = `800 64px ${display}`;
  ctx.fillText(fit(ctx, (spec.title ?? '').toUpperCase(), W - PAD * 2), PAD, 158);
  ctx.fillStyle = '#a3a3b5';
  ctx.font = `600 30px ${body}`;
  ctx.fillText(fit(ctx, spec.subtitle ?? '', W - PAD * 2), PAD, 204);

  // Títulos de columnas
  const cols = spec.columns ?? [];
  const colX = cols.map((_, i) => W - PAD - (cols.length - 1 - i) * 190);
  ctx.font = `700 20px ${body}`;
  ctx.fillStyle = '#6c6c82';
  ctx.textAlign = 'right';
  cols.forEach((c, i) => ctx.fillText(String(c ?? '').toUpperCase(), colX[i], head - 14));
  ctx.textAlign = 'left';

  // Filas
  rows.forEach((r, i) => {
    const y = head + i * ROW;
    if (i % 2 === 0) { ctx.fillStyle = 'rgba(255,255,255,0.04)'; ctx.fillRect(PAD - 16, y, W - (PAD - 16) * 2, ROW); }
    ctx.globalAlpha = r.dim ? 0.55 : 1;
    // Posición
    const top3 = ['1', '2', '3'].includes(String(r.pos));
    ctx.fillStyle = top3 ? '#ffffff' : 'transparent';
    if (top3) ctx.fillRect(PAD - 4, y + 13, 52, 40);
    ctx.fillStyle = top3 ? '#15151e' : '#ffffff';
    ctx.font = `800 26px ${display}`;
    ctx.textAlign = 'center';
    ctx.fillText(String(r.pos ?? ''), PAD + 22, y + 43);
    ctx.textAlign = 'left';
    // Color del equipo
    ctx.fillStyle = r.color || '#888888';
    ctx.fillRect(PAD + 64, y + 12, 8, ROW - 24);
    // Piloto y equipo
    const valuesW = Math.max(cols.length, r.values?.length ?? 0) * 190 + 20;
    const maxName = W - PAD * 2 - 90 - valuesW;
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 28px ${body}`;
    ctx.fillText(fit(ctx, r.name ?? '', maxName), PAD + 88, y + 32);
    ctx.fillStyle = '#a3a3b5';
    ctx.font = `500 19px ${body}`;
    ctx.fillText(fit(ctx, r.team ?? '', maxName), PAD + 88, y + 56);
    // Valores a la derecha
    ctx.textAlign = 'right';
    (r.values ?? []).forEach((v, k) => {
      const x = colX[k] ?? W - PAD - ((r.values.length - 1 - k) * 190);
      ctx.fillStyle = spec.even || (k === (r.values.length - 1) && cols.length > 1) ? '#ffffff' : '#e8e8ee';
      // Los tiempos con una fuente común (la del sitio dibuja los dos puntos como puntos)
      ctx.font = k === 0 || spec.even ? '700 26px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif' : `800 26px ${display}`;
      ctx.fillText(String(v ?? ''), x, y + 42);
    });
    ctx.textAlign = 'left';
    ctx.globalAlpha = 1;
  });

  // Pie
  let fy = head + Math.max(1, rows.length) * ROW + 54;
  if (spec.note) {
    ctx.fillStyle = '#ffffff'; ctx.font = `600 24px ${body}`;
    ctx.fillText(fit(ctx, spec.note, W - PAD * 2), PAD, fy); fy += 40;
  }
  ctx.fillStyle = '#6c6c82'; ctx.font = `500 20px ${body}`;
  ctx.fillText(fit(ctx, spec.footer ?? 'cms-f1.netlify.app', W - PAD * 2), PAD, fy);

  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('No se pudo armar la imagen.'))), 'image/png'));
}

/**
 * Comparte la imagen: en el celular abre el menú de compartir (WhatsApp, Instagram…); si el navegador no puede
 * compartir archivos (o si se pide `download`), la descarga. Devuelve 'shared', 'downloaded' o 'cancelled'.
 */
export async function shareResultsImage(spec, { download = false } = {}) {
  const blob = await resultsImage(spec);
  const name = `${(spec.file ?? 'resultados').replace(/[^a-z0-9-]+/gi, '-').toLowerCase()}.png`;
  const file = typeof File === 'function' ? new File([blob], name, { type: 'image/png' }) : null;
  if (!download && file && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: `${spec.title} · ${spec.subtitle ?? ''}`.trim() });
      return 'shared';
    } catch (e) {
      if (e?.name === 'AbortError') return 'cancelled';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return 'downloaded';
}
