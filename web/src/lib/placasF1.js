// Placas «estilo F1» (Panel → Placas): las mismas composiciones que usan las cuentas de la Fórmula 1 en redes, dibujadas
// desde cero en un canvas con los pilotos, logos y colores de la liga. Todas miden 1080 × 1350 (el ganador de TV, 1080 × 1800; la miniatura de YouTube, 1920 × 1080).
import { block, bright, contain, ink, loadImage, lum, rgb, rgba } from './placas';
import { ES_MAS, PLACAS_MAS, dibujosMas } from './placasF1mas';

const W0 = 1080, H = 1350, DARK = '#15151e', RED = '#e10600', LIME = '#d9f94a';
const BLACK = "'F1 Display'", REG = "'F1'", NUM = "'F1 Pos'", WIDE = "'F1 Ancha'", SCRIPT = "'Mr Dafoe'";
// Franjas de «Breaking news» (x y de cada esquina)
const BREAKING = [
  '215 0 315 0 0 315 0 215', '325 0 425 0 275 150 180 150', '475 83 545 83 480 150 410 150', '554 83 619 83 554 150 489 150',
  '707 34 733 34 617 150 591 150', '737 34 763 34 647 150 621 150', '795 0 844 0 811 34 762 34', '851 0 898 0 867 34 818 34',
  '998 0 1080 0 1080 19 948 150 848 150', '1080 31 1080 124 1055 150 961 150', '82 1140 131 1140 105 1161 56 1161', '138 1140 187 1140 161 1161 112 1161',
  '4 1226 50 1226 0 1276 0 1230', '125 1226 152 1226 26 1350 0 1350 0 1349', '156 1226 181 1226 55 1350 30 1350', '344 1140 394 1140 184 1350 134 1350',
  '400 1140 447 1140 237 1350 190 1350', '331 1320 381 1320 351 1350 301 1350', '388 1320 434 1320 404 1350 358 1350', '1080 678 1080 749 505 1320 434 1320',
  '1080 761 1080 823 579 1320 517 1320', '1080 909 1080 958 822 1215 773 1215', '1080 964 1080 1011 875 1215 828 1215', '875 1215 910 1215 776 1350 741 1350',
  '914 1215 947 1215 813 1350 780 1350', '1080 1303 1080 1338 1068 1350 1033 1350', '1080 1343 1080 1350 1073 1350',
];
const R_ALT = 'M793 0 581 279C616 284 646 293 673 308C700 323 722 340 740 362C757 382 770 406 780 432C788 459 793 486 793 513C793 542 788 571 776 600C766 629 749 654 728 676C706 698 679 716 646 730C613 743 576 750 533 750H20V520H525V486H182C132 486 92 470 64 440C34 408 20 371 20 327V0H280V284L485 0Z';
// Letras cuadradas del renglón verde de la miniatura (dibujo propio): trazos en una grilla de 4 × 6
const TECH = {
  A: '0 6 0 2 2 0 4 2 4 6|0 4 4 4', B: '0 0 3 0 4 1 4 2 3 3 0 3|3 3 4 4 4 5 3 6 0 6 0 0', C: '4 1 3 0 1 0 0 1 0 5 1 6 3 6 4 5', D: '0 0 3 0 4 1 4 5 3 6 0 6 0 0', E: '4 0 0 0 0 6 4 6|0 3 3 3', F: '4 0 0 0 0 6|0 3 3 3',
  G: '4 1.5 4 1 3 0 1 0 0 1 0 5 1 6 3 6 4 5 4 3 2 3', H: '0 0 0 6|4 0 4 6|0 3 4 3', I: '0 0 4 0|2 0 2 6|0 6 4 6', J: '4 0 4 5 3 6 1 6 0 5 0 4', K: '0 0 0 6|4 0 4 1 2 3 0 3|2 3 4 5 4 6', L: '0 0 0 6 4 6', M: '0 6 0 0 2 2 4 0 4 6', N: '0 6 0 0|0 1 4 5|4 0 4 6',
  O: '1 0 3 0 4 1 4 5 3 6 1 6 0 5 0 1 1 0 3 0', P: '0 6 0 0 3 0 4 1 4 2.5 3 3.5 0 3.5', Q: '1 0 3 0 4 1 4 5 3 6 1 6 0 5 0 1 1 0 3 0|2 4 4 6', R: '0 6 0 0 3 0 4 1 4 2.5 3 3.5 0 3.5|2 3.5 4 5.2 4 6', S: '4 1 3 0 1 0 0 1 0 2 1 3 3 3 4 4 4 5 3 6 1 6 0 5', T: '0 0 4 0|2 0 2 6', U: '0 0 0 5 1 6 3 6 4 5 4 0',
  V: '0 0 0 4 2 6 4 4 4 0', W: '0 0 0 6 2 4 4 6 4 0', X: '0 0 0 1 4 5 4 6|4 0 4 1 0 5 0 6', Y: '0 0 0 1 2 3 4 1 4 0|2 3 2 6', Z: '0 0 4 0 4 1 0 5 0 6 4 6', 0: '1 0 3 0 4 1 4 5 3 6 1 6 0 5 0 1 1 0 3 0|2 2.6 2 3.4', 1: '0 1 1 1 2 0 2 6|0 6 4 6', 2: '0 1 1 0 3 0 4 1 4 2 0 5 0 6 4 6', 3: '0 0 4 0 4 1 2.5 2.5 3 2.5 4 3.5 4 5 3 6 1 6 0 5',
  4: '3 6 3 0 0 3 0 4 4 4', 5: '4 0 0 0 0 2.5 3 2.5 4 3.5 4 5 3 6 0 6', 6: '4 0 2 0 0 2 0 5 1 6 3 6 4 5 4 3.5 3 2.5 0 2.5', 7: '0 0 4 0 4 1 1.5 3.5 1.5 6', 8: '1 0 3 0 4 1 4 2 3 3 1 3 0 2 0 1 1 0|1 3 0 4 0 5 1 6 3 6 4 5 4 4 3 3', 9: '0 6 2 6 4 4 4 1 3 0 1 0 0 1 0 2.5 1 3.5 4 3.5',
  '-': '0.5 3 3.5 3', '/': '0 6 4 0', '.': '2 6 2 5.9', "'": '2 0 2 1.2', ':': '2 1.8 2 1.9|2 4.8 2 4.9', '\u0301': '2 -1.3 3 -2.3', '\u0303': '0.5 -1.5 1.3 -2 2.7 -1.4 3.5 -1.9', '\u0308': '1 -1.6 1 -1.7|3 -1.6 3 -1.7',
};
const GP = ['round', 'Fecha', ''], EV = ['event', 'Gran Premio', ''];
const ROWS = (help) => ['rows', help, '', 'rows'];
const ONBOARD = [['l1', 'Renglón de arriba (vacío: automático)', ''], ['l2', 'Renglón de abajo (vacío: automático)', ''], EV];

/** people: cuántos pilotos con retrato; auto: con qué datos se completa; photo: acepta foto de fondo; w y h: medida si no es 1080 × 1350; both: se arrastran por separado la foto y el piloto */
export const PLACAS_F1 = {
  breaking: { name: 'Breaking news', people: 1, optional: true, photo: true, light: true, fields: [['title', 'Arriba', 'Breaking'], ['l1', 'Renglón fuerte', 'TyC Diablo'], ['l2', 'Renglón fino', 'renueva con Inferno Diablo']] },
  winner: { name: 'Ganador', people: 1, auto: 'winner', fields: [['title', 'Palabra', 'Winner'], GP, EV] },
  tvwinner: { name: 'Ganador (gráfico de TV)', people: 1, auto: 'winner', h: 1800, fields: [['title', 'Arriba', 'Race\nWinner', 'area']] },
  pole: { name: 'Pole position', people: 1, auto: 'pole', fields: [['title', 'Palabra', 'Pole'], GP, EV] },
  dotd: { name: 'Piloto del día · tapa', people: 1, auto: 'dotd', photo: true, fields: [['title', 'Título', 'Driver\nof the\nday', 'area'], EV] },
  votes: { name: 'Piloto del día · votos', people: 0, auto: 'votes', fields: [['title', 'Título', 'Driver\nof the\nday', 'area'], EV, ROWS('Piloto | porcentaje')] },
  dnf: { name: 'DNF / abandono', people: 1, fields: [['title', 'Palabra', 'DNF'], ['sub', 'Abajo', 'Did not finish'], EV, ['ses', 'Sesión', 'Carrera']] },
  standings: { name: 'Campeonato de pilotos', people: 0, auto: 'standings', fields: [['title', 'Título', 'Driver standings'], ['foot', 'Pie', ''], ROWS('Piloto | puntos | cambio (+1, -2)')] },
  teams: { name: 'Campeonato de constructores', people: 0, auto: 'teams', fields: [['title', 'Título', 'Team standings'], ['foot', 'Pie', ''], ROWS('Equipo | puntos')] },
  grid: { name: 'La grilla', people: 0, auto: 'grid', fields: [['title', 'Al costado', 'The grid'], GP, EV, ROWS('Pilotos en orden (de a 10 por placa)')] },
  results: { name: 'Resultado: podio y puntos', people: 0, auto: 'results', fields: [GP, EV, ROWS('Piloto | puntos (los 10 primeros)')] },
  fastest: { name: 'Los tres más rápidos', people: 0, auto: 'top3', fields: [['title', 'Título', 'Fastest'], ['sub', 'Sesión', 'Free practice 1'], ROWS('Los tres primeros')] },
  classification: { name: 'Clasificación de una sesión', people: 0, auto: 'classification', fields: [EV, ['sub', 'Sesión', 'Practice 1 - Classification'], ['c1', 'Columna 1', 'Diferencia'], ['c2', 'Columna 2', 'Vueltas'], ROWS('Piloto | tiempo | vueltas')] },
  onboard: { name: 'Miniatura de YouTube: onboard de la pole, con piloto', people: 1, auto: 'pole', w: 1920, h: 1080, photo: true, both: true, track: true, fields: ONBOARD },
  onboard0: { name: 'Miniatura de YouTube: onboard de la pole, sin piloto', people: 1, auto: 'pole', w: 1920, h: 1080, photo: true, noFace: true, track: true, fields: ONBOARD },
  leader: { name: 'Líder del campeonato', people: 1, auto: 'leader', fields: [['over', 'Arriba', 'Championship'], ['title', 'Palabra', 'Leader'], ['sub', 'Abajo', 'For the first time']] },
  fight: { name: 'La pelea por el puesto', people: 1, auto: 'fight', photo: true, fields: [['over', 'Arriba', ''], ['title', 'Título', 'Fight for P2'], ['from', 'Desde el puesto', '2'], ROWS('Piloto | puntos | cambio')] },
  frontrow: { name: 'Primera fila', people: 2, auto: 'frontrow', fields: [['over', 'En el medio', 'All to drive for'], GP, EV, ['title', 'Título', 'Front\nrow', 'area']] },
  h2h: { name: 'Mano a mano', people: 2, auto: 'h2h', fields: [['a', 'Número izquierda', '302'], ['b', 'Número derecha', '236'], ['unit', 'Qué es', 'Points'], ['gap', 'En el medio', '66'], ['gapl', 'Debajo', 'Point\ngap', 'area']] },
  quotes: { name: 'Dos frases', people: 2, fields: [['a', 'Frase del primero', 'There was a big gap, so I went for it', 'area'], ['b', 'Frase del segundo', "I didn't see him at the apex", 'area']] },
  keystats: { name: 'Tres datos', people: 1, auto: 'keystats', fields: [['rows', 'Número | qué es (tres renglones)', '320 | Points\n84 | Points lead\n183 | Points remaining', 'area']] },
  lastfive: { name: 'Los últimos cinco ganadores', people: 1, auto: 'lastfive', fields: [['title', 'Título', 'Last five winners', 'area'], ROWS('Piloto | carrera o año')] },
  milestone: { name: 'Hito', people: 1, fields: [['big', 'Número', '50'], ['title', 'Qué es', 'Career pole positions', 'area']] },
  points: { name: 'Sumó puntos', people: 1, fields: [['title', 'Palabra que se repite', 'Points'], GP, EV] },
  power: { name: 'Power rankings', people: 0, auto: 'power', fields: [['title', 'Título', 'Power\nrankings', 'area'], EV, ROWS('Piloto | puntaje (hasta 11)')] },
  pitstop: { name: 'Paradas más rápidas', people: 0, auto: 'pitstop', fields: [['title', 'Título', 'Fastest pit stop award'], GP, EV, ROWS('Piloto | segundos'), ['best', 'La mejor de la temporada (piloto | segundos, opcional)', '']] },
  speed: { name: 'Speed master', people: 1, fields: [['title', 'Título', 'Speed\nmaster', 'area'], GP, EV, ['big', 'Velocidad', '363'], ['unit', 'Unidad', 'km/h']] },
  startfinish: { name: 'De dónde salió y dónde llegó', people: 1, auto: 'startfinish', fields: [['a', 'Izquierda', 'P22'], ['al', 'Debajo', 'Start'], ['b', 'Derecha', 'P10'], ['bl', 'Debajo', 'Finish']] },
  statement: { name: 'Frase corta', people: 1, photo: true, fields: [['a', 'En blanco', 'Ascari'], ['b', 'En dorado', 'has his heir']] },
  radio: { name: 'Radio de equipo', people: 1, noFace: true, fields: [['title', 'Debajo del nombre', 'Radio'], ['quote', 'Mensaje', "The car feels alive now. Let's go and get them.", 'area']] },
  tyres: { name: 'Neumáticos del finde', people: 0, auto: 'tyres', fields: [EV, ['dates', 'Fecha', ''], ['title', 'Título', 'Tyre compounds'], ['circuit', 'Circuito', ''], ['h', 'Duro', ''], ['m', 'Medio', ''], ['s', 'Blando', ''], ['unit', 'Qué son esos números', 'Vueltas']] },
  calendar: { name: 'Calendario de la temporada', people: 0, auto: 'calendar', fields: [['title', 'Abajo', 'Season 4'], ['rows', 'Fecha | Gran Premio | circuito | sprint', '', 'area']] },
  article: { name: 'Nota / entrevista', people: 2, optional: true, photo: true, fields: [['tag', 'Etiqueta', 'Article'], ['title', 'Título', 'I would love to race more with Real', 'area'], ['who', 'Quién (vacío: el primero)', ''], ['sub', 'Debajo', '']] },
  poster: { name: 'Póster de la carrera', people: 0, auto: 'poster', photo: true, track: true, fields: [GP, ['event', 'Gran Premio', ''], ['circuit', 'Circuito', ''], ['sub', 'Abajo', '']] },
  champion: { name: 'Campeón del mundo', people: 1, auto: 'leader', fields: [['title', 'Dorado', 'World'], ['t2', 'Plateado', 'Champion'], ['sub', 'Abajo', 'Season 4']] },
  notice: { name: 'Documento de los comisarios', people: 1, noFace: true, fields: [EV, ['dates', 'Fechas', ''], ['doc', 'Documento N.°', '1'], ['time', 'Hora', ''], ['ses', 'Sesión', 'Carrera'], ['fact', 'Hecho', 'El auto salió de la pista en la curva 6 sin una razón justificada.', 'area'], ['rule', 'Infracción', 'Artículo del reglamento deportivo de la liga.', 'area'], ['decision', 'Decisión', '5 segundos de sanción.', 'area'], ['reason', 'Motivo', 'Los comisarios revisaron los datos de cronometraje y las imágenes.', 'area'], ['sign', 'Firman (uno por renglón)', 'Los comisarios', 'area']] },
  number: { name: 'Número del piloto', people: 1, noFace: true, fields: [['big', 'Número (vacío: el del piloto)', '']] },
  ...PLACAS_MAS,
};

