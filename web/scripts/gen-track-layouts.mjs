// Genera src/lib/trackLayouts.js a partir de los trazados abiertos de bacinger/f1-circuits (licencia MIT).
// Uso:  node scripts/gen-track-layouts.mjs [ruta/al/f1-circuits.geojson]
//   (sin argumento, lo baja de https://raw.githubusercontent.com/bacinger/f1-circuits/master/f1-circuits.geojson)
// Guarda cada trazado como una lista corta de puntos (0..1000); el mapa los suaviza al dibujarlos.
import { readFileSync, writeFileSync } from 'node:fs';

const SRC = 'https://raw.githubusercontent.com/bacinger/f1-circuits/master/f1-circuits.geojson';

// slug del circuito en CM'S F1 → id del trazado abierto
const MAP = {
  sakhir: 'bh-2002', jeddah: 'sa-2021', 'jeddah-corniche': 'sa-2021', 'albert-park': 'au-1953', suzuka: 'jp-1962',
  shanghai: 'cn-2004', 'miami-autodrome': 'us-2022', imola: 'it-1953', montecarlo: 'mc-1929',
  'gilles-villeneuve': 'ca-1978', montreal: 'ca-1978', 'red-bull-ring': 'at-1969', 'spa-francorchamps': 'be-1925',
  monza: 'it-1922', interlagos: 'br-1940', 'autodromo-oscar-y-juan-galvez': 'ar-1952', 'oscar-y-juan-galvez': 'ar-1952',
  'barcelona-catalunya': 'es-1991', barcelona: 'es-1991', silverstone: 'gb-1948', zandvoort: 'nl-1948',
  austin: 'us-2012', portimao: 'pt-2008', 'paul-ricard': 'fr-1969', hungaroring: 'hu-1986', hockenheim: 'de-1932',
  baku: 'az-2016', 'marina-bay': 'sg-2008', 'hermanos-rodriguez': 'mx-1962', 'yas-marina': 'ae-2009',
};

const geo = JSON.parse(process.argv[2] ? readFileSync(process.argv[2], 'utf8') : await (await fetch(SRC)).text());
const byId = Object.fromEntries(geo.features.map((f) => [f.properties.id, f]));

function norm(coords) {
  let pts = coords.map(([lon, lat]) => [lon, lat]);
  const [a, b] = [pts[0], pts[pts.length - 1]];
  if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9) pts = pts.slice(0, -1); // cerrado: se saca el punto repetido
  const lat0 = (pts.reduce((s, p) => s + p[1], 0) / pts.length) * Math.PI / 180;
  let xy = pts.map(([lon, lat]) => [lon * Math.cos(lat0), -lat]);
  // Si es más alto que ancho, se gira 90° (sin espejar) para aprovechar el mapa apaisado
  const spanX = Math.max(...xy.map((p) => p[0])) - Math.min(...xy.map((p) => p[0]));
  const spanY = Math.max(...xy.map((p) => p[1])) - Math.min(...xy.map((p) => p[1]));
  if (spanY > spanX * 1.1) { const mx = Math.max(...xy.map((p) => p[0])); xy = xy.map(([x, y]) => [y, mx - x]); }
  const xs = xy.map((p) => p[0]), ys = xy.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const k = 920 / Math.max(maxX - minX, maxY - minY);
  const w = (maxX - minX) * k, h = (maxY - minY) * k;
  const out = xy.map(([x, y]) => [Math.round((x - minX) * k + 40), Math.round((y - minY) * k + 40)]);
  return { pts: out, vb: `0 0 ${Math.round(w + 80)} ${Math.round(h + 80)}` };
}

const cache = {};
const lines = [];
for (const [slug, id] of Object.entries(MAP)) {
  const f = byId[id];
  if (!f) { console.warn('Falta', id); continue; }
  cache[id] ??= norm(f.geometry.coordinates);
  const { pts, vb } = cache[id];
  lines.push(`  '${slug}': { vb: '${vb}', pts: '${pts.map((p) => p.join(',')).join(' ')}' },`);
}
writeFileSync(new URL('../src/lib/trackLayouts.js', import.meta.url),
`// GENERADO por scripts/gen-track-layouts.mjs — no editar a mano.
// Trazados de referencia (OpenStreetMap vía bacinger/f1-circuits, MIT). Sirven mientras el circuito no tenga
// su propio SVG cargado en Panel → Circuitos: si lo tiene, el mapa usa el de la base de datos.
export const TRACK_LAYOUTS = {
${lines.join('\n')}
};
`);
console.log('Circuitos con trazado:', lines.length);
