"""Arma la maqueta 3D de un circuito para la previa: public/previa/mapas/<slug>.json
Entrada: raw/<slug>.pkl (get.py: edificios, calles, agua y verde de Overture Maps / OpenStreetMap), f1.geojson (trazados con
coordenadas, bacinger/f1-circuits, MIT), layouts.json (trazado que usa la liga: de ahí salen la línea de largada y el sentido) y el
relieve de AWS Terrain Tiles. Todo va en metros enteros desde el centro del circuito (x = este, y = norte).
Uso: python3 maqueta.py <carpeta de trabajo> <carpeta de salida> slug=id [slug=id …]"""
import json, math, os, pickle, sys, urllib.request, io
import numpy as np, shapely
from shapely.geometry import Polygon, box, LineString
from shapely.ops import unary_union
from PIL import Image

W, OUT = sys.argv[1], sys.argv[2]
GEO = {f['properties']['id']: f for f in json.load(open(f'{W}/f1.geojson'))['features']}
LAY = json.load(open(f'{W}/layouts.json'))
R, N = 2400, 81
MAXB = 5200

def spline(p, step):
    """Catmull-Rom centrípeta: no hace rulos cuando los puntos están a distancias muy distintas."""
    p = np.asarray(p, float); n = len(p); out = []
    for i in range(n):
        q = [p[i - 1], p[i], p[(i + 1) % n], p[(i + 2) % n]]; t = [0.]
        for j in range(3): t.append(t[-1] + max(1e-3, np.hypot(*(q[j + 1] - q[j])) ** .5))
        k = max(1, int(np.hypot(*(q[2] - q[1])) / step) + 1)
        for u in t[1] + (t[2] - t[1]) * np.arange(k) / k:
            m = lambda a, b, x, y: a * (y - u) / (y - x) + b * (u - x) / (y - x)
            A = [m(q[j], q[j + 1], t[j], t[j + 1]) for j in range(3)]
            out.append(m(m(A[0], A[1], t[0], t[2]), m(A[1], A[2], t[1], t[3]), t[1], t[2]))
    return np.array(out)

def resample(p, n):
    q = np.vstack([p, p[:1]]); s = np.r_[0, np.cumsum(np.hypot(*np.diff(q, axis=0).T))]
    u = np.arange(n) / n * s[-1]
    return np.c_[np.interp(u, s, q[:, 0]), np.interp(u, s, q[:, 1])], s[-1]

def align(real, lay, n=360):
    """Corre y da vuelta `real` para que arranque en la línea y vaya para el lado de `lay` (sólo giro y escala, sin espejar)."""
    L, _ = resample(np.asarray(lay, float) * [1, -1], n); z = L[:, 0] + 1j * L[:, 1]; z = z - z.mean(); best = None
    for rev in (0, 1):
        A, _ = resample(real[::-1] if rev else real, n); w = A[:, 0] + 1j * A[:, 1]; w = w - w.mean()
        c = np.abs(np.fft.ifft(np.fft.fft(z) * np.conj(np.fft.fft(w)))); k = int(c.argmax()); q = c[k] / math.sqrt((abs(z) ** 2).sum() * (abs(w) ** 2).sum())
        # c[k] = |sum z[j+k]·conj(w[j])| / n → w[j] ↔ z[j+k]; z[0] ↔ w[-k]
        if best is None or q > best[0]: best = (q, rev, (-k) % n)
    q, rev, k = best; A = real[::-1] if rev else real; B, _ = resample(A, 3600)
    return np.roll(B, -k * 10, axis=0), q