// Las originales están en inglés: con el idioma en español se traducen los textos de fábrica y lo que va fijo en el dibujo
const ES = { 'Winner': 'Ganador', 'Race\nWinner': 'Ganador de\nla carrera', 'Pole': 'Pole', 'Driver\nof the\nday': 'Piloto\ndel\ndía', 'Did not finish': 'Abandono', 'Driver standings': 'Campeonato de pilotos', 'Team standings': 'Constructores', 'The grid': 'La grilla', 'Fastest': 'Más rápidos', 'Free practice 1': 'Práctica 1', 'Practice 1 - Classification': 'Práctica 1 - Clasificación', 'Championship': 'Campeonato', 'Leader': 'Líder', 'For the first time': 'Por primera vez', 'Fight for P2': 'Pelea por el 2°', 'All to drive for': 'Todo por ganar', 'Front\nrow': 'Primera\nfila', 'Points': 'Puntos', 'Point\ngap': 'Puntos de\ndiferencia', 'Last five winners': 'Últimos cinco ganadores', 'Career pole positions': 'Poles en su carrera', 'Power\nrankings': 'Power\nranking', 'Fastest pit stop award': 'Parada más rápida', 'Speed\nmaster': 'El más\nveloz', 'Start': 'Largó', 'Finish': 'Llegó', 'Tyre compounds': 'Neumáticos', 'Article': 'Nota', 'World': 'Campeón', 'Champion': 'del mundo', 'Season 4': 'Temporada 4', 'I would love to race more with Real': 'Me encantaría correr más con Real', 'There was a big gap, so I went for it': 'Había un hueco enorme y me tiré', "I didn't see him at the apex": 'No lo vi en el vértice', "The car feels alive now. Let's go and get them.": 'El auto está vivo. Vamos a buscarlos.', '320 | Points\n84 | Points lead\n183 | Points remaining': '320 | Puntos\n84 | De ventaja\n183 | En juego', 'Breaking': 'Último momento', Round: 'Fecha', 'Grand Prix': 'Gran Premio', Driver: 'Piloto', Team: 'Equipo', 'Ascari': 'Ascari', 'has his heir': 'tiene heredero', 'Season\nbest': 'Mejor del\naño', Dry: 'Seco', Hard: 'Duro', Medium: 'Medio', Soft: 'Blando', 'Wet weather options': 'Con lluvia', Intermediate: 'Intermedio', 'Full wet': 'Lluvia', 'Sprint race': 'Carrera sprint', ...ES_MAS };
export const defaultsF1 = (type, lang) => Object.fromEntries(PLACAS_F1[type].fields.map(([k, , v]) => [k, lang === 'es' ? ES[v] ?? v : v]));

/** Las fotos que se pueden cargar de cada piloto */
export const SHOTS = { cuerpo: 'Cuerpo completo', cabeza: 'Sólo cabeza', izquierda: 'De costado, mirando a la izquierda', derecha: 'De costado, mirando a la derecha', brazos: 'Brazos cruzados (grilla de largada)' };
// Qué foto va en cada lugar: la ideal y, si falta, la que mejor la reemplaza (de costado con la otra dada vuelta, como último recurso)
export const FRAMES = { entero: 'Cuerpo entero', rodillas: 'Hasta las rodillas', cintura: 'De la cintura para arriba', pecho: 'Del pecho para arriba' };
const PART = { entero: 1, rodillas: 0.74, cintura: 0.53, pecho: 0.36 };
/** Escala para que esa parte del cuerpo ocupe `hh` de alto. Por el ancho de la foto se estima cuánto mide el cuerpo entero (la foto puede venir ya cortada) */
const framed = (g, f, hh) => { if (!PART[f]) return null; const full = Math.max(g.height, g.width / 0.42); return hh / Math.min(g.height, full * PART[f]); };
const ORDER = {
  cabeza: ['cabeza', 'cuerpo', 'brazos', 'derecha', 'izquierda'], cuerpo: ['cuerpo', 'brazos', 'derecha', 'izquierda', 'cabeza'],
  izquierda: ['izquierda', 'cuerpo', 'brazos', '-derecha', 'cabeza'], derecha: ['derecha', 'cuerpo', 'brazos', '-izquierda', 'cabeza'],
  brazos: ['brazos'],
};
function shot(p, want) {
  const ph = p?.photos ?? {}, own = p?.pose && ph[p.pose] ? [p.pose] : [];
  for (const k of [...own, ...ORDER[want]]) { const kind = k.replace('-', ''); if (ph[kind]) return { url: ph[kind], kind, flip: k[0] === '-' }; }
  return null;
}

let fonts = null;
const loadFonts = () => (fonts ??= (async () => {
  try { const f = new FontFace('F1 Ancha', "url('/fonts/hud/Formula1-Wide.woff2')"); document.fonts.add(await f.load()); } catch { /* va la común */ }
  await Promise.all([`900 60px ${BLACK}`, `700 60px ${BLACK}`, `400 40px ${REG}`, `700 40px ${REG}`, `40px ${NUM}`, `40px ${SCRIPT}`].map((x) => document.fonts.load(x).catch(() => {})));
})());

/** ¿Va texto oscuro encima? Como en la original: sí en los colores muy claros (turquesa, verde flúo), no en el naranja ni el rojo */
const light = (hex) => { const [r, g, b] = rgb(hex).map((v) => { const q = v / 255; return q <= 0.03928 ? q / 12.92 : ((q + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.5; };
/** El escudo sin los márgenes transparentes, para que quede del tamaño y pegado al borde que corresponde */
const trims = new WeakMap();
const trimmed = (g) => {
  if (trims.has(g)) return trims.get(g);
  const t = document.createElement('canvas'), w = g.width, h = g.height; t.width = w; t.height = h; const q = t.getContext('2d', { willReadFrequently: true }); q.drawImage(g, 0, 0);
  let out = g;
  try { const a = q.getImageData(0, 0, w, h).data; let x0 = w, y0 = h, x1 = -1, y1 = -1; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (a[(y * w + x) * 4 + 3] > 12) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } if (x1 >= x0) { out = document.createElement('canvas'); out.width = x1 - x0 + 1; out.height = y1 - y0 + 1; out.getContext('2d').drawImage(g, -x0, -y0); } } catch { /* imagen de otro sitio: va entera */ }
  trims.set(g, out); return out;
};
const mix = (a, b, k) => { const A = rgb(a), B = rgb(b); return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * k).toString(16).padStart(2, '0')).join(''); };
const deep = (c, k = 0.45) => mix(c, '#05050a', k);
const names = (n) => { const w = String(n ?? '').trim().split(/\s+/); return w.length > 1 && !w.at(-1).includes('.') ? [w.slice(0, -1).join(' '), w.at(-1)] : ['', w.join(' ')]; };
/** El color del equipo para fondos: el negro y los grises muy oscuros se aclaran para que se vea la forma */
const teamBg = (c) => (Math.max(...rgb(c)) < 60 ? '#3a3a46' : c);

/** Borra un fondo liso desde los bordes hacia adentro (lo del mismo color encerrado en el dibujo no se toca). D = ImageData; false si el fondo no es liso */
export function wipe(D, corners, tol = 26) {
  const p = D.data, w = D.width, h = D.height, cs = corners.map(([x, y]) => (y * w + x) * 4), b = [p[cs[0]], p[cs[0] + 1], p[cs[0] + 2]];
  const far = (i) => Math.max(Math.abs(p[i] - b[0]), Math.abs(p[i + 1] - b[1]), Math.abs(p[i + 2] - b[2]));
  if (!cs.every((i) => p[i + 3] > 240 && far(i) < tol)) return false;
  const seen = new Uint8Array(w * h), st = []; for (let x = 0; x < w; x++) st.push(x, (h - 1) * w + x); for (let y = 0; y < h; y++) st.push(y * w, y * w + w - 1);
  while (st.length) { const n = st.pop(); if (seen[n]) continue; seen[n] = 1; const v = far(n * 4); if (v > tol + 34) continue; p[n * 4 + 3] = v < tol ? 0 : Math.round(((v - tol) / 34) * 255); const x = n % w; if (x > 0) st.push(n - 1); if (x < w - 1) st.push(n + 1); if (n >= w) st.push(n - w); if (n < w * (h - 1)) st.push(n + w); }
  return true;
}

// Muchos logos vienen con un recuadro de color liso detrás: se le saca (se cachea por logo)
const boxes = new Map();
function noBox(key, img) {
  if (boxes.has(key)) return boxes.get(key);
  let out = img;
  try {
    const k = Math.min(1, 500 / img.width), t = document.createElement('canvas'), w = (t.width = Math.round(img.width * k)), h = (t.height = Math.round(img.height * k)), q = t.getContext('2d'); q.drawImage(img, 0, 0, w, h);
    const D = q.getImageData(0, 0, w, h), p = D.data, at = (x, y) => (y * w + x) * 4;
    if (wipe(D, [[2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3]])) { q.putImageData(D, 0, 0); out = t; }
    // y se recorta el aire transparente, para que todos los logos se vean del mismo tamaño
    let x0 = w, x1 = -1, y0 = h, y1 = -1; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (p[at(x, y) + 3] > 30) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 > x0 && y1 > y0) { q.putImageData(D, 0, 0); const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1; o.getContext('2d').drawImage(t, -x0, -y0); out = o; }
  } catch { /* se usa como viene */ }
  boxes.set(key, out); return out;
}

/**
 * d = { type, f, people: [{ name, num, team, color, color2, logo, photos: { cuerpo, cabeza, izquierda, derecha }, pose, zoom, dx, dy }], rows: [{ name, num, team, color, logo, photos, v, x }], photo, zoom, dx, dy, track, color, page }
 */
