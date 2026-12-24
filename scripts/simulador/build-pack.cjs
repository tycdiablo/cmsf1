// Genera el paquete "CMS F1" para Libre Corsa (simulador libre, AGPL): una pintura del LC26 por piloto de la
// temporada activa, con los colores de su equipo, su número y su nombre. Salida: web/public/paquete-simulador/ (después se comprime en cmsf1-pack.zip).
// Uso: node scripts/simulador/build-pack.cjs scripts/simulador/drivers.json
// (drivers.json: [{ team, slug, c1, c2, driver, num }], se saca de la base con la consulta del README)
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const OUT = path.join(__dirname, '../../web/public/paquete-simulador/cmsf1-pack');
const drivers = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));

// Libre Corsa pinta de carbono lo más oscuro que #303030: los colores muy oscuros se aclaran un poco
function paint(hex) {
  const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const m = Math.max(r, g, b);
  if (m < 0x40) { const f = m === 0 ? 0 : 0x40 / m; r = m === 0 ? 0x38 : Math.round(r * f); g = m === 0 ? 0x38 : Math.round(g * f); b = m === 0 ? 0x38 : Math.round(b * f); }
  return '#' + [r, g, b].map((x) => Math.min(255, x).toString(16).padStart(2, '0')).join('');
}
const lum = (hex) => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
const ink = (bg) => (lum(bg) > 0.55 ? '#111111' : '#ffffff');
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const slugify = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function svg(d) {
  const c1 = paint(d.c1), c2 = paint(d.c2 && d.c2.toLowerCase() !== d.c1.toLowerCase() ? d.c2 : (lum(d.c1) > 0.5 ? '#333333' : '#ffffff'));
  const t1 = ink(c1), t2 = ink(c2), num = d.num ?? '';
  const font = "font-family='Arial Black, Arial, Helvetica, sans-serif' font-weight='900'";
  // Paneles del LC26 (src/lib/render/livery-projection.ts → F1_PROJECTION.panels)
  return `<svg xmlns='http://www.w3.org/2000/svg' width='2048' height='2048' viewBox='0 0 2048 2048'>
  <rect width='2048' height='2048' fill='${c1}'/>
  <!-- Arriba (trompa a la derecha): franja central y número en la tapa del motor -->
  <rect x='0' y='330' width='2048' height='108' fill='${c2}'/>
  <text x='640' y='440' ${font} font-size='230' fill='${t1}' stroke='${c2}' stroke-width='10' text-anchor='middle' paint-order='stroke'>${esc(num)}</text>
  <text x='1640' y='405' ${font} font-size='64' fill='${t2}' text-anchor='middle'>CM'S F1</text>
  <!-- Costado izquierdo (trompa a la izquierda) -->
  <rect x='0' y='1068' width='2048' height='180' fill='${c2}'/>
  <text x='1000' y='1030' ${font} font-size='190' fill='${t1}' text-anchor='middle'>${esc(num)}</text>
  <text x='1000' y='1185' ${font} font-size='70' fill='${t2}' text-anchor='middle'>${esc(d.team.toUpperCase())}</text>
  <!-- Costado derecho (trompa a la derecha) -->
  <rect x='0' y='1548' width='2048' height='180' fill='${c2}'/>
  <text x='1048' y='1510' ${font} font-size='190' fill='${t1}' text-anchor='middle'>${esc(num)}</text>
  <text x='1048' y='1665' ${font} font-size='70' fill='${t2}' text-anchor='middle'>${esc(d.team.toUpperCase())}</text>
  <!-- Cola: número; trompa: color del equipo; laterales del alerón: segundo color -->
  <rect x='0' y='1948' width='1024' height='100' fill='${c2}'/>
  <text x='512' y='1900' ${font} font-size='150' fill='${t1}' text-anchor='middle'>${esc(num)}</text>
  <rect x='1536' y='1728' width='512' height='320' fill='${c2}'/>
  <text x='1792' y='1830' ${font} font-size='60' fill='${t2}' text-anchor='middle'>${esc(num)}</text>
  <text x='1792' y='1990' ${font} font-size='60' fill='${t2}' text-anchor='middle'>${esc(num)}</text>
</svg>`;
}

(async () => {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const skins = [];
  try {
  const page = await browser.newPage({ viewport: { width: 2048, height: 2048 }, deviceScaleFactor: 1 });
  for (const d of drivers) {
    const id = `cmsf1-${slugify(d.driver)}-${d.num ?? 'x'}`;
    const dir = path.join(OUT, 'skins', id);
    fs.mkdirSync(dir, { recursive: true });
    await page.setContent(`<html><body style='margin:0'>${svg(d)}</body></html>`);
    await page.screenshot({ path: path.join(dir, 'atlas.png'), clip: { x: 0, y: 0, width: 2048, height: 2048 } });
    skins.push({ car: 'lc26', id, name: `${d.driver} #${d.num ?? ''} · ${d.team}`.slice(0, 80), swatch: [paint(d.c1), paint(d.c2 || d.c1)], atlas: 'atlas.png' });
  }
  } finally { await browser.close(); } // aunque falle una pintura, el navegador se cierra
  const mod = {
    format: 1, id: 'cmsf1.temporada', name: "CM'S F1 — pinturas de la temporada", version: new Date().toISOString().slice(0, 10).replace(/-/g, '.'),
    description: "Las pinturas de los 20 pilotos de la liga CM'S F1 en el LC26 Prototype: colores de cada equipo, número y nombre.",
    credit: { author: "CM'S F1", license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' },
    skins,
  };
  fs.writeFileSync(path.join(OUT, 'mod.json'), JSON.stringify(mod, null, 2));
  fs.writeFileSync(path.join(OUT, 'README.md'), `# CM'S F1 para Libre Corsa\n\nPinturas de los pilotos de la liga CM'S F1 para el LC26 Prototype.\nImportá este .zip en el panel **Mods** de la app de escritorio de Libre Corsa (o dejá la carpeta en Documents/LibreCorsa/mods/).\n`);
  console.log('pinturas:', skins.length);
})();