def tile(z, x, y, cache={}):
    if (z, x, y) not in cache:
        cache[z, x, y] = np.asarray(Image.open(io.BytesIO(urllib.request.urlopen(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png', timeout=30).read())).convert('RGB'), float) @ [256, 1, 1 / 256] - 32768
    return cache[z, x, y]

def height(lon, lat, z=13):
    n = 2 ** z * 256; X = (lon + 180) / 360 * n; r = np.radians(lat); Y = (1 - np.log(np.tan(r) + 1 / np.cos(r)) / math.pi) / 2 * n
    out = np.zeros(X.shape)
    for i in np.ndindex(X.shape):
        x, y = X[i] - .5, Y[i] - .5; x0, y0 = int(x), int(y); fx, fy = x - x0, y - y0
        g = lambda a, b: tile(z, a // 256, b // 256)[b % 256, a % 256]
        out[i] = (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy
    return out

def flat(pts):  # enteros, cada punto como diferencia con el anterior
    p = np.rint(np.asarray(pts)).astype(int); d = np.vstack([p[:1], np.diff(p, axis=0)]); return d.ravel().tolist()
def polys(g):
    if g.is_empty: return []
    return [q for q in (g.geoms if hasattr(g, 'geoms') else [g]) if q.geom_type == 'Polygon' and q.area > 0]
def rings(g, tol, amin):
    return [[flat(r.coords[:-1]) for r in [q.exterior, *q.interiors] if len(r.coords) > 3 and (r is q.exterior or Polygon(r).area > amin)] for q in polys(g.simplify(tol)) if q.area > amin]

GREEN = {'park', 'golf', 'recreation', 'forest', 'grass', 'shrub', 'wood', 'horticulture'}
def bake(slug, gid):
    d = pickle.load(open(f'{W}/raw/{slug}.pkl', 'rb')); lo, la = d['c']; kx, ky = 111320 * math.cos(math.radians(la)), 111320
    def geo(r):
        g = shapely.from_wkb(r['geometry']); return shapely.transform(g, lambda a: np.c_[(a[:, 0] - lo) * kx, (a[:, 1] - la) * ky])
    fix = lambda g: g if g.is_valid else g.buffer(0)
    area = box(-R, -R, R, R)
    c = np.array(GEO[gid]['geometry']['coordinates'], float)[:, :2]; c = (c - [lo, la]) * [kx, ky]
    if np.hypot(*(c[0] - c[-1])) < 1: c = c[:-1]
    tr = spline(c, 6); lay = LAY.get(slug); q = 0
    if lay: tr, q = align(tr, lay)
    tr, L = resample(tr, 420)
    ring = LineString(np.vstack([tr, tr[:1]])); road = ring.buffer(16)
    water = unary_union([fix(geo(r)) for r in d[1] if shapely.from_wkb(r['geometry']).geom_type.endswith('Polygon') and r.get('class') not in ('swimming_pool', 'drain', 'ditch')] or [Polygon()]).intersection(area)
    inside = Polygon(tr).buffer(0)
    core = unary_union([inside.buffer(90).simplify(8), ring.buffer(130)])
    gs = [fix(geo(r)) for t in (2, 4) for r in d[t] if shapely.from_wkb(r['geometry']).geom_type.endswith('Polygon') and (r['subtype'] in GREEN or r.get('class') in GREEN) and r.get('class') not in ('pitch', 'track')]
    green = unary_union([g for g in gs if g.area > 1500] + ([] if slug in STREET else [core])).intersection(area).buffer(4).buffer(-4).difference(water)
    wood = unary_union([fix(geo(r)) for t in (3, 4) for r in d[t] if r['subtype'] == 'forest' and shapely.from_wkb(r['geometry']).geom_type.endswith('Polygon')] or [Polygon()]).intersection(green)
    B = []
    for r in d[0]:
        g = geo(r)
        if g.geom_type == 'MultiPolygon': g = max(g.geoms, key=lambda x: x.area)
        if g.geom_type != 'Polygon' or g.area < 45: continue
        x, y = g.centroid.x, g.centroid.y
        if max(abs(x), abs(y)) > R - 20 or g.intersects(road): continue
        h = r['height'] or (r['num_floors'] or 0) * 3.3 or (7 + min(9, g.area / 220) + (hash((int(x), int(y))) % 5))
        s = g.simplify(1.6)
        if s.geom_type != 'Polygon' or len(s.exterior.coords) < 4: continue
        B.append((min(h, 400) ** 1.3 * math.sqrt(g.area) / (400 + ring.distance(g)), max(4, round(min(h, 400))), s))
    B.sort(key=lambda b: -b[0]); B = B[:MAXB]
    wide = {'motorway': 13, 'trunk': 12, 'primary': 10, 'secondary': 9, 'tertiary': 8, 'residential': 6, 'unclassified': 6, 'living_street': 5, 'service': 4, 'motorway_link': 7, 'trunk_link': 7, 'primary_link': 6}
    rd = []
    for r in d[5]:
        k = wide.get(r.get('class'))
        if not k or r['subtype'] != 'road': continue
        g = geo(r).intersection(area).difference(road)
        for l in (g.geoms if hasattr(g, 'geoms') else [g]):
            if l.geom_type == 'LineString' and l.length > (60 if k < 6 else 25): rd.append((k, flat(l.simplify(3).coords)))
    rd.sort(key=lambda r: -r[0]); rd = rd[:7000]
    ax = np.linspace(-R, R, N); X, Y = np.meshgrid(ax, ax); E = height(lo + X / kx, la + Y / ky)
    E = np.maximum(E, -30)
    ix = np.clip(((tr + R) / (2 * R) * (N - 1)), 0, N - 1.001); i0 = ix.astype(int); f = ix - i0
    e = lambda a, b: E[i0[:, 1] + b, i0[:, 0] + a]
    tz = (e(0, 0) * (1 - f[:, 0]) + e(1, 0) * f[:, 0]) * (1 - f[:, 1]) + (e(0, 1) * (1 - f[:, 0]) + e(1, 1) * f[:, 0]) * f[:, 1]
    k = np.ones(15) / 15; tz = np.convolve(np.r_[tz[-7:], tz, tz[:7]], k, 'valid'); base = float(tz.min())
    o = {'slug': slug, 'lat': round(la, 4), 'lon': round(lo, 4), 'R': R, 'n': N, 'len': round(L), 'fit': round(float(q), 3), 'climb': round(float(tz.max() - tz.min()), 1),
         'track': np.rint(tr * 10).astype(int).ravel().tolist(), 'tz': np.rint((tz - base) * 10).astype(int).tolist(), 'elev': np.rint(E - base).astype(int).ravel().tolist(),
         'water': rings(water, 4, 300), 'green': rings(green, 5, 800), 'wood': rings(wood, 9, 3000),
         'roads': [[k, *p] for k, p in rd], 'b': [[h, *flat(s.exterior.coords[:-1])] for _, h, s in B]}
    s = json.dumps(o, separators=(',', ':')); open(f'{OUT}/{slug}.json', 'w').write(s)
    print(f"{slug:32} fit {q:.3f} largo {L:.0f} desnivel {o['climb']} edif {len(B)} calles {len(rd)} agua {len(o['water'])} verde {len(o['green'])} {len(s)//1024} KB", flush=True)

STREET = {'montecarlo', 'baku', 'marina-bay', 'las-vegas', 'jeddah'}
for a in sys.argv[3:]:
    bake(*a.split('='))