export async function drawPlacaF1(cv, d) {
  const spec = PLACAS_F1[d.type] ?? { people: 1 }, W = spec.w ?? W0, h = spec.h ?? H, f = d.f ?? {};
  await loadFonts();
  const pp = (d.people ?? []).slice(0, Math.max(spec.people, 0)), rows = d.rows ?? [], rows2 = d.rows2 ?? [];
  const im = new Map();
  const want = [d.photo, ...(spec.photos ? d.photos ?? [] : []), ...(spec.assets ?? []), ...rows2.map((p) => p.logo), '/logo-cmsf1.webp', d.best?.logo, ...pp.filter(Boolean).flatMap((p) => [p.logo, ...Object.values(p.photos ?? {})]), ...rows.flatMap((p, i) => [p.logo, shot(p, 'cabeza')?.url, i < 3 ? shot(p, 'cuerpo')?.url : null])].filter(Boolean);
  await Promise.all([...new Set(want)].map(async (s) => im.set(s, await loadImage(s))));
  for (const p of [...pp, ...rows, ...rows2, d.best]) if (p?.logo && im.get(p.logo)) im.set(p.logo, noBox(p.logo, im.get(p.logo)));
  const off = document.createElement('canvas'); off.width = W; off.height = h;
  const c = off.getContext('2d');
  const logo = im.get('/logo-cmsf1.webp'), photo = im.get(d.photo);
  const p0 = pp[0], p1 = pp[1], col = teamBg(d.color || p0?.color || '#e10600'), acc = bright(d.color || p0?.color || '#e10600');
  const ev = f.event ?? '', tr = (t) => (d.lang === 'es' ? ES[t] ?? t : t), round = !f.round ? '' : /^\d+$/.test(f.round) ? `${tr('Round')} ${String(f.round).padStart(2, '0')}` : f.round, gp = !ev ? '' : d.lang === 'es' ? `Gran Premio de ${ev}` : `${ev} Grand Prix`;

  // ── Herramientas
  const fill = (s) => { c.fillStyle = s; };
  const rect = (x, y, w, hh, s) => { fill(s); c.fillRect(x, y, w, hh); };
  const poly = (pts, s) => { fill(s); c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.fill(); };
  const lin = (x0, y0, x1, y1, ...st) => { const g = c.createLinearGradient(x0, y0, x1, y1); st.forEach(([o, s]) => g.addColorStop(o, s)); return g; };
  const rad = (x, y, r, ...st) => { const g = c.createRadialGradient(x, y, 0, x, y, r); st.forEach(([o, s]) => g.addColorStop(o, s)); return g; };
  const T = (t, o) => block(c, t, { font: BLACK, upper: true, min: 14, ...o });
  // Un renglón a lo ancho: `w` es el máximo; `cap` achica; devuelve el ancho que ocupó
  const line = (t, x, y, size, { font = BLACK, weight = 900, color = '#fff', align = 'left', w = 1e4, up = true, sp = 0, shadow = 0, italic = false, stretch = false } = {}) => {
    const s = up ? String(t ?? '').toUpperCase() : String(t ?? ''); if (!s) return 0;
    let z = size; const set = () => { c.font = `${italic ? 'italic ' : ''}${weight} ${z}px ${font}`; };
    const len = () => c.measureText(s).width + sp * z * (s.length - 1);
    set(); let L = len(); if (L > w || stretch) { z = Math.min((z * w) / L, stretch ? size * (stretch === true ? 1.6 : stretch) : z); set(); L = len(); }
    const x0 = align === 'center' ? x - L / 2 : align === 'right' ? x - L : x;
    c.save(); c.fillStyle = color; c.textAlign = 'left'; c.textBaseline = 'alphabetic';
    if (shadow) { c.shadowColor = `rgba(0,0,0,${shadow})`; c.shadowBlur = 36; c.shadowOffsetY = 10; }
    if (sp) { let q = x0; for (const ch of s) { c.fillText(ch, q, y); q += c.measureText(ch).width + sp * z; } } else c.fillText(s, x0, y);
    c.restore(); return L;
  };
  // Título de «Breaking»: la R es la variante cuadrada de la tipografía (ss04), que un canvas no puede pedir; por eso va como dibujo
  const headline = (txt, x, y, size, w, color) => {
    const s = String(txt ?? '').toUpperCase(), parts = s.split(/(R)/).filter(Boolean); if (!s) return;
    c.save(); c.fillStyle = color; c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.font = `900 ${size}px ${BLACK}`;
    const wide = parts.map((q) => (q === 'R' ? 0.803 * size : c.measureText(q).width) + q.length * 0.03 * size), L = wide.reduce((m, v) => m + v, 0), z = Math.min(size, Math.floor((size * w) / L)), k = z / size;
    c.font = `900 ${z}px ${BLACK}`; if ('letterSpacing' in c) c.letterSpacing = `${0.03 * z}px`; let q = x - L * k;
    parts.forEach((p, i) => { if (p === 'R') { c.save(); c.translate(q, y); c.scale(z / 1000, -z / 1000); c.fill(new Path2D(R_ALT)); c.restore(); } else c.fillText(p, q, y); q += wide[i] * k; });
    c.restore();
  };
  const tinted = (img, color) => { const t = document.createElement('canvas'); t.width = img.width; t.height = img.height; const q = t.getContext('2d'); q.drawImage(img, 0, 0); q.globalCompositeOperation = 'source-in'; q.fillStyle = color; q.fillRect(0, 0, t.width, t.height); return t; };
  const mark = (x, y, w, color) => { color = d.accent || color; if (logo) { const hh = (w * logo.height) / logo.width; c.drawImage(color ? tinted(logo, color) : logo, x, y, w, hh); } };
  const teamLogo = (p, x, y, w, hh, a = 1) => { const g = im.get(p?.logo); if (g) { c.save(); c.globalAlpha *= a; contain(c, g, x, y, w, hh); c.restore(); } };
  const dots = (s, step = 20, r = 2.2, x0 = 0, y0 = 0, x1 = W, y1 = h) => { fill(s); for (let y = y0 + step / 2; y < y1; y += step) for (let x = x0 + step / 2; x < x1; x += step) { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); } };
  // Franja diagonal a 45°: pasa por (x, y) y tiene `t` de ancho
  const diag = (x, y, t, s, y0 = 0, y1 = h) => poly([[x + (y - y0), y0], [x + (y - y0) + t, y0], [x + (y - y1) + t, y1], [x + (y - y1), y1]], s);
  const stripes = (s = 'rgba(255,255,255,.035)') => { [[-250, 60], [-120, 130], [120, 40], [330, 150], [560, 60], [700, 130], [980, 70], [1160, 160], [1450, 60], [1620, 130]].forEach(([x, t]) => diag(x - 300, h, t, s)); };
  const clip = (x, y, w, hh, fn) => { c.save(); c.beginPath(); c.rect(x, y, w, hh); c.clip(); fn(); c.restore(); };
  const cover = (img, x, y, w, hh, o = {}) => clip(x, y, w, hh, () => { const k = Math.max(w / img.width, hh / img.height) * (o.zoom ?? 1); c.drawImage(img, x + (w - img.width * k) / 2 + (o.dx ?? 0) * w, y + ((hh - img.height * k) * (o.top ? 0 : 1)) / 2 + (o.dy ?? 0) * hh, img.width * k, img.height * k); });
  const cut = (hh, s = DARK, from = 0.6, end = 0.86) => { rect(0, h * from, W, h * (1 - from) + 1, lin(0, h * from, 0, h, [0, rgba(s, 0)], [Math.min(1, (end - from) / (1 - from)), s], [1, s])); };

  /**
   * Un piloto en la caja (x, y, w, h): su foto (PNG sin fondo) o, si no hay, dibujado con casco y buzo del equipo.
   * side: 'izquierda' / 'derecha' si ahí conviene que mire para ese lado. Si sólo hay foto de la cabeza, va sobre el buzo dibujado.
   */
  function person(p, x, y, w, hh, { head = false, side = 'cuerpo', frame = '', wide = 0 } = {}) {
    if (!p) return;
    const S = shot(p, head ? 'cabeza' : side), g = im.get(S?.url), z = p.zoom ?? 1, ox = (p.dx ?? 0) * w, oy = (p.dy ?? 0) * hh, bust = g && !head && S.kind === 'cabeza';
    if (g && !bust) {
      const k = (head ? (S.kind === 'cabeza' ? (hh * 1.02) / g.height : Math.max(hh / g.height, (w * (S.kind === 'cuerpo' || S.kind === 'brazos' ? 2.1 : 1.35)) / g.width)) : framed(g, p.frame || frame, hh) ?? Math.max(hh / g.height, (wide || w * 0.75) / g.width)) * z, vis = head ? 1 : 1 - (p.crop ?? 0);
      c.save(); c.translate(x + w / 2 + ox, y + oy + (head ? hh * 0.05 : 0)); if (S.flip) c.scale(-1, 1); c.drawImage(g, 0, 0, g.width, g.height * vis, (-g.width * k) / 2, 0, g.width * k, g.height * vis * k); c.restore(); return;
    }
    const k = (head ? Math.max(w / 44, hh / 48) : Math.max(hh / 125, (w * 0.8) / 100)) * z;
    c.save(); c.translate(x + w / 2 + ox, y + oy); c.scale(k, k); c.translate(-50, head ? -3 : 0);
    const a = teamBg(p.color ?? '#888888'), b = p.color2 && Math.abs(lum(p.color2) - lum(a)) > 40 ? p.color2 : ink(a) === '#ffffff' ? '#f2f2f5' : '#15151e';
    const suit = lum(a) > 60 ? mix(a, '#0b0b12', 0.86) : mix(a, '#0b0b12', 0.5);
    const P = (path, s) => { c.fillStyle = s; c.fill(new Path2D(path)); };
    if (bust) { const q = Math.min(47 / g.height, 40 / g.width); c.drawImage(g, 50 - (g.width * q) / 2, 47.5 - g.height * q, g.width * q, g.height * q); }
    // Buzo
    P('M50 40C43 40 41 42.5 34 45C22 48.5 14 52 11 62C7 76 5 96 4 126L96 126C95 96 93 76 89 62C86 52 78 48.5 66 45C59 42.5 57 40 50 40Z', lin(4, 0, 96, 0, [0, mix(suit, '#000000', 0.5)], [0.28, mix(suit, '#ffffff', 0.1)], [0.5, suit], [0.75, mix(suit, '#ffffff', 0.07)], [1, mix(suit, '#000000', 0.55)]));
    P('M34 45C22 48.5 14 52 11 62C10 66 9 71 8.2 77L21 80C21.5 68 24 60 36 54L41 43Z', a); P('M66 45C78 48.5 86 52 89 62C90 66 91 71 91.8 77L79 80C78.5 68 76 60 64 54L59 43Z', a);
    P('M36 54C24 60 21.5 68 21 80L22.4 80.3C23 69 25.5 62 37 56Z', b); P('M64 54C76 60 78.5 68 79 80L77.6 80.3C77 69 74.5 62 63 56Z', b);
    c.strokeStyle = 'rgba(0,0,0,.35)'; c.lineWidth = 0.7; c.stroke(new Path2D('M50 48L50 126M20 82C19 96 19 110 20 126M80 82C81 96 81 110 80 126'));
    P('M39 41C42 47 58 47 61 41L62.5 46.5C58 53 42 53 37.5 46.5Z', mix(suit, '#000000', 0.45)); P('M37.5 46.5C42 53 58 53 62.5 46.5L62.8 47.6C58 54.4 42 54.4 37.2 47.6Z', b);
    if (im.get(p.logo)) { contain(c, im.get(p.logo), 34, 88, 32, 13); contain(c, im.get(p.logo), 31, 60, 14, 9); }
    c.fillStyle = '#fff'; c.textAlign = 'center'; c.font = `9px ${NUM}`; if (p.num != null) c.fillText(String(p.num), 62, 68);
    if (bust) { c.restore(); return; }
    // Casco
    const hel = 'M33.5 28C32.5 13.5 40 6 50 6C60 6 67.5 13.5 66.5 28C66.3 34 64.5 40 61 42.5C54 45.5 46 45.5 39 42.5C35.5 40 33.7 34 33.5 28Z';
    c.save(); c.clip(new Path2D(hel)); rect(30, 4, 40, 44, a); P('M46.5 4L53.5 4L52.5 24L47.5 24Z', b); P('M32 33C40 38 60 38 68 33L68 38C60 43 40 43 32 38Z', b); P('M32 14L42 4L38 4L31 11Z M68 14L58 4L62 4L69 11Z', b);
    rect(30, 4, 40, 44, rad(43, 14, 34, [0, 'rgba(255,255,255,.38)'], [0.35, 'rgba(255,255,255,0)'], [0.6, 'rgba(0,0,0,0)'], [1, 'rgba(0,0,0,.6)'])); c.restore();
    P('M34.6 22.5C41 18.6 59 18.6 65.4 22.5C66 26 65.6 29 64.6 31.4C58 34.4 42 34.4 35.4 31.4C34.4 29 34 26 34.6 22.5Z', '#08080d');
    P('M36 23.4C42 20.2 58 20.2 64 23.4C64.4 26 64.2 28.4 63.4 30.4C57 33 43 33 36.6 30.4C35.8 28.4 35.6 26 36 23.4Z', lin(36, 20, 64, 34, [0, mix(a, '#ffffff', 0.35)], [0.3, '#232a3d'], [0.55, '#0d0f18'], [0.8, '#2b3247'], [1, mix(a, '#0b0b12', 0.4)]));
    P('M39 23.6C44 21.8 49 21.4 53 21.5L47 31.6C44 31.5 41 31 38.6 30.2Z', 'rgba(255,255,255,.13)');
    c.strokeStyle = 'rgba(0,0,0,.55)'; c.lineWidth = 0.8; c.stroke(new Path2D('M44 39.8L56 39.8M45.5 41.6L54.5 41.6'));
    c.restore();
  }
  const face = (p, x, y, w, hh) => clip(x, y, w, hh, () => person(p, x, y, w, hh, { head: true }));
  // Fila de tabla: puesto rojo, barra del equipo con logo, cabeza y nombre
  const bar = (r, x, y, w, hh, { logoW = 0.2, faceAt = 0.27, faceW = 0.105, nameAt = 0.4, size = 0.5, name = r.name, right = 24 } = {}) => {
    const a = teamBg(r.color); rect(x, y, w, hh, lin(x, 0, x + w, 0, [0, a], [0.45, a], [1, deep(a, 0.42)]));
    teamLogo(r, x + w * 0.035, y + hh * 0.14, w * logoW, hh * 0.72);
    if (!r.isTeam) face(r, x + w * faceAt, y, w * faceW, hh);
    const nx = r.isTeam ? 0.3 : nameAt; line(name, x + w * nx, y + hh * (0.5 + size * 0.36), hh * size, { color: ink(a), w: w * (1 - nx) - right });
  };
  const change = (v, x, y, s) => { const n = parseInt(v, 10); if (!n) { line('-', x, y, s, { align: 'center', font: REG, weight: 700 }); return; } fill(n > 0 ? '#1fd14b' : '#ff2a1f'); c.beginPath(); const q = s * 0.42, cy = y - s * 0.34; if (n > 0) { c.moveTo(x - q * 1.5, cy + q * 0.8); c.lineTo(x - q * 0.65, cy - q * 0.8); c.lineTo(x + q * 0.2, cy + q * 0.8); } else { c.moveTo(x - q * 1.5, cy - q * 0.8); c.lineTo(x - q * 0.65, cy + q * 0.8); c.lineTo(x + q * 0.2, cy - q * 0.8); } c.fill(); line(Math.abs(n), x + q * 0.55, y, s); };
  // Encabezado de las tablas: dos barras rojas cortadas en diagonal y el logo en el medio
  const header = (y = 30) => { rect(0, 0, W, h, DARK); stripes(); diag(-330, h, 230, 'rgba(0,0,0,.45)'); poly([[620, 0], [1080, 0], [1080, 250], [880, 250]], 'rgba(0,0,0,.35)'); [[0, 23], [28, 23]].forEach(([o, t]) => { const a = (y + o), k = 0.95; poly([[0, a], [425 - o * k, a], [425 - (o + t) * k, a + t], [0, a + t]], RED); poly([[715 - o * k, a], [W, a], [W, a + t], [715 - (o + t) * k, a + t]], RED); }); mark(482, y > 40 ? 8 : 6, 116); };
  const roundEvent = (y, size = 40, x = W / 2, align = 'center') => { const a = round.toUpperCase(), b = ev.toUpperCase(); c.font = `400 ${size}px ${REG}`; const wa = a ? c.measureText(a).width : 0, ws = a && b ? c.measureText(' / ').width : 0, wb = c.measureText(b).width, L = wa + ws + wb; let q = align === 'center' ? x - L / 2 : x - L; if (a) line(a, q, y, size, { font: REG, weight: 400, color: LIME }); q += wa; if (ws) line(' / ', q, y, size, { font: REG, weight: 400 }); line(b, q + ws, y, size, { font: REG, weight: 400 }); };
  const slashEvent = (x, y, size, align = 'center', sp = 0.2) => line([round, ev].filter(Boolean).join('  //  '), x, y, size, { font: REG, weight: 400, sp, align, w: 960 });
  const ruled = (t, y, size) => { const L = line(t, W / 2, y, size, { font: REG, weight: 700, sp: 0.42, align: 'center', w: 700 }); [[40, W / 2 - L / 2 - 26], [W / 2 + L / 2 + 26, W - 40]].forEach(([a, b]) => { if (b > a) rect(a, y - size * 0.42, b - a, 4, '#fff'); }); };
  const stripeBg = (a) => { rect(0, 0, W, h, a); };
  const metal = (y0, y1) => lin(0, y0, 0, y1, [0, '#ffffff'], [0.42, '#f1efec'], [0.5, '#b9b5b0'], [0.6, '#dedad5'], [1, '#ffffff']);
  const gold = (y0, y1) => lin(0, y0, 0, y1, [0, '#fff6cf'], [0.35, '#e9c35d'], [0.52, '#9a6a1c'], [0.62, '#f3d987'], [1, '#c8963a']);
  const [fst, lst] = names(p0?.name);

  const D = {
    // Medidas de la plantilla original (1080 × 1350): dos colores lisos, foto cortada en diagonal arriba a la izquierda y abajo a la derecha, franjas por delante
    breaking() {
      const own = d.color || p0, bg = own ? col : '#f8f4f1', dark = light(bg), t = dark ? '#1d1d1f' : '#ffffff', st = own ? mix(col, '#000000', lum(col) < 30 ? 0.25 : 0.1) : '#e9e8e4';
      rect(0, 0, W, h, bg);
      c.save(); c.beginPath(); [[180, 150], [1080, 150], [1080, 761], [700, 1140], [0, 1140], [0, 330]].forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.clip();
      if (photo) cover(photo, 0, 150, W, 990, { ...d, top: true }); else if (p0 && !d.plain) { rect(0, 150, W, 990, lin(0, 150, 0, 1140, [0, '#dcdfe3'], [0.6, '#b4b9c0'], [1, '#8b9099'])); rect(0, 150, W, 990, rad(560, 480, 620, [0, 'rgba(255,255,255,.75)'], [1, 'rgba(255,255,255,0)'])); }
      if (p0 && (!photo || d.over)) person(p0, 90, 186, 900, 954, { frame: 'cintura' });
      c.restore();
      for (const l of BREAKING) { const n = l.split(' ').map(Number); poly(n.flatMap((v, i) => (i % 2 ? [] : [[v, n[i + 1]]])), st); }
      if (logo) { const k = d.accent || (dark ? '#1d1d1f' : null), w = Math.min(175, (106 * logo.width) / logo.height); c.drawImage(k ? tinted(logo, k) : logo, 30, 24, w, (w * logo.height) / logo.width); }
      const g = own && im.get(p0?.logo); if (g) { const b = d.flat ? tinted(trimmed(g), t) : trimmed(g), k = Math.min(175 / b.height, 260 / b.width); c.drawImage(b, 1040 - b.width * k, 1140 - b.height * k, b.width * k, b.height * k); }
      headline(f.title, 1040, 135, 125, 800, t);
      line(f.l1, 1040, 1247, 85, { align: 'right', w: 1000, color: t }); line(f.l2, 1040, 1303, 60, { align: 'right', w: 1000, font: REG, weight: 400, color: t });
    },
    winner() {
      const a = lum(col) < 45 ? mix(col, '#ffffff', 0.15) : col; stripeBg(a); dots(rgba('#000000', 0.12), 22, 2);
      rect(0, 0, W, h, rad(W * 0.6, 260, 900, [0, 'rgba(255,255,255,.18)'], [1, 'rgba(255,255,255,0)']));
      diag(-420, h, 120, rgba('#0b1518', 0.55)); diag(760, 890, 95, rgba('#0b1518', 0.55), 330, 890); diag(690, 890, 40, rgba('#0b1518', 0.3), 390, 890); c.strokeStyle = rgba('#0b1518', 0.55); c.lineWidth = 2; [[0, 330, 330, 0], [20, 400, 420, 0], [780, 160, 940, 0], [810, 170, 980, 0], [870, 620, 1080, 410]].forEach(([x, y, u, v]) => { c.beginPath(); c.moveTo(x, y); c.lineTo(u, v); c.stroke(); });
      const top = d.accent || (ink(a) === '#ffffff' ? '#ffffff' : DARK); poly([[0, 34], [846, 34], [822, 58], [0, 58]], top); poly([[0, 63], [818, 63], [802, 80], [0, 80]], top); mark(880, 22, 160, top);
      person(p0, 160, 8, 760, 1200, { frame: 'cintura' }); cut(0, '#0a0a10', 0.55, 0.82);
      line(p0?.name, W / 2, 1078, 30, { font: REG, weight: 400, sp: 0.26, align: 'center', w: 900 }); line(f.title, W / 2, 1238, 175, { align: 'center', w: 905, stretch: true, shadow: 0.5 }); slashEvent(W / 2, 1306, 30);
    },
    tvwinner() {
      rect(0, 0, W, h, '#24242c'); stripes('rgba(255,255,255,.025)');
      const a = acc; line(String(p0?.num ?? ''), W / 2, 1066, 900, { color: a, align: 'center', w: 980 });
      person(p0, 0, 330, W, 1500); cut(0, '#1a1a22', 0.68, 0.96); rect(0, 0, W, 278, '#f5f5f1');
      T(f.title, { x: W / 2, y: 36, w: 900, h: 215, size: 118, align: 'center', color: DARK, lh: 0.9 });
      line(fst, 110, 1640, 150, { font: SCRIPT, weight: 400, up: false, w: 700 }); line(lst, W / 2, 1735, 150, { color: a, align: 'center', w: 880, stretch: String(lst).length > 5 });
    },
    pole() {
      rect(0, 0, W, h, lin(0, 0, W, 260, [0, col], [0.28, col], [0.6, deep(col, 0.72)], [1, deep(col, 0.9)])); dots(rgba('#000000', 0.2), 20, 2); diag(-190, h, 110, rgba(deep(col, 0.6), 0.55)); diag(690, h, 120, rgba(col, 0.25)); diag(500, h, 40, rgba(col, 0.2));
      const bars = (x, w, y0, y1, k) => poly([[x, y0], [x + w, y0], [x + w, y1 + k], [x, y1]], '#fff'); bars(93, 48, 0, 650, 46); bars(148, 47, 0, 700, 46); poly([[93, 1122], [141, 1168], [141, h], [93, h]], '#fff'); poly([[148, 1175], [195, 1222], [195, h], [148, h]], '#fff');
      person(p0, 60, 12, 960, 1420);
      line(round, 1057, 46, 26, { font: REG, weight: 700, sp: 0.12, align: 'right' }); line(ev, 1057, 76, 24, { font: REG, weight: 400, sp: 0.14, align: 'right', w: 500 });
      line(fst, 890, 400, 24, { font: REG, weight: 700, sp: 0.7, align: 'center', w: 330 }); line(lst, 890, 430, 24, { font: REG, weight: 700, sp: 0.5, align: 'center', w: 330 });
      line(f.title, W / 2 + 8, 1052, 300, { align: 'center', w: 905, stretch: true, shadow: 0.55 }); mark(900, 1222, 140);
    },
    dotd() {
      rect(0, 0, W, h, lin(0, 0, W, h, [0, col], [1, deep(col, 0.7)])); diag(300, h, 220, rgba(deep(col, 0.5), 0.6)); diag(-100, h, 90, rgba('#ffffff', 0.07));
      if (photo) cover(photo, 0, 0, W, h, d); else person(p0, 110, 90, 900, 1330);
      rect(0, 32, 640, 26, '#fff'); poly([[640, 32], [690, 32], [664, 58], [640, 58]], '#fff'); poly([[0, 66], [656, 66], [632, 90], [0, 90]], '#fff'); mark(860, 28, 180); cut(0, deep(col, 0.85), 0.55, 1.1);
      const hh = T(f.title, { x: 34, y: h - 36, w: 720, h: 480, size: 158, up: true, lh: 0.94 });
      if (ev) { c.font = `700 30px ${REG}`; const w = c.measureText(ev.toUpperCase()).width + 40; rect(34, h - hh - 118, w, 58, DARK); line(ev, 54, h - hh - 78, 30, { font: REG, weight: 700 }); }
      teamLogo(p0, 790, h - 230, 230, 170);
    },
    votes() {
      const r = rows.slice(0, 5), a = r[0]; const k = teamBg(a?.color ?? '#1b1e6b'); rect(0, 0, W, h, lin(0, 0, W, h, [0, mix(k, '#0a0a14', 0.55)], [1, '#0c0c16'])); diag(560, h, 200, rgba(k, 0.35)); diag(120, h, 60, 'rgba(255,255,255,.05)');
      if (ev) { c.font = `700 28px ${REG}`; const w = c.measureText(ev.toUpperCase()).width + 40; rect(44, 40, w, 54, DARK); line(ev, 64, 78, 28, { font: REG, weight: 700 }); }
      mark(880, 40, 160); T(f.title, { x: 44, y: 110, w: 560, h: 280, size: 104, lh: 0.94 });
      rect(44, 400, 992, 300, lin(44, 0, 1036, 0, [0, mix(k, '#0a0a14', 0.2)], [1, k])); if (a) { clip(560, 130, 476, 570, () => person(a, 560, 150, 476, 640)); line(a.v, 74, 560, 170, { w: 480, color: ink(mix(k, '#0a0a14', 0.2)) }); teamLogo(a, 74, 590, 110, 84); line(a.name, 204, 646, 30, { font: REG, weight: 700, sp: 0.1, w: 370 }); }
      r.slice(1).forEach((q, i) => { const y = 724 + i * 148, b = teamBg(q.color), t = ink(b); rect(44, y, 992, 130, lin(44, 0, 1036, 0, [0, b], [0.6, b], [1, deep(b, 0.35)])); line(q.v, 74, y + 98, 100, { color: t, w: 290 }); teamLogo(q, 380, y + 25, 110, 80); line(q.name, 520, y + 76, 32, { font: REG, weight: 700, sp: 0.1, color: t, w: 340 }); face(q, 886, y, 130, 130); });
    },
    dnf() {
      const a = deep(col, 0.38); rect(0, 0, W, h, a); dots(rgba('#000000', 0.22), 20, 2); diag(-450, 1020, 165, rgba(DARK, 0.75)); diag(610, 1020, 170, rgba(DARK, 0.75)); poly([[0, 36], [774, 36], [738, 74], [0, 74]], rgba('#0a1220', 0.85)); c.strokeStyle = '#fff'; c.lineWidth = 3; [[0, 36, 778], [0, 88, 716]].forEach(([x, y, u]) => { c.beginPath(); c.moveTo(x, y); c.lineTo(u, y); c.stroke(); }); mark(882, 30, 158);
      person(p0, 20, 26, 1040, 1320); line(gp || tr('Grand Prix'), 40, 138, 26, { font: REG, weight: 400, sp: 0.14, w: 420 }); line(f.ses, 40, 176, 20, { font: REG, weight: 400, sp: 0.16, w: 400 });
      rect(0, h * 0.5, W, h * 0.5, lin(0, h * 0.5, 0, h, [0, rgba(DARK, 0)], [0.35, rgba(DARK, 0.45)], [0.85, DARK], [1, DARK]));
      line(fst, W / 2, 852, 34, { font: REG, weight: 400, align: 'center', w: 800 }); line(lst, W / 2, 922, 52, { font: REG, weight: 700, align: 'center', w: 900 }); line(f.title, W / 2, 1210, 300, { align: 'center', w: 690, stretch: true, shadow: 0.5 }); line(f.sub, W / 2, 1284, 24, { font: REG, weight: 700, sp: 0.2, align: 'center', w: 900 });
    },
    standings() {
      header(); poly([[260, 78], [W, 78], [W, 214], [130, 214]], '#050508'); line(f.title, W / 2, 172, 84, { align: 'center', w: 890 }); const n = Math.max(1, Math.min(10, rows.length)), rh = 1044 / Math.max(8, n);
      rows.slice((d.page ?? 0) * 10, (d.page ?? 0) * 10 + 10).forEach((r, i) => { const y = 215 + i * rh, q = (d.page ?? 0) * 10 + i + 1; rect(0, y, 143, rh - 3, 'rgba(13,13,20,.92)'); line(q, 71, y + rh * 0.64, 46, { font: REG, weight: 400, color: '#f0190f', align: 'center' }); bar(r, 143, y, 683, rh - 3, { size: 0.43 }); rect(826, y, 160, rh - 3, lin(826, y, 986, y + rh, [0, '#ff1508'], [1, '#cf0500'])); line(r.v, 906, y + rh * 0.65, 56, { align: 'center', w: 142 }); if (!r.isTeam) change(r.x, 1034, y + rh * 0.62, 32); rect(0, y + rh - 3, 143, 2, RED); });
      line(f.foot, W / 2, 1318, 28, { font: REG, weight: 700, align: 'center', w: 980 });
    },
    grid() {
      rect(0, 0, W, h, '#08080c'); [[-200, 230], [260, 180], [620, 230], [1050, 180], [1450, 230]].forEach(([x, t]) => diag(x - 200, h, t, DARK)); poly([[290, 33], [W, 33], [W, 58], [266, 58]], RED); poly([[262, 63], [W, 63], [W, 90], [236, 90]], RED); mark(40, 26, 190);
      c.save(); c.translate(226, h - 6); c.rotate(-Math.PI / 2); line(f.title, 0, 0, 245, { w: 1205, stretch: true }); c.restore(); roundEvent(136, 32, 1031, 'right');
      const pg = d.page ?? 0, r = rows.slice(pg * 10, pg * 10 + 10); r.forEach((q, i) => { const y = 176 + i * 111; clip(254, y, 778, 75, () => { rect(254, y, 94, 75, RED); line(pg * 10 + i + 1, 301, y + 54, 46, { font: REG, weight: 400, color: '#15151e', align: 'center' }); bar(q, 348, y, 684, 75, { logoW: 0.24, faceAt: 0.31, faceW: 0.1, nameAt: 0.435, size: 0.58 }); }); poly([[254, 176 + i * 111], [276, y], [254, y + 22]], '#08080c'); });
      if (rows.length > 10) { line(d.lang === 'es' ? (pg ? '1° al 10°' : `11° al ${rows.length}°`) : pg ? '1st-10th' : `11th-${rows.length}th`, 905, 1318, 28, { color: RED, align: 'right' }); c.strokeStyle = RED; c.lineWidth = 2; for (let i = 0; i < 4; i++) { c.globalAlpha = 0.35 + i * 0.2; c.beginPath(); const x = 930 + i * 29; c.moveTo(x, 1295); c.lineTo(x + 24, 1308); c.lineTo(x, 1321); c.closePath(); c.stroke(); } c.globalAlpha = 1; }
    },
    results() {
      header(); roundEvent(142);
      [[1, 40, 275], [0, 386, 180], [2, 737, 300]].forEach(([i, x, y]) => { const r = rows[i]; if (!r) return; const a = teamBg(r.color), w = 309, y1 = 745; c.save(); c.beginPath(); c.moveTo(x + 46, y); c.lineTo(x + w, y); c.lineTo(x + w, y1); c.lineTo(x, y1); c.lineTo(x, y + 46); c.closePath(); c.clip(); rect(x, y, w, y1 - y, lin(x, y, x + w, y1, [0, a], [1, deep(a, 0.5)])); dots('rgba(0,0,0,.14)', 14, 1.6, x, y, x + w, y1); line(i + 1, x + 26, y + 160, 170); person(r, x + 14, y + 18, w + 20, y1 - y + 60); c.restore(); rect(x + w - 74, y1 - 72, 74, 72, 'rgba(13,13,20,.94)'); line(r.v, x + w - 37, y1 - 34, 30, { font: REG, weight: 400, color: LIME, align: 'center' }); line('PTS', x + w - 37, y1 - 12, 17, { font: REG, weight: 400, color: LIME, align: 'center' }); rect(x, y1, w, 62, a); line(r.name, x + w / 2, y1 + 43, 32, { color: ink(a), align: 'center', w: w - 24 }); });
      rows.slice(3, 10).forEach((r, i) => { const y = 833 + i * 69; rect(40, y, 1006, 66, i % 2 ? '#1d1d28' : '#0f0f16'); rect(40, y, 70, 66, RED); line(i + 4, 75, y + 44, 30, { font: REG, weight: 400, color: DARK, align: 'center' }); line(r.name, 134, y + 44, 30, { font: REG, weight: 700, w: 400 }); teamLogo(r, 548, y + 8, 100, 50); line(r.team, 668, y + 44, 30, { font: REG, weight: 400, w: 280 }); rect(972, y, 74, 66, 'rgba(255,255,255,.08)'); line(r.v, 1009, y + 34, 26, { font: REG, weight: 400, color: LIME, align: 'center' }); line('PTS', 1009, y + 56, 15, { font: REG, weight: 400, color: LIME, align: 'center' }); });
    },
    fastest() {
      header(46); poly([[330, 98], [W, 98], [W, 230], [200, 230]], 'rgba(0,0,0,.6)'); line(f.title, W / 2, 206, 118, { font: WIDE, weight: 400, align: 'center', w: 950, stretch: String(f.title).length > 5 }); line(f.sub, W / 2, 276, 30, { sp: 0.3, color: LIME, align: 'center', w: 900 });
      [[1, 38, '2nd'], [0, 378, '1st'], [2, 718, '3rd']].forEach(([i, x, t]) => { const r = rows[i]; if (!r) return; const a = teamBg(r.color), w = 324; rect(x, 312, w, 920, lin(x, 312, x + w, 1232, [0, a], [1, deep(a, 0.35)])); clip(x, 312, w, 920, () => { person(r, x - 80, 330, w + 160, 950); }); const n = t[0]; line(n, x + w - 58, 392, 74, { align: 'right', color: ink(a) }); line(d.lang === 'es' ? '°' : t.slice(1), x + w - 8, 366, 34, { align: 'right', color: ink(a) }); rect(x, 1232, w, 84, a); teamLogo(r, x + 12, 1244, 66, 60); line(r.name, x + 90 + (w - 100) / 2, 1286, 34, { color: ink(a), align: 'center', w: w - 108 }); });
    },
    classification() {
      rect(0, 0, W, h, DARK); stripes('rgba(255,255,255,.028)'); dots('rgba(225,6,0,.12)', 16, 1.4, 760, 0, W, h); mark(470, 20, 140); line(gp, W / 2, 182, 56, { align: 'center', w: 1000 }); line(f.sub, W / 2, 230, 42, { font: REG, weight: 400, align: 'center', w: 1000 }); rect(26, 250, 1020, 5, RED); rect(26, 255, 1020, 34, '#c9c9c9');
      [[tr('Driver'), 124, 'left'], [tr('Team'), 582, 'center'], [f.c1, 768, 'center'], [f.c2, 974, 'center']].forEach(([t, x, a]) => line(t, x, 280, 21, { font: REG, weight: 400, italic: true, color: DARK, align: a }));
      const r = rows.slice(0, 22), rh = Math.min(46.3, 1040 / Math.max(1, r.length)) * (r.length < 20 ? 1.04 : 1); r.forEach((q, i) => { const y = 290 + i * rh, one = i === 0, k = one ? DARK : '#fff', b = y + rh * 0.69; if (one) rect(26, y, 1020, rh, '#c9c9c9'); line(i + 1, 74, b, 25, { font: REG, weight: 400, color: k, align: 'center' }); const [m, n] = names(q.name); const L = m ? line(`${m} `, 124, b, 29, { font: REG, weight: 400, color: k, w: 260 }) : 0; line(n, 124 + L, b, 29, { font: REG, weight: 700, color: k, w: 400 - L }); teamLogo(q, 545, y + 5, 74, rh - 10); line(q.v, 768, b, 29, { font: REG, weight: 400, color: k, align: 'center', w: 240 }); line(q.x, 974, b, 29, { font: REG, weight: 400, color: k, align: 'center', w: 130 }); });
    },
    leader() {
      rect(0, 0, W, h, rad(W * 0.55, 480, 900, [0, mix(col, '#ffffff', 0.12)], [0.45, col], [1, deep(col, 0.82)])); teamLogo(p0, 190, 60, 720, 760, 0.28); person(p0, 60, 24, 960, 1330); cut(0, '#10121c', 0.5, 0.88); mark(52, 48, 150);
      ruled(f.over, 1012, 34); line(f.title, W / 2, 1232, 230, { color: acc, align: 'center', w: 968, stretch: 1, shadow: 0.4 }); ruled(f.sub, 1296, 32);
    },
    champion() {
      rect(0, 0, W, h, rad(W / 2, 420, 950, [0, mix(col, '#ffffff', 0.25)], [0.4, col], [1, deep(col, 0.85)])); c.save(); c.globalCompositeOperation = 'screen'; for (let i = 0; i < 70; i++) { const x = (i * 379) % W, y = (i * 211) % 900, r = 2 + ((i * 7) % 9); fill(rad(x, y, r * 3, [0, 'rgba(255,240,190,.9)'], [1, 'rgba(255,240,190,0)'])); c.fillRect(x - r * 3, y - r * 3, r * 6, r * 6); } c.restore();
      if (p0) { c.save(); c.globalAlpha = 0.9; person({ ...p0, dx: 0, dy: 0 }, -90, 190, 560, 900, { side: 'derecha' }); person({ ...p0, dx: 0, dy: 0 }, 610, 190, 560, 900, { side: 'izquierda' }); c.restore(); } person(p0, 150, 40, 780, 1180); cut(0, '#07090e', 0.5, 0.92); mark(480, 700, 120);
      line(p0?.name, W / 2, 872, 58, { align: 'center', w: 900, shadow: 0.7 }); line(f.title, W / 2, 1040, 190, { align: 'center', w: 880, stretch: true, color: gold(900, 1045), shadow: 0.7 }); line(f.t2, W / 2, 1196, 170, { align: 'center', w: 950, stretch: true, color: lin(0, 1070, 0, 1200, [0, '#fff'], [0.45, '#cfd6de'], [0.55, '#7d8894'], [0.7, '#e8edf2'], [1, '#aab3bd']), shadow: 0.7 }); line(f.sub, W / 2, 1284, 40, { font: REG, weight: 400, sp: 0.18, align: 'center', w: 960 });
    },
    fight() {
      rect(0, 0, W, h, '#0a0f2b'); if (photo) cover(photo, 0, 0, W, 800, d); else { rect(0, 0, W, 800, lin(0, 0, 0, 800, [0, deep(col, 0.3)], [1, deep(col, 0.75)])); diag(200, 800, 150, rgba('#fff', 0.05), 0, 800); clip(0, 0, W, 800, () => person(p0, 140, 60, 800, 960)); } const k = deep(col, 0.72); rect(0, 420, W, 400, lin(0, 420, 0, 760, [0, rgba(k, 0)], [1, k])); rect(0, 760, W, h - 760, lin(0, 760, 0, h, [0, k], [1, deep(col, 0.55)])); mark(890, 24, 150);
      line(f.over, W / 2, 726, 28, { font: REG, weight: 400, sp: 0.25, align: 'center', w: 800 }); const L = line(f.title, W / 2, 816, 88, { align: 'center', w: 740 }); [W / 2 - L / 2 - 62, W / 2 + L / 2 + 62].forEach((x) => poly([[x - 32, 808], [x, 754], [x + 32, 808]], '#23e33c')); const from = parseInt(f.from, 10) || 1;
      rows.slice(0, 5).forEach((r, i) => { const y = 846 + i * 90; rect(90, y, 111, 84, 'rgba(24,10,16,.9)'); line(from + i, 145, y + 56, 40, { font: REG, weight: 400, color: '#e0190f', align: 'center' }); bar(r, 201, y, 600, 84, { logoW: 0.17, faceAt: 0.21, faceW: 0.14, nameAt: 0.4, size: 0.45 }); rect(801, y, 130, 84, lin(801, 0, 931, 0, [0, '#ff1a0c'], [1, '#c90500'])); line(r.v, 866, y + 58, 46, { font: REG, weight: 700, align: 'center', w: 116 }); rect(931, y, 89, 84, '#12131f'); change(r.x, 976, y + 55, 28); rect(90, y + 85, 930, 2, RED); });
    },
    frontrow() {
      const a = teamBg(p0?.color ?? '#00d2be'), b = teamBg(p1?.color ?? '#1e2b6b'); rect(0, 0, W, h, lin(0, 0, W, 0, [0, a], [0.45, deep(a, 0.7)], [0.55, deep(b, 0.7)], [1, b])); rect(0, 0, W, h, rad(W / 2, 500, 800, [0, 'rgba(8,10,18,.75)'], [1, 'rgba(8,10,18,0)'])); clip(0, 0, W, h, () => { person(p0, shot(p0, 'derecha') ? -300 : -400, 90, 980, 1500, { side: 'derecha' }); person(p1, shot(p1, 'izquierda') ? 400 : 490, 60, 1000, 1540, { side: 'izquierda' }); }); cut(0, '#12131d', 0.42, 0.95);
      [[250, 415], [665, 830]].forEach(([x, u]) => { poly([[x + 12, 40], [u + 12, 40], [u - 12, 66], [x - 12, 66]], '#fff'); }); mark(470, 26, 140); line(f.over, W / 2, 514, 22, { font: REG, weight: 700, sp: 0.42, align: 'center', w: 420 }); line(round, W / 2, 806, 26, { font: REG, weight: 700, sp: 0.2, align: 'center' }); line(ev, W / 2, 844, 30, { font: REG, weight: 400, sp: 0.3, align: 'center', w: 700 });
      const [t, u] = String(f.title).split('\n'); line(t, W / 2, 1060, 230, { align: 'center', w: 810, stretch: true, shadow: 0.4 }); line(u, W / 2, 1268, 300, { align: 'center', w: 810, stretch: 1.08, shadow: 0.4 }); line(p0?.name, 116, 1328, 22, { font: REG, weight: 700, sp: 0.22, w: 420 }); line(p1?.name, W - 116, 1328, 22, { font: REG, weight: 700, sp: 0.22, align: 'right', w: 420 });
    },
    h2h() {
      [p0, p1].forEach((p, i) => { const a = teamBg(p?.color ?? '#00b3a0'), x = i * 540; rect(x, 0, 540, h, lin(0, 0, 0, h, [0, mix(a, '#0a0a12', 0.18)], [0.5, a], [1, '#10111a'])); clip(x, 0, 540, h, () => person(p, x - 60, 50, 660, 1010, { side: i ? 'izquierda' : 'derecha' })); }); cut(0, '#10111a', 0.5, 0.76); rect(539, 0, 2, 1250, 'rgba(0,0,0,.4)'); mark(52, 40, 150);
      [p0, p1].forEach((p, i) => { const x = i ? 638 : 48, [m, n] = names(p?.name), a = bright(p?.color ?? '#00d2be'); line(m, x + 150, 950, 84, { font: SCRIPT, weight: 400, up: false, color: a, w: 280 }); line(n, x + 8, 1002, 58, { color: a, w: 385 }); c.strokeStyle = 'rgba(255,255,255,.35)'; c.lineWidth = 2; c.strokeRect(x, 1022, 396, 246); line(i ? f.b : f.a, x + 198, 1186, 170, { align: 'center', w: 362 }); line(f.unit, x + 198, 1242, 28, { font: REG, weight: 700, sp: 0.2, align: 'center', w: 350 }); });
      line(f.gap, W / 2, 1136, 78, { align: 'center', w: 150, color: gold(1080, 1140) }); T(f.gapl, { x: W / 2, y: 1152, w: 150, h: 60, size: 22, font: REG, weight: 700, align: 'center', color: '#dcb65a', lh: 1.15 });
    },
    quotes() {
      [[p0, f.a, 0], [p1 ?? p0, f.b, 1]].forEach(([p, q, i]) => { const a = teamBg(p?.color ?? '#ff8000'), y = i * 676, fx = i ? 540 : 0, tx = i ? 0 : 540; rect(fx, y, 540, 674, deep(a, 0.5)); clip(fx, y, 540, 674, () => person(p, fx - 20, y + 40, 580, 760, { side: i ? 'izquierda' : 'derecha' })); clip(tx, y, 540, 674, () => { rect(tx, y, 540, 674, a); [[-120, 90], [40, 150], [330, 60], [470, 160]].forEach(([o, t]) => poly([[tx + o + 674, y], [tx + o + 674 + t, y], [tx + o + t, y + 674], [tx + o, y + 674]], 'rgba(255,255,255,.1)')); }); const hh = T(q, { x: tx + 70, y: y + 100, w: 410, h: 370, size: 62, font: REG, weight: 700, color: ink(a), lh: 1.04 }); T(names(p?.name).filter(Boolean).join('\n'), { x: tx + 70, y: y + 100 + hh + 40, w: 400, h: 90, size: 42, color: ink(a), lh: 0.92 }); });
      rect(0, 672, W, 8, DARK); poly([[470, 638], [656, 638], [610, 712], [424, 712]], DARK); mark(484, 650, 112);
    },
    keystats() {
      rect(0, 0, W, h, DARK); rect(0, 0, W, h, rad(330, 520, 700, [0, col], [0.5, deep(col, 0.5)], [1, rgba(DARK, 0)])); rect(0, 0, 420, 420, rad(80, 60, 400, [0, 'rgba(255,225,200,.28)'], [1, 'rgba(255,225,200,0)'])); person(p0, -90, 130, 800, 1330, { side: 'derecha' }); cut(0, DARK, 0.62, 0.99); rect(560, 0, 520, h, lin(560, 0, 760, 0, [0, rgba(DARK, 0)], [1, rgba(DARK, 0.75)]));
      String(f.rows).split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((l) => l[0]).slice(0, 3).forEach(([n, l], i) => { const y = 330 + i * 254; line(n, 820, y, 172, { align: 'center', w: 420, color: metal(y - 125, y) }); T(l, { x: 820, y: y + 22, w: 440, h: 80, size: 32, font: REG, weight: 700, align: 'center', lh: 1.2 }); });
      line(fst, 640, 1150, 84, { font: SCRIPT, weight: 400, up: false, color: acc, w: 380 }); line(lst, 1020, 1192, 66, { align: 'right', w: 420 }); mark(475, 1230, 130);
    },
    lastfive() {
      rect(0, 0, W, h, lin(0, 0, W, 0, [0, '#101014'], [1, '#2c2c30'])); person(p0, 380, 100, 860, 1330, { side: 'izquierda' }); rect(0, 70, 540, 1212, 'rgba(12,12,16,.72)'); fill('rgba(255,255,255,.45)'); [[0, 70, 541, 2], [540, 70, 2, 1212], [0, 1281, 541, 2]].forEach((r) => c.fillRect(...r)); T(f.title, { x: 60, y: 128, w: 460, h: 400, size: 74, lh: 0.94 });
      rows.slice(0, 5).forEach((r, i) => { const y = 600 + i * 94, a = teamBg(r.color); rect(60, y, 288, 66, a); teamLogo(r, 74, y + 12, 58, 42); line(r.name, 246, y + 45, 34, { color: ink(a), align: 'center', w: 190 }); line(r.v, 368, y + 47, 44, { font: REG, weight: 400, w: 160 }); if (i < 4) rect(0, y + 79, 541, 2, 'rgba(255,255,255,.4)'); }); mark(210, 1160, 130);
    },
    milestone() {
      rect(0, 0, W, h, rad(W * 0.6, 420, 1000, [0, mix(col, '#ffffff', 0.08)], [0.5, mix(col, '#0a0a14', 0.35)], [1, mix(col, '#0a0a14', 0.7)])); person(p0, 330, 20, 900, 1480, { side: 'izquierda' }); rect(0, 0, 640, h, lin(0, 0, 640, 0, [0, rgba(mix(col, '#0a0a14', 0.6), 0.8)], [1, rgba(col, 0)])); cut(0, mix(col, '#0a0a14', 0.7), 0.7, 1.05); mark(52, 48, 150); line(f.big || p0?.num, 52, 500, 320, { w: 500, stretch: true, color: lin(0, 260, 0, 500, [0, '#ffffff'], [1, '#cfd3e6']), shadow: 0.35 }); T(f.title, { x: 54, y: 546, w: 500, h: 220, size: 50, font: REG, weight: 400, lh: 1.12 });
    },
    points() {
      const a = mix(col, '#ffffff', 0.12), k = lum(col) > 120 ? deep(col, 0.65) : '#0a1830'; rect(0, 0, W, h, a); c.save(); c.translate(W / 2, H / 2); c.rotate(-0.36); const s = `${String(f.title || 'points').toUpperCase()}`.repeat(6); c.font = `900 96px ${BLACK}`; c.textAlign = 'center'; for (let i = -10; i <= 10; i++) { const y = i * 88, x = i % 2 ? 90 : -60; if (i % 2) { c.fillStyle = k; c.fillText(s, x, y); } else { c.strokeStyle = rgba(k, 0.75); c.lineWidth = 2.5; c.strokeText(s, x, y); } } c.restore(); c.textAlign = 'left'; rect(0, 0, W, h, lin(0, 700, 0, h, [0, 'rgba(6,14,28,0)'], [1, 'rgba(6,14,28,.5)']));
      person(p0, -80, 60, 960, 1380, { side: 'derecha' }); line([round, ev].filter(Boolean).join('   //   '), 30, 46, 22, { font: REG, weight: 700, sp: 0.18, w: 900 }); line(p0?.name, 640, 506, 26, { font: REG, weight: 700, sp: 0.14, w: 420, shadow: 0.8 }); line(p0?.team, 640, 540, 26, { font: REG, weight: 700, sp: 0.14, w: 420, shadow: 0.8 }); mark(900, 1222, 140);
    },
    power() {
      rect(0, 0, W, h, '#0b0e18'); rows.slice(0, 2).forEach((r, i) => { const y = i * 675, a = teamBg(r.color); clip(0, y, 470, 675, () => { rect(0, y, 470, 675, lin(0, y, 470, y, [0, a], [1, deep(a, 0.45)])); line(r.name, 24, y + 92, 88, { color: 'rgba(255,255,255,.75)', w: 620 }); line(`${i + 1}`, 350, y + 240, 190, { color: 'rgba(40,255,90,.35)' }); person(r, 20, y + 110, 430, 620); }); }); for (let y = 8; y < h; y += 15) for (let x = 400; x < 640; x += 15) { const q = 6 * (1 - Math.abs(x - 470) / 175); if (q > 0.4) { fill(x < 470 ? 'rgba(11,14,24,.85)' : 'rgba(120,230,210,.35)'); c.beginPath(); c.arc(x, y, q, 0, 7); c.fill(); } }
      const [t, u] = String(f.title).split('\n'); line(t, 1042, 264, 122, { font: REG, weight: 700, align: 'right', w: 500, stretch: true }); line(u, 1042, 334, 70, { font: REG, weight: 700, align: 'right', w: 440, stretch: true }); if (ev) { const q = line(' GP', 1042, 386, 28, { font: REG, weight: 700, color: '#28f03c', align: 'right' }); const v = line(ev, 1042 - q, 386, 28, { font: REG, weight: 700, align: 'right', w: 420 }); line('#', 1042 - q - v, 386, 28, { font: REG, weight: 700, color: '#28f03c', align: 'right' }); }
      rows.slice(0, 11).forEach((r, i) => { const y = 486 + i * 60, a = teamBg(r.color), k = ink(a); rect(488, y, 556, 54, lin(488, 0, 1044, 0, [0, mix(a, '#ffffff', 0.1)], [1, deep(a, 0.3)])); line(i + 1, 524, y + 38, 27, { font: REG, weight: 400, align: 'center', color: k }); teamLogo(r, 566, y + 9, 62, 36); face(r, 658, y, 54, 54); line(r.name, 844, y + 36, 25, { font: REG, weight: 700, align: 'center', w: 206, color: k }); rect(966, y + 9, 68, 36, '#28f03c'); line(r.v, 1000, y + 37, 25, { font: REG, weight: 700, color: '#06210b', align: 'center', w: 62 }); }); mark(900, 1222, 140);
    },
    pitstop() {
      rect(0, 0, W, h, lin(0, 0, W, h, [0, '#55534e'], [0.35, '#1b1a18'], [0.6, '#2b2820'], [1, '#8a742c'])); diag(-150, h, 150, 'rgba(255,255,255,.07)'); diag(560, h, 260, 'rgba(255,255,255,.06)'); rect(32, 46, 452, 130, '#ffd52e'); T(gp, { x: 56, y: 74, w: 220, h: 80, size: 26, font: REG, weight: 700, color: '#8f1700', lh: 1.15 }); rect(298, 64, 2, 94, 'rgba(120,60,0,.4)'); mark(316, 70, 150, RED); rect(484, 46, 536, 130, 'rgba(10,10,12,.55)'); line(f.title, 1000, 94, 32, { font: REG, weight: 700, align: 'right', w: 500 }); line(round, 1000, 134, 28, { font: REG, weight: 400, color: '#ffd52e', align: 'right' });
      const time = (v, x, y, w, hh, s) => { fill('rgba(12,12,16,.5)'); c.strokeStyle = 'rgba(255,255,255,.18)'; c.lineWidth = 2; c.beginPath(); c.roundRect(x, y, w, hh, hh * 0.32); c.fill(); c.stroke(); line(v, x + w / 2, y + hh / 2 + s * 0.36, s, { font: REG, weight: 700, align: 'center', w: w - 24 }); };
      const glass = (r, y, hh) => { const a = teamBg(r.color); rect(32, y, 988, hh, 'rgba(12,12,16,.72)'); rect(32, y, 988, hh, lin(32, 0, 1020, 0, [0, rgba(a, 0.35)], [0.16, a], [0.42, a], [0.72, rgba(a, 0.35)], [1, rgba(a, 0)])); rect(32, y, 988, 2, 'rgba(255,255,255,.3)'); };
      const q = rows[0]; if (q) { const a = teamBg(q.color); rect(32, 190, 988, 216, lin(32, 190, 1020, 330, [0, a], [0.55, a], [0.85, deep(a, 0.75)], [1, '#15130f'])); line('1', 58, 298, 118, { font: REG, weight: 700, color: ink(a) }); line(d.lang === 'es' ? '°' : 'st', 122, 248, 50, { font: REG, weight: 700, color: ink(a) }); line(q.team, 250, 256, 48, { font: REG, weight: 700, color: ink(a), w: 560 }); line(q.name, 250, 298, 32, { font: REG, weight: 700, color: ink(a), w: 420 }); teamLogo(q, 560, 270, 150, 120); time(q.v, 780, 284, 220, 100, 66); }
      rows.slice(1, 10).forEach((r, i) => { const y = 418 + i * 92; glass(r, y, 84); line(i + 2, 52, y + 58, 38, { font: REG, weight: 400 }); line(d.lang === 'es' ? '°' : ['nd', 'rd'][i] ?? 'th', i + 2 > 9 ? 106 : 80, y + 36, 19, { font: REG, weight: 700 }); teamLogo(r, 178, y + 8, 130, 68); line(r.team, 336, y + 54, 29, { font: REG, weight: 700, w: 270 }); line(r.name, 632, y + 54, 28, { font: REG, weight: 400, w: 200 }); time(r.v, 860, y + 6, 150, 72, 40); });
      if (d.best) { glass(d.best, 1246, 84); T(tr('Season\nbest'), { x: 50, y: 1262, w: 120, h: 56, size: 24, font: REG, weight: 700, color: '#ffd52e', up: false, lh: 1.1 }); teamLogo(d.best, 178, 1254, 130, 68); line(d.best.team, 336, 1284, 34, { font: REG, weight: 700, w: 480 }); line(d.best.name, 336, 1316, 24, { font: REG, weight: 400, w: 480 }); time(d.best.v, 860, 1252, 150, 72, 40); }
      else line('cms-f1.netlify.app', 1020, 1296, 24, { font: REG, weight: 400, align: 'right', up: false, color: 'rgba(255,255,255,.6)' });
    },
    speed() {
      const g2 = lum(col) > 25 ? acc : '#1fb6d8'; rect(0, 0, W, h, lin(0, 0, W, h, [0, '#0f5a1c'], [0.22, '#0a1420'], [0.6, '#0a1424'], [1, deep(g2, 0.25)])); [[-380, 60], [-220, 10], [-60, 90], [160, 8], [260, 40], [520, 6], [680, 70], [900, 8]].forEach(([x, t], i) => diag(x, h * 0.75, t, i % 3 ? 'rgba(60,255,70,.16)' : 'rgba(120,190,255,.09)')); person(p0, 400, 20, 780, 1330, { side: 'izquierda' }); cut(0, deep(g2, 0.35), 0.7, 1.12); rect(0, 860, 620, 490, lin(0, 0, 620, 0, [0, 'rgba(6,14,24,.75)'], [1, 'rgba(6,14,24,0)']));
      T(f.title, { x: 96, y: 280, w: 540, h: 210, size: 108, font: REG, weight: 700, lh: 0.98 }); const L = line(`${round}${round && ev ? ' // ' : ''}`, 96, 538, 34, { font: REG, weight: 700, color: '#35f03e' }); line(ev, 96 + L, 538, 34, { font: REG, weight: 700, color: '#3aa9dd', w: 400 }); c.save(); c.shadowColor = 'rgba(60,255,70,.8)'; c.shadowBlur = 34; line(f.big, 96, 834, 190, { font: REG, weight: 700, w: 430 }); c.restore(); const q = line(f.unit, 96, 908, 62, { font: REG, weight: 400 }); rect(0, 882, 66, 6, '#35f03e'); rect(96 + q + 18, 882, 100, 6, '#35f03e');
      teamLogo(p0, 96, 1040, 110, 82); line(fst, 96, 1192, 60, { font: REG, weight: 400, w: 520 }); line(lst, 94, 1266, 82, { w: 560, shadow: 0.4 });
    },
    startfinish() {
      rect(0, 0, W, h, lin(0, 0, 0, 900, [0, '#eef0f5'], [1, '#d6dae4'])); [0, 1].forEach((i) => clip(i * 540, 0, 540, h, () => person(i ? pp[1] ?? p0 : p0, i * 540 - 60, 60, 660, 1050, { side: i ? 'izquierda' : 'derecha' }))); rect(539, 0, 2, 900, 'rgba(60,80,160,.5)'); const a = lum(col) > 200 ? deep(col, 0.2) : col; rect(0, 780, W, 570, lin(0, 780, 0, 1010, [0, rgba(a, 0)], [1, a])); [[100, 3], [420, 3], [700, 3], [980, 3]].forEach(([x, t]) => diag(x - 200, h, t, 'rgba(255,255,255,.18)', 900)); teamLogo(p0, 460, 860, 160, 130); const t = ink(a);
      [[f.a, f.al, 271], [f.b, f.bl, 811]].forEach(([n, l, x]) => { line(n, x, 1182, 190, { align: 'center', w: 440, color: t, shadow: t === '#ffffff' ? 0.3 : 0 }); rect(x - 170, 1220, 340, 68, t); line(l, x, 1272, 48, { align: 'center', color: t === '#ffffff' ? '#0b0b12' : '#fff', w: 310 }); }); mark(470, 22, 140, DARK);
    },
    statement() {
      const k = deep(col, 0.6); rect(0, 0, W, h, rad(W / 2, 520, 900, [0, mix(col, k, 0.35)], [0.6, k], [1, deep(col, 0.88)])); if (photo) { cover(photo, 0, 0, W, h, d); rect(0, 0, W, 420, lin(0, 0, 0, 420, [0, rgba('#05070c', 0.85)], [1, 'rgba(5,7,12,0)'])); } else { person(p0, 270, 330, 540, 1080); cut(0, deep(col, 0.88), 0.7, 1.15); } mark(475, 66, 130);
      const s = 34, sp = 0.22, m = (t) => { c.font = `400 ${s}px ${REG}`; return c.measureText(t.toUpperCase()).width + sp * s * t.length; }; const a = `${f.a ?? ''} `, b = f.b ?? '', tot = m(a) + m(b), k2 = Math.min(1, 960 / tot); let x = W / 2 - (tot * k2) / 2; line(a, x, 208, s * k2, { font: REG, weight: 400, sp }); x += m(a) * k2; line(b, x, 208, s * k2, { font: REG, weight: 400, sp, color: '#d9a94a' });
    },
    radio() {
      rect(0, 0, W, h, '#14151f'); const a = acc; rect(0, 0, W, 542, lin(0, 0, 0, 542, [0, '#1a1f30'], [0.6, '#1c2133'], [1, '#2a2430'])); for (let i = 0; i < 44; i++) { const hh = 24 + Math.abs(Math.sin(i * 1.7) + Math.sin(i * 0.63)) * 66 * (i > 14 && i < 34 ? 1.3 : 0.65); c.save(); c.filter = 'blur(2px)'; rect(i * 24.6, 542 - hh, 25, hh, rgba(a, 0.3 + 0.35 * Math.abs(Math.sin(i)))); c.restore(); }
      line(lst, 1043, 118, 124, { color: a, align: 'right', w: 960 }); line(f.title, 1043, 218, 112, { font: REG, weight: 700, align: 'right', w: 900 }); line(p0?.num, 34, 505, 380, { color: a, w: 560 }); teamLogo(p0, 800, 350, 240, 150); T(f.quote ? `“${f.quote}”` : '', { x: 1043, y: 630, w: 960, h: 640, size: 100, min: 34, font: REG, weight: 400, align: 'right', color: a, lh: 1.08 });
    },
    tyres() {
      rect(0, 0, W, h, DARK); stripes('rgba(255,255,255,.035)'); line(gp, 60, 72, 32, { w: 640 }); line(f.dates, 60, 106, 20, { font: REG, weight: 400, color: '#a9a9b8', w: 640 }); mark(868, 44, 156); rect(60, 132, 960, 2, 'rgba(255,255,255,.12)'); line(f.title, 60, 246, 76, { w: 900 }); poly([[68, 290], [128, 290], [120, 300], [60, 300]], RED); line(f.circuit, 148, 302, 24, { font: REG, weight: 400, color: '#c4c4d0', w: 800 });
      const wheel = (x, y, r, k, l) => { c.beginPath(); c.arc(x, y, r, 0, 7); fill(rad(x, y, r, [0, '#23232c'], [0.6, '#17171e'], [0.95, '#0b0b10'], [1, '#33333e'])); c.fill(); c.strokeStyle = k; c.lineWidth = r * 0.09; c.beginPath(); c.arc(x, y, r * 0.86, 0, 7); c.stroke(); c.strokeStyle = 'rgba(255,255,255,.12)'; c.lineWidth = 2; for (let i = 0; i < 16; i++) { const q = (i * Math.PI) / 8; c.beginPath(); c.moveTo(x + Math.cos(q) * r * 0.5, y + Math.sin(q) * r * 0.5); c.lineTo(x + Math.cos(q) * r * 0.72, y + Math.sin(q) * r * 0.72); c.stroke(); } line(l, x, y + r * 0.2, r * 0.56, { align: 'center', color: k }); };
      [['H', 'Hard', '#ffffff', f.h, 1], ['M', 'Medium', '#ffd90f', f.m, 2], ['S', 'Soft', '#f5313d', f.s, 3]].forEach(([l, n, k, v, i]) => { const y = 463 + (i - 1) * 247; rect(60, y - 124, 960, 2, 'rgba(255,255,255,.12)'); wheel(158, y, 98, k, l); line(`${tr('Dry')} - 0${i}`, 300, y - 52, 18, { font: REG, weight: 400, sp: 0.16, color: '#a9a9b8' }); line(tr(n), 300, y + 18, 66, { color: k }); c.save(); c.globalAlpha = 0.6; for (let q = 0; q < 24; q++) { const x = 300 + q * 23.4; if (i === 1) { rect(x, y + 52, 17, 5, k); rect(x + 6, y + 63, 17, 5, k); } else if (i === 2) poly([[x + 7, y + 52], [x + 17, y + 52], [x + 10, y + 68], [x, y + 68]], k); else { c.strokeStyle = k; c.lineWidth = 4; c.beginPath(); c.moveTo(x, y + 52); c.lineTo(x + 9, y + 60); c.lineTo(x, y + 68); c.stroke(); } } c.restore(); line(f.unit, 1020, y - 24, 16, { font: REG, weight: 400, sp: 0.12, align: 'right', color: '#a9a9b8' }); line(v || '-', 1020, y + 28, 56, { align: 'right', color: k, w: 170 }); });
      rect(60, 1082, 960, 2, 'rgba(255,255,255,.12)'); line(tr('Wet weather options'), 60, 1124, 18, { font: REG, weight: 400, sp: 0.14, color: '#a9a9b8' }); wheel(112, 1188, 48, '#2fc65b', 'I'); line(tr('Intermediate'), 184, 1200, 34, { color: '#2fc65b' }); wheel(610, 1188, 48, '#3f97ff', 'W'); line(tr('Full wet'), 682, 1200, 34, { color: '#3f97ff' }); rect(60, 1272, 960, 2, 'rgba(255,255,255,.12)'); line(d.lang === 'es' ? "Campeonato CM'S F1" : "CM'S F1 World Championship", 60, 1310, 20, { font: REG, weight: 400, color: '#a9a9b8' });
    },
    calendar() {
      rect(0, 0, W, h, DARK); mark(400, 30, 280); const r = String(f.rows).split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((l) => l[1]).slice(0, 30), half = Math.ceil(r.length / 2) || 1, rh = Math.min(82, 760 / half), y0 = 290;
      r.forEach(([date, gp, circ, sp], i) => { const cc = Math.floor(i / half), x = 78 + cc * 462, y = y0 + (i % half) * rh, on = /^s/i.test(sp ?? ''); if (on) { rect(x, y, 462, rh, lin(x, 0, x + 462, 0, cc ? [0, DARK] : [0, DARK], [0.55, '#5a0803'], [1, '#c20a02'])); const sx = cc ? x + 462 : x - 34; rect(sx, y, 34, rh, RED); line('S', sx + 17, y + rh * 0.62, 28, { align: 'center' }); } c.strokeStyle = 'rgba(255,255,255,.65)'; c.lineWidth = 1.5; c.strokeRect(x, y, 462, rh); c.save(); c.translate(x + 30, y + rh / 2 + 24); c.rotate(-Math.PI / 2); line(String(i + 1).padStart(2, '0'), 0, 0, 30, { font: REG, weight: 400, color: 'rgba(255,255,255,.35)' }); c.restore(); line(`${tr('Round')} ${i + 1}${circ ? `  |  ${circ}` : ''}`, x + 164, y + rh * 0.36, 16, { font: REG, weight: 400, w: 286 }); line(gp, x + 164, y + rh * 0.78, 30, { font: REG, weight: 700, w: 286 }); line(date || 'A conf.', x + 48, y + rh * 0.78, 24, { font: REG, weight: 700, w: 104 }); });
      if (r.some((x) => /^s/i.test(x[3] ?? ''))) { const y = y0 + half * rh; rect(385, y + 8, 310, 38, RED); line(`S  ${tr('Sprint race')}`, W / 2, y + 36, 26, { font: REG, weight: 700, align: 'center' }); }
      [1192, 1236].forEach((y, i) => { poly([[0, y], [225 - i * 42, y], [187 - i * 42, y + 38], [0, y + 38]], RED); poly([[W, y], [935 - i * 42, y], [897 - i * 42, y + 38], [W, y + 38]], RED); }); line(f.title, W / 2, 1276, 96, { align: 'center', w: 600 });
    },
    article() {
      const a = col, b = teamBg(p1?.color ?? deep(a, 0.5)); rect(0, 0, W, h, lin(0, 0, W, 0, [0, mix(a, '#2a2230', 0.35)], [0.5, mix(a, '#4a4658', 0.6)], [1, b])); diag(200, 700, 90, 'rgba(255,255,255,.08)'); diag(520, 700, 200, 'rgba(255,255,255,.06)');
      if (photo) cover(photo, 30, 0, W - 30, h, d); else if (p1) { person(p1, 500, 150, 640, 1030, { side: 'izquierda' }); person(p0, 30, 130, 640, 1050, { side: 'derecha' }); } else person(p0, 160, 110, 760, 1100);
      cut(0, '#060608', 0.42, 0.8); rect(0, 0, 30, h, acc); mark(78, 58, 160); let y = 1160; y -= T(f.title, { x: 78, y, w: 940, h: 380, size: 104, up: true, lh: 0.95 });
      const q = (x, yy, flip) => { c.save(); c.translate(x, yy); if (flip) { c.translate(94, 74); c.rotate(Math.PI); } c.strokeStyle = acc; c.lineWidth = 9; [0, 52].forEach((o) => { c.beginPath(); c.moveTo(o + 42, 5); c.lineTo(o + 14, 5); c.quadraticCurveTo(o + 5, 5, o + 5, 16); c.lineTo(o + 5, 69); c.lineTo(o + 42, 69); c.moveTo(o + 42, 23); c.lineTo(o + 23, 23); c.lineTo(o + 23, 51); c.lineTo(o + 42, 51); c.stroke(); }); c.restore(); }; q(78, y - 104); if (f.tag) { c.font = `700 30px ${REG}`; const w = c.measureText(f.tag.toUpperCase()).width + 62; c.strokeStyle = '#fff'; c.lineWidth = 3; c.beginPath(); c.roundRect(220, y - 100, w, 66, 8); c.stroke(); line(f.tag, 251, y - 56, 30, { font: REG, weight: 700 }); }
      q(78, 1204, true); line(f.who || p0?.name, 206, 1240, 38, { color: acc, w: 780 }); line(f.sub, 206, 1276, 28, { font: REG, weight: 400, italic: true, w: 780 });
    },
    poster() {
      rect(0, 0, W, h, DARK); if (photo) cover(photo, 0, 0, W, 960, d); else { rect(0, 0, W, 960, rad(W / 2, 380, 760, [0, '#8a0d08'], [0.6, '#3a0a10'], [1, DARK])); [[-200, 60], [100, 160], [500, 40], [700, 190]].forEach(([x, t]) => diag(x, 960, t, 'rgba(255,255,255,.05)', 0, 960)); } rect(0, 560, W, 420, lin(0, 560, 0, 960, [0, rgba(DARK, 0)], [1, DARK]));
      if (d.track?.d) { const vb = d.track.viewBox.split(/[\s,]+/).map(Number), big = !photo, bw = big ? 780 : 260, bh = big ? 720 : 150, y = big ? 210 : 900, k = Math.min(bw / vb[2], bh / vb[3]); c.save(); c.translate(W / 2 - (vb[2] * k) / 2, y + (bh - vb[3] * k) / 2); c.scale(k, k); c.translate(-vb[0], -vb[1]); c.lineJoin = 'round'; const q = new Path2D(d.track.d); c.strokeStyle = '#fff'; c.lineWidth = (big ? 26 : 12) / k; c.stroke(q); c.strokeStyle = big ? '#5a0c0e' : DARK; c.lineWidth = (big ? 14 : 5) / k; c.stroke(q); c.restore(); }
      line(round, W / 2, 1112, 26, { font: REG, weight: 400, sp: 0.3, align: 'center' }); line(ev, W / 2, 1184, 78, { align: 'center', w: 960 }); line(f.circuit, W / 2, 1226, 32, { font: REG, weight: 700, align: 'center', w: 900 }); mark(f.sub ? 390 : 480, 1244, 120); line(f.sub, 540, 1304, 46, { italic: true, font: REG, weight: 700, w: 480 });
    },
    notice() {
      rect(0, 0, W, h, '#fff'); const R = (t, x, y, s, o = {}) => line(t, x, y, s, { font: 'Arial, Helvetica, sans-serif', weight: 400, color: '#111', up: false, ...o }); mark(70, 52, 120, DARK); mark(890, 52, 120, RED); R("CAMPEONATO CM'S F1", W / 2, 94, 24, { align: 'center', color: '#444' }); R(`GRAN PREMIO DE ${ev.toUpperCase()}`, W / 2, 176, 34, { align: 'center', weight: 700, w: 900 }); R(f.dates, W / 2, 210, 24, { align: 'center', weight: 700, w: 900 }); rect(70, 236, 940, 2, '#333');
      [['De', 'Los comisarios', 272], ['Para', `El jefe de equipo${p0?.team ? `, ${p0.team}` : ''}`, 304]].forEach(([a, b, y]) => { R(a, 82, y, 22, { weight: 700 }); R(b, 212, y, 22, { w: 480 }); }); [['Documento', f.doc, 272], ['Fecha', new Date().toLocaleDateString('es-AR'), 304], ['Hora', f.time, 336]].forEach(([a, b, y]) => { R(a, 720, y, 22, { weight: 700 }); R(b, 860, y, 22, { w: 150 }); }); rect(70, 360, 940, 2, '#333');
      const B = (t, o) => block(c, t, { font: 'Arial, Helvetica, sans-serif', weight: 400, color: '#111', size: 23, min: 13, lh: 1.32, ...o }); let y = 384; y += B('Los comisarios, habiendo recibido un informe del director de carrera, analizaron lo siguiente y determinan:', { x: 82, y, w: 916, h: 80 }) + 22;
      [['Piloto', p0 ? `${p0.num ?? ''}${p0.num != null ? ' - ' : ''}${p0.name}` : ''], ['Equipo', p0?.team], ['Sesión', f.ses], ['Hecho', f.fact], ['Infracción', f.rule], ['Decisión', f.decision], ['Motivo', f.reason]].forEach(([a, b]) => { if (!b) return; R(a, 82, y + 20, 23, { weight: 700 }); y += B(b, { x: 230, y, w: 768, h: a === 'Motivo' ? Math.max(60, 1080 - y) : 130, weight: 400 }) + 14; }); B('Los equipos tienen derecho a apelar las decisiones de los comisarios según el reglamento de la liga.', { x: 230, y: Math.min(y + 6, 1090), w: 768, h: 60, size: 20, color: '#444' }); String(f.sign).split('\n').slice(0, 6).forEach((t, i) => R(t, i % 2 ? 580 : 82, 1200 + Math.floor(i / 2) * 44, 22, { weight: 700, w: 420 }));
    },
    // Miniatura «onboard pole lap» (medidas del PSD que pasó el usuario, 1920 × 1080). `sprint`: la variante de la clasificación sprint
    onboard() {
      const es = d.lang === 'es', who = p0?.name ?? '', drv = d.type === 'onboard', blue = teamBg(d.color || p0?.color || '#4883d0');
      if (photo) cover(photo, 0, 0, W, h, d);
      else { // sin captura: el trazado del circuito sobre el color del equipo
        rect(0, 0, W, h, lin(0, 0, W, h, [0, mix(blue, '#0b0b12', 0.86)], [1, mix(blue, '#0b0b12', 0.55)])); stripes();
        if (d.track?.d) { const vb = d.track.viewBox.split(/[\s,]+/).map(Number), k = Math.min((drv ? 1080 : 1500) / vb[2], 470 / vb[3]); c.save(); c.translate((drv ? 680 : W / 2) - (vb[2] * k) / 2, 435 - (vb[3] * k) / 2); c.scale(k, k); c.translate(-vb[0], -vb[1]); c.lineJoin = 'round'; const q = new Path2D(d.track.d); c.strokeStyle = 'rgba(255,255,255,.9)'; c.lineWidth = 20 / k; c.stroke(q); c.strokeStyle = mix(blue, '#0b0b12', 0.72); c.lineWidth = 9 / k; c.stroke(q); c.restore(); }
      }
      rect(1380, 0, 540, h, lin(1380, 0, W, 0, [0, rgba(mix(blue, '#000000', 0.45), 0)], [0.5, rgba(mix(blue, '#000000', 0.18), 0.35)], [1, rgba(blue, 0.66)]));
      const k = 90 / 484; if (logo) mark(960 - (864 * k * 1.3) / 2, 90 - 45 * 1.3, 864 * k * 1.3);
      const bars = (a) => a.forEach((q) => poly(q, RED));
      bars([[[0, 45], [692, 45], [662, 89], [0, 89]], [[0, 96], [651, 96], [606, 136], [0, 138]]]);
      if (drv && p0) { // la foto a 1261 px de ancho, como en la original; dibujado, el casco ocupa lo mismo que la cabeza
        const real = shot(p0, 'cuerpo'), own = real && real.kind !== 'cabeza', at = own ? [960, 30, 1261, 1050] : [700, 60, 1800, 1020];
        person({ ...p0, dx: ((p0.dx ?? 0) * W) / at[2], dy: ((p0.dy ?? 0) * h) / at[3] }, ...at, { wide: own ? 1261 : 0 });
      }
      bars([[[1320, 45], [W, 45], [W, 89], [1278, 89]], [[1272, 96], [W, 96], [W, 138], [1231, 136]]]);
      rect(0, 650, W, 430, lin(0, 650, 0, h, [0, rgba('#15151f', 0)], [0.16, rgba('#15151f', 0.14)], [0.36, rgba('#15151f', 0.5)], [0.58, rgba('#15151f', 0.66)], [0.74, rgba('#15151f', 0.9)], [0.86, '#15151f'], [1, '#15151f']));
      const X = 41, room = drv ? 1425 : 1838, big = (t, y, size, sp) => { c.save(); if ('letterSpacing' in c) c.letterSpacing = `${sp * size}px`; line(t, X, y, size, { w: room }); c.restore(); };
      if (d.sprint) {
        c.save(); c.transform(1, 0, -0.35, 1, 0, 0); line('Sprint', 960 + 0.35 * 205, 254, 96, { align: 'center', w: 460 }); c.restore();
        big(f.l1 || (es ? 'Clasificación sprint' : 'Sprint qualifying'), 804, 102, -0.007); big(f.l2 || (es ? 'Vuelta de pole' : 'Pole lap'), 937, 175, -0.007);
      } else { big(f.l1 || (es || !who ? who : `${who}${/s$/i.test(who) ? "'" : "'s"}`), 835, 117, -0.007); big(f.l2 || (es ? 'Onboard de la pole' : 'Onboard pole lap'), 937, 117, 0.04); }
      const t = [...ev.toUpperCase().normalize('NFD')], n = t.filter((q) => !/[\u0300-\u036f]/.test(q)).length, step = Math.min(78.4, (room - 38) / Math.max(1, n - 1)), g = Math.min(1, step / 50); let i = -1;
      c.strokeStyle = '#e4ff5c'; c.lineWidth = 7.6 * g; c.lineCap = 'butt'; c.lineJoin = 'miter';
      for (const q of t) { if (!/[\u0300-\u036f]/.test(q)) i++; for (const l of (TECH[q] ?? '').split('|')) { const v = l.split(' ').map(Number); if (v.length < 4) continue; c.beginPath(); for (let j = 0; j < v.length; j += 2) { let a = v[j], b = v[j + 1]; const o = j === 0 ? 2 : j === v.length - 2 ? j - 2 : -1; if (o >= 0) { const e = 3.8, ax = (a - v[o]) * 7.6, ay = (b - v[o + 1]) * 7.75, m = Math.hypot(ax, ay) || 1; a += (ax / m) * e / 7.6; b += (ay / m) * e / 7.75; } c.lineTo(X + 3.8 + i * step + a * 7.6 * g, 1013 - (6 - b) * 7.75 * g - 3.8 * g); } c.stroke(); } }
    },
    // Sólo el piloto, sin fondo (grilla de la previa)
    retrato() { person(p0, 0, 40, W, h - 40, { side: p0?.photos?.brazos ? 'brazos' : d.side ?? 'cuerpo' }); // en la grilla, con los brazos cruzados si está cargada
    },
    number() {
      rect(0, 0, W, h, '#101016'); dots('rgba(255,255,255,.035)', 18, 2); const n = String(f.big || p0?.num || ''); c.save(); c.transform(1, 0, -0.18, 1, 120, 0); c.font = `900 700px ${BLACK}`; const k = Math.min(1, 860 / c.measureText(n).width); c.font = `900 ${700 * k}px ${BLACK}`; c.textAlign = 'center'; const y = H / 2 + 250 * k; c.lineJoin = 'round'; c.strokeStyle = acc; c.lineWidth = 30 * k; c.strokeText(n, W / 2, y); c.fillStyle = '#fff'; c.fillText(n, W / 2, y); c.restore(); line(p0?.name, W / 2, 1240, 54, { align: 'center', w: 900 }); mark(462, 60, 156);
    },
  };
  D.teams = D.standings; D.onboard0 = D.onboard;
  if (PLACAS_MAS[d.type]) Object.assign(D, dibujosMas({ c, W, h, f, d, pp, p0, p1, rows, rows2, photo, photos: (d.photos ?? []).map((s) => im.get(s)), im, col, acc, ev, round, gp, tr, logo, T, rect, poly, lin, rad, line, mark, teamLogo, dots, diag, stripes, clip, cover, person, face, change, header, deep, mix, names, teamBg, tinted }));
  c.lineJoin = 'round'; D[d.type]();
  cv.width = W; cv.height = h; cv.getContext('2d').drawImage(off, 0, 0); return cv;
}
