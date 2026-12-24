"""Arma el modelo de entrada (GLB + ajustes) de un circuito de CM'S F1 para el conversor de pistas del simulador
(scripts/tracks/build_blender_track.py de LibreCorsa), a partir de los datos de la página: public/previa/mapas/<slug>.json
(trazado, alturas, edificios, verde, agua y calles reales) o, en los inventados, sólo el dibujo del trazado.
Todo el modelo es propio: no se copia ninguna pista de LibreCorsa.
Uso: python armar.py <salida> <slug> [<slug> …]     (datos de cada circuito en circuitos.json)"""
import io, json, math, os, struct, sys
import numpy as np, shapely, mapbox_earcut as earcut
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from scipy.interpolate import splev, splprep
from scipy.ndimage import gaussian_filter, gaussian_filter1d, maximum_filter1d
from scipy.spatial import cKDTree
from shapely.geometry import LineString, MultiPoint, Polygon
from shapely.ops import unary_union

HERE = os.path.dirname(os.path.abspath(__file__)); WEB = os.path.join(HERE, '../../web')
CFG = json.load(open(os.path.join(HERE, 'circuitos.json'), encoding='utf-8'))
FONT = os.path.join(HERE, 'fuente.ttf')
STEP = 2.0; KERB = 1.3
rng = np.random.default_rng(7)
sm1 = lambda a, m: gaussian_filter1d(np.asarray(a, float), m / STEP, mode='wrap')
sstep = lambda t: (lambda u: u * u * (3 - 2 * u))(np.clip(t, 0, 1))

# ───────── Texturas (dibujadas acá) ─────────
def noise(n, scales):
    a = np.zeros((n, n))
    for s, w in scales:
        b = gaussian_filter(rng.standard_normal((n, n)), s, mode='wrap'); a += w * b / b.std()
    return a
def tint(a, rgb, amp):
    return Image.fromarray(np.clip(np.array(rgb)[None, None] * (1 + amp * a[..., None]), 0, 255).astype(np.uint8))
def font(px): return ImageFont.truetype(FONT, px)
def tex_board(bg, fg, word):
    im = Image.new('RGB', (1024, 128), bg); d = ImageDraw.Draw(im)
    for k in range(2): d.text((256 + 512 * k, 64), word, font=font(78), fill=fg, anchor='mm')
    d.rectangle((0, 0, 1023, 7), fill=fg); return im
def tex_marker(n):
    im = Image.new('RGB', (128, 160), '#ffffff'); d = ImageDraw.Draw(im); d.rectangle((0, 0, 127, 159), outline='#d0021b', width=8)
    d.text((64, 80), str(n), font=font(58), fill='#111', anchor='mm'); return im
def tex_crowd(accent):
    im = Image.new('RGB', (512, 256), '#3a3d45'); d = ImageDraw.Draw(im); cols = ['#e8e8e8', '#c33', '#2a56c6', '#e0b52c', '#222', '#7a7a7a', accent, '#fff', '#3a8f4a']
    for y in range(8, 256, 16):
        d.rectangle((0, y + 7, 512, y + 9), fill='#6b6f78')
        for x in range(2, 512, 9):
            if rng.random() < .82:
                c = cols[rng.integers(len(cols))]; d.rectangle((x, y - 3, x + 6, y + 6), fill=c); d.ellipse((x + 1, y - 9, x + 5, y - 4), fill='#c99a78')
    return im
def tex_facade(wall, glass):
    im = Image.new('RGB', (256, 256), wall); d = ImageDraw.Draw(im)
    for y in range(4):
        for x in range(4):
            d.rectangle((x * 64 + 14, y * 64 + 14, x * 64 + 50, y * 64 + 48), fill=glass); d.line((x * 64 + 32, y * 64 + 14, x * 64 + 32, y * 64 + 48), fill=wall, width=3)
        d.line((0, y * 64 + 60, 256, y * 64 + 60), fill='#8b8b8b', width=2)
    return im
def tex_garage():
    im = Image.new('RGB', (512, 256), '#d9dce2'); d = ImageDraw.Draw(im); d.rectangle((24, 110, 488, 255), fill='#1b1d22'); d.rectangle((0, 0, 512, 40), fill='#12141a')
    d.text((256, 20), "CM'S F1", font=font(28), fill='#fff', anchor='mm'); d.rectangle((24, 60, 488, 92), fill='#4b6b86'); return im
def tex_tree(palm):
    im = Image.new('RGBA', (512, 512), (38, 62, 24, 0)); d = ImageDraw.Draw(im)
    if palm:
        d.polygon([(244, 512), (268, 512), (262, 150), (250, 150)], fill=(112, 88, 62, 255))
        for a in np.linspace(0, 2 * math.pi, 17):
            L = 190 + rng.random() * 40
            for q in np.linspace(0, 1, 46):
                x, y = 256 + math.cos(a) * L * q, 160 + math.sin(a) * L * q * .62 + 110 * q * q - 20; w = 26 * (1 - q) + 5; g = int(74 + 50 * rng.random())
                d.line((x, y, x + math.cos(a + 1.2) * w, y + abs(math.sin(a + 1.2)) * w + 6, ), fill=(int(g * .62), g, 38, 255), width=5)
        return im
    d.polygon([(238, 512), (274, 512), (264, 260), (248, 260)], fill=(74, 58, 44, 255))
    P = [(256 + rng.normal() * 84, 210 + rng.normal() * 78) for _ in range(900)]
    P = [p for p in P if ((p[0] - 256) / 226) ** 2 + ((p[1] - 205) / 196) ** 2 < 1]; P.sort(key=lambda p: p[1] * -1 + rng.random() * 160)
    for x, y in P:
        r = 13 + rng.random() * 17; l = np.clip(1.18 - (y - 60) / 420 + rng.normal() * .1, .5, 1.35); d.ellipse((x - r, y - r * .8, x + r, y + r * .8), fill=(int(58 * l), int(92 * l), int(34 * l), 255))
    return im

# ───────── GLB ─────────
class Glb:
    def __init__(s):
        s.bin = bytearray(); s.j = {'asset': {'version': '2.0', 'generator': "CM'S F1 armar.py"}, 'scene': 0, 'scenes': [{'nodes': []}], 'nodes': [], 'meshes': [], 'materials': [], 'accessors': [], 'bufferViews': [], 'textures': [], 'images': [], 'samplers': [{'wrapS': 10497, 'wrapT': 10497, 'magFilter': 9729, 'minFilter': 9987}]}; s.m = {}
    def view(s, b, target=None):
        while len(s.bin) % 4: s.bin.append(0)
        v = {'buffer': 0, 'byteOffset': len(s.bin), 'byteLength': len(b)}
        if target: v['target'] = target
        s.bin += b; s.j['bufferViews'].append(v); return len(s.j['bufferViews']) - 1
    def acc(s, a, typ, target):
        a = np.ascontiguousarray(a); ct = {'f': 5126, 'u': 5125}[a.dtype.kind]; x = {'bufferView': s.view(a.tobytes(), target), 'componentType': ct, 'count': len(a) if typ != 'SCALAR' else a.size, 'type': typ}
        if typ == 'VEC3': x['min'], x['max'] = a.min(0).tolist(), a.max(0).tolist()
        s.j['accessors'].append(x); return len(s.j['accessors']) - 1
    def mat(s, name, rgb=(1, 1, 1), rough=.9, metal=0., tex=None, alpha=None, two=False):
        if name in s.m: return
        m = {'name': name, 'pbrMetallicRoughness': {'baseColorFactor': [*rgb, 1], 'roughnessFactor': rough, 'metallicFactor': metal}}
        if two: m['doubleSided'] = True
        if alpha: m['alphaMode'] = alpha; m['alphaCutoff'] = .45
        if tex is not None:
            b = io.BytesIO(); tex.save(b, 'PNG') if tex.mode == 'RGBA' else tex.save(b, 'JPEG', quality=90)
            s.j['images'].append({'bufferView': s.view(b.getvalue()), 'mimeType': 'image/png' if tex.mode == 'RGBA' else 'image/jpeg', 'name': name}); s.j['textures'].append({'sampler': 0, 'source': len(s.j['images']) - 1})
            m['pbrMetallicRoughness']['baseColorTexture'] = {'index': len(s.j['textures']) - 1}
        s.m[name] = len(s.j['materials']); s.j['materials'].append(m)
    def prim(s, V, F, uv, mat, flat=False, N=None):
        """V en este-norte-arriba (z arriba) → glTF (x, arriba, -norte)"""
        V = np.asarray(V, float); F = np.asarray(F, np.int64)
        if flat: V, uv, F = V[F].reshape(-1, 3), (uv[F].reshape(-1, 2) if uv is not None else None), np.arange(F.size).reshape(-1, 3)
        if N is None:
            n = np.cross(V[F[:, 1]] - V[F[:, 0]], V[F[:, 2]] - V[F[:, 0]]); N = np.zeros_like(V)
            for k in range(3): np.add.at(N, F[:, k], n)
        N = N / np.maximum(np.linalg.norm(N, axis=1), 1e-9)[:, None]; g = lambda a: np.c_[a[:, 0], a[:, 2], -a[:, 1]].astype(np.float32)
        N[np.linalg.norm(N, axis=1) < .5] = [0, 0, 1]
        at = {'POSITION': s.acc(g(V), 'VEC3', 34962), 'NORMAL': s.acc(g(N), 'VEC3', 34962)}
        if uv is not None: at['TEXCOORD_0'] = s.acc(np.asarray(uv, np.float32), 'VEC2', 34962)
        return {'attributes': at, 'indices': s.acc(F.astype(np.uint32).ravel(), 'SCALAR', 34963), 'material': s.m[mat]}
    def node(s, name, prims=None, **kw):
        n = {'name': name, **kw}
        if prims: n['mesh'] = len(s.j['meshes']); s.j['meshes'].append({'name': name, 'primitives': prims})
        s.j['scenes'][0]['nodes'].append(len(s.j['nodes'])); s.j['nodes'].append(n)
    def mesh(s, name, V, F, uv, mat, **k):
        if len(F): s.node(name, [s.prim(V, F, uv, mat, **k)])
    def line(s, name, P, closed):
        g = np.c_[P[:, 0], P[:, 2], -P[:, 1]].astype(np.float32); i = np.arange(len(P)); e = np.c_[i, (i + 1) % len(P)].astype(np.uint32)
        if not closed: e = e[:-1]
        s.node(name, [{'attributes': {'POSITION': s.acc(g, 'VEC3', 34962)}, 'indices': s.acc(e.ravel(), 'SCALAR', 34963), 'mode': 1}])
    def save(s, path):
        while len(s.bin) % 4: s.bin.append(0)
        s.j['buffers'] = [{'byteLength': len(s.bin)}]; j = json.dumps({k: v for k, v in s.j.items() if v != []}, separators=(',', ':')).encode(); j += b' ' * (-len(j) % 4)
        with open(path, 'wb') as f: f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(j) + len(s.bin)) + struct.pack('<I4s', len(j), b'JSON') + j + struct.pack('<I4s', len(s.bin), b'BIN\0') + s.bin)

def undo(a, frm=0): return np.cumsum(np.asarray(a[frm:], float).reshape(-1, 2), axis=0)
def rings(groups):
    out = []
    for g in groups:
        r = [undo(x) for x in g]; r = [x for x in r if len(x) > 2]
        if r: p = Polygon(r[0], r[1:]).buffer(0); out.append(p)
    return out

def build(slug, out):
    global rng
    rng = np.random.default_rng(abs(hash(slug)) % 99991 if False else sum(map(ord, slug)))
    C = CFG[slug]; mp = os.path.join(WEB, 'public/previa/mapas', C.get('mapa', slug) + '.json')
    if os.path.exists(mp):
        M = json.load(open(mp)); P0 = np.array(M['track'], float).reshape(-1, 2) / 10; Z0 = np.array(M['tz'], float) / 10; Lm = M['len']
    else:
        M = None; P0 = np.array(C['puntos'], float); Lm = C['largo']; Z0 = np.zeros(len(P0))
    if C.get('invertir'): P0, Z0 = np.roll(P0[::-1], 1, 0), np.roll(Z0[::-1], 1)
    if C.get('inicio'): j = int(C['inicio'] * len(P0)); P0, Z0 = np.roll(P0, -j, 0), np.roll(Z0, -j)  # largada corrida (fracción de la vuelta)
    # Eje suavizado (medio metro de tolerancia: los puntos vienen redondeados) y a paso parejo
    tck, _ = splprep(np.vstack([P0, P0[:1]]).T, per=True, s=len(P0) * C.get('suave', .5) ** 2)
    X = np.c_[tuple(splev(np.linspace(0, 1, 20000, endpoint=False), tck))]; seg = np.r_[0, np.cumsum(np.hypot(*(np.roll(X, -1, 0) - X).T))]; L = seg[-1]; k = Lm / L if M is None else 1; X *= k; seg *= k; L *= k
    N = int(round(L / STEP)); ds = L / N; S = np.arange(N) * ds; Xc = np.vstack([X, X[:1]]); P = np.c_[np.interp(S, seg, Xc[:, 0]), np.interp(S, seg, Xc[:, 1])]
    # Radio mínimo: donde el trazado viene en esquina se abre hasta que un auto de F1 pueda doblar
    rmin = C.get('rmin', 15); w = max(2, int(round(9 / ds)))
    for _ in range(1500):
        t = np.roll(P, -1, 0) - np.roll(P, 1, 0); t /= np.linalg.norm(t, axis=1)[:, None]; tn = np.roll(t, -1, 0); q = abs(sm1((t[:, 0] * tn[:, 1] - t[:, 1] * tn[:, 0]) / ds, 3)) > 1 / rmin
        if not q.any(): break
        m = sm1(np.convolve(np.r_[q[-w:], q, q[:w]].astype(float), np.ones(2 * w + 1), 'same')[w:-w].clip(0, 1), 5)[:, None]; P = P + m * ((np.roll(P, -2, 0) + np.roll(P, 2, 0)) / 2 - P) * .5
    seg = np.r_[0, np.cumsum(np.hypot(*(np.roll(P, -1, 0) - P).T))]; L = seg[-1]; N = int(round(L / STEP)); ds = L / N; S = np.arange(N) * ds; Xc = np.vstack([P, P[:1]]); P = np.c_[np.interp(S, seg, Xc[:, 0]), np.interp(S, seg, Xc[:, 1])]
    for f, r in C.get('horquillas', []):  # [fracción de la vuelta, radio]: horquilla cuyas dos manos están muy juntas, se la infla en vez de achicarla
        from scipy.optimize import least_squares
        h = int(75 / ds); j = np.arange(int(f * N) - h, int(f * N) + h + 1) % N; Q = P[j]; m = len(j)
        def res(x):
            X2 = np.zeros((m, 2)); X2[3:-3] = x.reshape(-1, 2); Y = Q + X2; a = np.arctan2(*np.diff(Y, axis=0).T[::-1]); e = np.linalg.norm(np.diff(Y, axis=0), axis=1); da = (np.diff(a) + math.pi) % (2 * math.pi) - math.pi; k2 = np.convolve(da / ((e[1:] + e[:-1]) / 2), np.ones(3) / 3, 'same')
            return np.r_[60 * np.maximum(0, abs(k2) - 1 / r), .012 * x, .6 * np.diff(X2, 2, axis=0).ravel(), .5 * (e - ds) / ds]
        P[j] = Q + np.pad(least_squares(res, np.zeros((m - 6) * 2), max_nfev=60).x.reshape(-1, 2), ((3, 3), (0, 0)))
    if C.get('horquillas'):
        seg = np.r_[0, np.cumsum(np.hypot(*(np.roll(P, -1, 0) - P).T))]; L = seg[-1]; N = int(round(L / STEP)); ds = L / N; S = np.arange(N) * ds; Xc = np.vstack([P, P[:1]]); P = np.c_[np.interp(S, seg, Xc[:, 0]), np.interp(S, seg, Xc[:, 1])]
    T = np.roll(P, -1, 0) - np.roll(P, 1, 0); T /= np.linalg.norm(T, axis=1)[:, None]; RG = np.c_[T[:, 1], -T[:, 0]]; Tn = np.roll(T, -1, 0)
    K = sm1((T[:, 0] * Tn[:, 1] - T[:, 1] * Tn[:, 0]) / ds, 4)  # izquierda positiva
    # Alturas: relieve real suavizado y con pendiente máxima
    ZC = np.interp(S, np.arange(len(Z0) + 1) * L / len(Z0), np.r_[Z0, Z0[0]]) if M is not None else np.zeros(N)
    if 'alturas' in C: a = np.array(C['alturas'], float); ZC = np.interp(S / L, np.r_[a[:, 0], 1], np.r_[a[:, 1], a[0, 1]])
    ZC = sm1(ZC, C.get('suaveZ', 35)); gmax = C.get('pend', .09)
    for _ in range(400):
        g = np.diff(np.r_[ZC, ZC[0]]) / ds
        if abs(g).max() <= gmax: break
        g2 = np.clip(g, -gmax, gmax); g2 -= g2.mean(); ZC = ZC[0] + np.r_[0, np.cumsum(g2 * ds)][:-1]; ZC = sm1(ZC, 6)
    # Cruce a distinto nivel (Suzuka): la segunda pasada va por arriba
    sub = np.arange(0, N, 2); D = np.linalg.norm(P[sub, None] - P[None, sub], axis=2); dl = abs(S[sub, None] - S[None, sub]); dl = np.minimum(dl, L - dl); D[dl < 80] = np.inf; bridge = None
    ups = []
    while True:  # cada cruce, de a uno
        ij = np.unravel_index(np.argmin(D), D.shape)
        if D[ij] >= 4: break
        a, b = sorted((sub[ij[0]], sub[ij[1]])); up = b if C.get('puente', 'despues') == 'despues' else a; lo = a if up == b else b
        dd = np.minimum(abs(S - S[up]), L - abs(S - S[up])); dlw = np.minimum(abs(S - S[lo]), L - abs(S - S[lo])); mid = (ZC[up] + ZC[lo]) / 2
        ZC = ZC + (mid + 3.6 - ZC[up]) * sstep((330 - dd) / 270) + (mid - 3.4 - ZC[lo]) * sstep((330 - dlw) / 270); ups.append((up, dd)); bridge = (up, lo, dd, dlw) if bridge is None else (up, lo, np.minimum(bridge[2], dd), np.minimum(bridge[3], dlw))
        D[(np.minimum(abs(S[sub, None] - S[up]), 1e9) < 70) & (abs(S[None, sub] - S[lo]) < 70)] = np.inf; D[(abs(S[sub, None] - S[lo]) < 70) & (abs(S[None, sub] - S[up]) < 70)] = np.inf
    GAP = np.interp(S, S[sub], D.min(1), period=L)
    HW = np.full(N, C.get('ancho', 13) / 2); street = C.get('tipo') == 'calle'
    BANK = np.clip(-K * 3.2, -.035, .035); BANK = sm1(BANK, 18)
    for a, b, deg in C.get('peralte', []): BANK += sm1(((S / L > a) & (S / L < b)).astype(float), 14) * math.tan(math.radians(deg)) * -np.sign(K[int((a + b) / 2 * N)])
    corner = sm1((abs(K) > 1 / 260).astype(float), 10) > .05; Kw = sm1(K, 25)
    # Curvas: tramos con radio menor a 200 m
    hot = abs(sm1(K, 8)) > 1 / 200; st = np.flatnonzero(hot & ~np.roll(hot, 1)); turns = []
    for a in st:
        b = a
        while hot[(b + 1) % N] and b - a < N: b += 1
        if (b - a) * ds > 12: turns.append((a, b, float(np.sign(K[np.arange(a, b + 1) % N].sum()))))
    # ── Boxes: del lado de adentro de la vuelta
    area = .5 * np.sum(P[:, 0] * np.roll(P[:, 1], -1) - np.roll(P[:, 0], -1) * P[:, 1]); ps = C.get('boxes') or (-1 if area > 0 else 1)
    pc, GAR = C.get('boxes_a', 17.5), 6.5  # centro de la calle y del centro al frente de los garajes
    ok = lambda i: (-ps * K[i % N] < 1 / 90) and (abs(K[i % N]) < 1 / 75) and GAP[i % N] / 2 > pc + 6
    b0 = a0 = 0
    while b0 * ds < C.get('boxes_antes', 330) and ok(-b0): b0 += 1
    while a0 * ds < C.get('boxes_despues', 270) and ok(a0): a0 += 1
    b0, a0 = max(b0, int(60 / ds)), max(a0, int(60 / ds)); rp = min(int(75 / ds), (a0 + b0) // 4); PI = np.arange(-b0, a0 + 1); t = np.minimum(PI + b0, a0 - PI) / rp; ED = HW[0] + 4.2; pit_c = np.full(N, np.nan); pit_c[PI % N] = ED + (pc - ED) * sstep(t); pitm = np.zeros(N, bool); pitm[PI % N] = True; full = np.zeros(N, bool); full[PI[t >= 1] % N] = True
    G = Glb(); biome = C.get('suelo', 'pasto'); acc_col = C.get('color', '#d0021b')
    base = {'pasto': (84, 112, 48), 'seco': (134, 128, 78), 'arena': (203, 176, 132), 'oliva': (104, 116, 60)}[biome]
    G.mat('Asphalt', (.2, .2, .21), .92, tex=tint(noise(256, [(1, .7), (6, .5)]), (120, 120, 124), .07)); G.mat('PitAsphalt', (1, 1, 1), .92, tex=tint(noise(256, [(1, .7), (8, .4)]), (88, 89, 93), .06)); G.mat('RunoffAsphalt', (1, 1, 1), .92, tex=tint(noise(512, [(1, .6), (9, .6), (30, .4)]), (112, 113, 117), .06))
    G.mat('GrassMat', (1, 1, 1), 1., tex=tint(noise(512, [(1.2, .8), (5, .6), (24, .6)]), base, .13)); G.mat('GravelMat', (1, 1, 1), 1., tex=tint(noise(512, [(1.1, 1), (14, .4)]), (186, 172, 146), .12))
    G.mat('KerbRed', (.62, .03, .04), .65); G.mat('KerbWhite', (.86, .86, .86), .65); G.mat('KerbSecond', tuple(((int(acc_col[i:i + 2], 16) / 255) ** 2.2) for i in (1, 3, 5)), .65); G.mat('Paint', (.88, .88, .88), .6)
    G.mat('Barrier', (1, 1, 1), .6, tex=tex_board('#f2f2f2', '#c4001a', "CM'S F1")); G.mat('BarrierDark', (1, 1, 1), .6, tex=tex_board('#15161c', '#ffffff', "CM'S F1")); G.mat('Concrete', (.62, .62, .6), .9); G.mat('Steel', (.5, .52, .55), .45, .7)
    rgt = lambda sg, i, o: P[i % N] + RG[i % N] * (sg * o)[:, None] if np.ndim(o) else P[i % N] + RG[i % N] * sg * o
    def band(name, idx, closed, sg, inn, ou, zf, mats, lat=1, uvs=(5, 5), pick=None, minw=.05, uvo=None):
        """Franja a lo largo de la pista, del lado sg, entre las distancias inn y ou (por muestra)"""
        idx = np.asarray(idx); m = len(idx); q = np.arange(lat + 1) / lat; i = idx % N; o = inn[i][:, None] + (ou[i] - inn[i])[:, None] * q; V = P[i][:, None] + RG[i][:, None] * (sg * o)[..., None]; z = zf(i, o)
        V = np.dstack([V, z]).reshape(-1, 3); s = (idx * ds)[:, None] * np.ones(lat + 1); uv = np.dstack([(o if uvo is None else uvo * np.ones(m)[:, None]) / uvs[0], s / uvs[1]]).reshape(-1, 2)
        r = np.arange(m if closed else m - 1); r2 = (r + 1) % m; w = ou[i] - inn[i]; keep = np.minimum(w[r], w[r2]) > minw; r, r2 = r[keep], r2[keep]
        if closed and len(uv):  # la última fila repite la primera con la textura seguida
            V = np.vstack([V, V[:lat + 1]]); u2 = uv[:lat + 1].copy(); u2[:, 1] += L / uvs[1]; uv = np.vstack([uv, u2]); r2 = r + 1
        A = (r[:, None] * (lat + 1) + np.arange(lat)); B = (r2[:, None] * (lat + 1) + np.arange(lat)); f = np.stack([A, A + 1, B + 1, A, B + 1, B], -1); f = f.reshape(-1, 3)
        n = np.cross(V[f[:, 1]] - V[f[:, 0]], V[f[:, 2]] - V[f[:, 0]])[:, 2] < 0; f[n] = f[n][:, ::-1]
        if not len(f): return
        if len(mats) == 1: G.mesh(name, V, f, uv, mats[0]); return
        pk = np.repeat(pick(i[r]), lat * 2); G.node(name, [G.prim(V, f[pk == j], uv, mt) for j, mt in enumerate(mats) if (pk == j).any()])
    ev = np.arange(N); road = lambda sg: (lambda i, o: ZC[i][:, None] + sg * o * BANK[i][:, None])
    band('Road', ev, True, 1, -HW, HW, road(1), ['Asphalt'], 6, (13, 13))
    side = {}
    for sg, nm in ((-1, 'L'), (1, 'R')):
        inside = sg * Kw < 0; lim = np.minimum(GAP / 2, np.where(inside | (sg * K < 0), .8 / np.maximum(abs(K), 1e-6), np.inf)) - .5
        outc = sm1((corner & ~inside).astype(float), 22) > .25
        run = np.zeros(N)  # escapatorias: afuera de cada curva, más largas cuanto más rápido se llega
        for a, b, d in turns:
            if d * sg < 0: continue
            c = (a + b) / 2; ln = (b - a) / 2 + 45 / ds; j = np.arange(int(c - ln - 15), int(c + ln + 25)); prev = 0
            while prev < 400 and not hot[(a - 5 - prev) % N]: prev += 5
            run[j % N] = np.maximum(run[j % N], np.interp(prev * ds, [60, 250, 700], [8, 16, 28]))
        run = sm1(run, 16)
        if street: want = np.where(run > 3, HW + 2.2 + run * .32, HW + 1.6); want = np.where(corner & inside, HW + 1.5, want)
        else: want = np.where(run > 2, HW + 6 + run * 1.25, np.where(corner, 13., 15.5))
        wall = sm1(want, 10)
        if sg == ps: w2 = np.where(full, pc + GAR, np.where(pitm, np.nan_to_num(pit_c) + 5.2, 0)); wall = np.maximum(wall, sm1(maximum_filter1d(w2, 5, mode='wrap'), 5)); wall = np.where(pitm, np.maximum(wall, w2), wall)
        wall = np.maximum(np.minimum(wall, lim), HW + .9)
        if bridge: near = np.minimum(bridge[2], bridge[3]); wall = np.where(near < 45, np.minimum(wall, HW + 2.2), wall); wall = np.where(near < 60, wall, sm1(wall, 6))
        kerb = HW + np.where(corner, KERB if not street else .9, 0); kerb = np.minimum(kerb, wall - .3); asf = street or C.get('escape') == 'asfalto'
        ro = np.where(run > 2, HW + 3 + run * (.95 if asf else .22), kerb + (1.6 if not street else 99)); ro = sm1(ro, 6)
        if sg == ps: ro = np.where(pitm, 99, ro)
        ro = np.maximum(kerb, np.minimum(ro, wall)); gr = np.where((run > 6) & (not asf) & ~(pitm & (sg == ps)), np.minimum(ro + run * .85, wall - .5), ro); gr = np.maximum(ro, np.where(sm1((gr > ro + 1).astype(float), 8) > .3, gr, ro))
        ed = HW + KERB; zs = lambda i, o, sg=sg, ed=ed: ZC[i][:, None] + sg * np.minimum(o, ed[i][:, None]) * BANK[i][:, None] - .015 * np.maximum(o - ed[i][:, None], 0)
        side[sg] = dict(wall=wall, z=zs, run=run)
        band(f'Kerb_{nm}', ev, True, sg, HW, kerb, lambda i, o, zs=zs: zs(i, o) + .012 + .02 * np.clip((o - HW[i][:, None]) / KERB, 0, 1), ['KerbRed' if biome != 'arena' else 'KerbSecond', 'KerbWhite'], 1, pick=lambda i: (S[i] // 2).astype(int) % 2)
        band(f'Runoff_{nm}', ev, True, sg, kerb, ro, zs, ['RunoffAsphalt'], 2, (9, 9)); band(f'Gravel_{nm}', ev, True, sg, ro, gr, lambda i, o, zs=zs: zs(i, o) - .01, ['GravelMat'], 2, (4, 4)); band(f'Grass_{nm}', ev, True, sg, gr, wall, zs, ['GrassMat'], 3, (7, 7))
        # Línea blanca del borde
        band(f'Linea_{nm}', ev, True, sg, HW - .22, HW - .06, lambda i, o, zs=zs: zs(i, o) + .008, ['Paint'], 1)
        def wallmesh(name, idx, closed, off, h, mat, thick=.35, uvl=8.):
            idx = np.asarray(idx); i = idx % N; w = off[i]; g = zs(i, w[:, None])[:, 0]; cols = [(w, g - .4, 1.), (w, g + h, 0.), (w + thick, g + h, 0.), (w + thick, g - 1.5, 1.)]
            V = np.stack([np.c_[P[i] + RG[i] * (sg * o)[:, None], z] for o, z, _ in cols], 1); m = len(idx); s = idx * ds / uvl * (-1 if sg > 0 else 1); uv = np.stack([np.c_[s, np.full(m, v)] for _, _, v in cols], 1)
            if closed: V = np.vstack([V, V[:1]]); u = uv[:1].copy(); u[..., 0] += L / uvl * (-1 if sg > 0 else 1); uv = np.vstack([uv, u]); m += 1
            r = np.arange(m - 1)[:, None] * 4 + np.arange(3); f = np.stack([r, r + 1, r + 5, r, r + 5, r + 4], -1).reshape(-1, 3)
            if sg < 0: f = f[:, ::-1]
            G.mesh(name, V.reshape(-1, 3), f, uv.reshape(-1, 2), mat, flat=True)
        wallmesh(f'Wall_{nm}', ev, True, wall, 1.1, 'Barrier' if sg == ps else 'BarrierDark')
        if sg == ps:
            i = PI % N; band('PitLane', PI, False, sg, np.nan_to_num(pit_c) - 4, np.nan_to_num(pit_c) + np.where(full, GAR - .3, 4), lambda i, o, zs=zs: zs(i, o) + .01, ['PitAsphalt'], 3, (9, 9)); pwz = zs(i, pit_c[i][:, None])[:, 0]
            G.line('Track_PitLane', np.c_[P[i] + RG[i] * (sg * pit_c[i])[:, None], pwz + .3], False)
            j = PI[t >= .93]; wallmesh('Wall_Pit', j, False, np.full(N, HW[0] + 4.6), 1.1, 'Barrier', .3); band('Linea_Pit', PI[t >= 1], False, sg, np.full(N, pc - 3.9), np.full(N, pc - 3.75), lambda i, o, zs=zs: zs(i, o) + .02, ['Paint'], 1)
    i0 = np.array([0, 1]); band('LineaLargada', i0, False, 1, -HW, HW, lambda i, o: road(1)(i, o) + .009, ['Paint'], 6)
    # ── Lo de afuera: terraplén, piso con foto pintada, edificios, árboles, tribunas
    outer = {sg: side[sg]['wall'] + .35 for sg in side}; G.mat('Terraplen', (1, 1, 1), 1., tex=tint(noise(256, [(1.2, .8), (5, .6)]), base, .12))
    corr = unary_union([LineString(np.vstack([P, P[:1]])).buffer(float(HW.max()) + 2), *[Polygon(np.vstack([P[a:a + 41], (P[a:a + 41] + RG[a:a + 41] * (sg * outer[sg][a:a + 41])[:, None])[::-1]])).buffer(0) for sg in side for a in range(0, N - 1, 40)]]).buffer(1)
    kd = cKDTree(P); R = 2400 if M else float(abs(P).max() + 900); nE = M['n'] if M else 2; E = np.array(M['elev'], float).reshape(nE, nE) if M else np.zeros((2, 2)); E = gaussian_filter(E, .7) if M else E
    if C.get('plano'): E = np.zeros_like(E)
    low = ZC if not bridge else np.where(bridge[2] < 75, np.nan, ZC); good = np.flatnonzero(~np.isnan(low))
    def dem(Q):
        u = np.clip((Q + R) / (2 * R) * (nE - 1), 0, nE - 1.001); i = u.astype(int); f = u - i; e = lambda a, b: E[i[:, 1] + b, i[:, 0] + a]
        return (e(0, 0) * (1 - f[:, 0]) + e(1, 0) * f[:, 0]) * (1 - f[:, 1]) + (e(0, 1) * (1 - f[:, 0]) + e(1, 1) * f[:, 0]) * f[:, 1]
    kd2 = cKDTree(P[good]); lowest = low[good]
    def ground(Q):
        d, j = kd2.query(Q, k=48); w = 1 / np.maximum(d, 2) ** 4; tz = (w * lowest[j]).sum(1) / w.sum(1); mn = np.where(d < d[:, :1] + 30, lowest[j], 1e9).min(1); d0 = d[:, 0]; tz = np.minimum(tz, mn + 1.0)
        return tz - 1.6 + (np.maximum(dem(Q), -3 + lowest.min()) + 1.0 - (tz - 1.6)) * sstep((d0 - 60) / 160)
    for sg, nm in ((-1, 'L'), (1, 'R')):
        o = outer[sg]; wid = np.minimum(14., np.maximum(np.minimum(GAP / 2, np.where(sg * K < 0, .95 / np.maximum(abs(K), 1e-6), 99)) - o, 0)); e = P + RG * (sg * (o + wid))[:, None]; ez = np.minimum(ground(e) - .3, side[sg]['z'](ev, o[:, None])[:, 0])
        if bridge: ez = np.where(bridge[2] < 75, side[sg]['z'](ev, o[:, None])[:, 0] - 1.2, ez); wid = np.where(bridge[2] < 75, .06, wid)
        z0 = side[sg]['z'](ev, o[:, None])[:, 0] - .05; band(f'Terraplen_{nm}', ev, True, sg, o, o + wid, lambda i, oo, z0=z0, ez=ez, o=o, wid=wid: z0[i][:, None] + (ez - z0)[i][:, None] * np.clip((oo - o[i][:, None]) / np.maximum(wid[i][:, None], .05), 0, 1), ['Terraplen'], 1, (7, 7), minw=.01)
    if bridge:  # tablero del puente
        for u, (_, dd) in enumerate(ups):
            j = np.flatnonzero(dd < 76); j = j if len(j) and j[-1] - j[0] < N / 2 else np.r_[j[j > N / 2], j[j < N / 2] + N]; w = np.maximum(outer[1], outer[-1]) + .1; band(f'Puente{u or ""}', j, False, 1, -w, w, lambda i, o: ZC[i][:, None] - 1.3 + 0 * o, ['Concrete'], 1)
            for sg in (-1, 1):
                i = j % N; a = P[i] + RG[i] * (sg * w[i])[:, None]; V = np.vstack([np.c_[a, ZC[i] + .1], np.c_[a, ZC[i] - 1.3]]); m = len(i); r = np.arange(m - 1); f = np.vstack([np.c_[r, r + 1, r + m + 1], np.c_[r, r + m + 1, r + m]]); G.mat('ConcreteTwo', (.62, .62, .6), .9, two=True); G.mesh(f'PuenteLado_{sg + 1}{u or ""}', V, f, None, 'ConcreteTwo', flat=True)
    TX = 2048; im = Image.new('RGB', (TX, TX), base); px = lambda a: [tuple(p) for p in ((np.asarray(a) * [1, -1] + R) * TX / (2 * R)).tolist()]; d = ImageDraw.Draw(im); dk = tuple(int(c * .82) for c in base)
    greens = rings(M['green']) if M else []; woods = rings(M['wood']) if M else []; waters = rings(M['water']) if M else []; urb = {'pasto': (150, 146, 136), 'seco': (166, 152, 126), 'arena': (206, 184, 146), 'oliva': (150, 144, 124)}[biome]
    def paint(gs, c):
        for g in gs:
            for q in (g.geoms if hasattr(g, 'geoms') else [g]):
                if q.geom_type == 'Polygon' and not q.is_empty:
                    m = Image.new('L', im.size, 0); md = ImageDraw.Draw(m); md.polygon(px(q.exterior.coords), fill=255); [md.polygon(px(r.coords), fill=0) for r in q.interiors]; im.paste(c, mask=m)
    if M:
        if len(M['b']) > 700: d.rectangle((0, 0, TX, TX), fill=urb)
        gc = base if biome != 'arena' else (120, 140, 74); paint(sorted(greens, key=lambda g: -g.area)[:120], gc); paint(sorted(woods, key=lambda g: -g.area)[:80], tuple(int(c * .72) for c in gc))
        for r in M['roads']: d.line(px(undo(r, 1)), fill=(104, 105, 110), width=max(1, round(r[0] * TX / (2 * R))), joint='curve')
        paint(sorted(waters, key=lambda g: -g.area)[:60], (46, 104, 138))
    elif C.get('isla'):
        hull = MultiPoint(P).convex_hull.buffer(170); d.rectangle((0, 0, TX, TX), fill=(28, 112, 150)); paint([hull.buffer(40)], (92, 176, 180)); paint([hull.buffer(14)], (222, 204, 160)); paint([hull], base)
    a = np.asarray(im, float); a *= 1 + .05 * noise(TX // 4, [(1, .6), (9, .5), (40, .8)]).repeat(4, 0).repeat(4, 1)[..., None]; G.mat('PisoPintado', (1, 1, 1), 1., tex=Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(.8)))
    gs = 24.; ax = np.arange(-R, R + 1, gs); n = len(ax); A, B = np.meshgrid(ax, ax); Q = np.c_[A.ravel(), B.ravel()]; H = ground(Q)
    if waters and not C.get('plano'):
        w = unary_union([g for g in waters if g.area > 4000]); shapely.prepare(w); inw = shapely.contains_xy(w, Q[:, 0], Q[:, 1]) if not w.is_empty else np.zeros(len(Q), bool); dd = kd.query(Q)[0]; H = np.where(inw & (dd > 60), np.minimum(H, dem(Q)), H)
    f = (np.arange(n - 1)[:, None] * n + np.arange(n - 1)).ravel(); far = kd.query(Q[f] + gs / 2)[0]; F = np.vstack([np.c_[f, f + 1, f + n + 1], np.c_[f, f + n + 1, f + n]]); G.mesh('Piso', np.c_[Q, H], F, np.c_[(Q[:, 0] + R) / (2 * R), (R - Q[:, 1]) / (2 * R)], 'PisoPintado')
    r2 = R * 5; e = float(np.median(np.r_[H[:n], H[-n:]])) - 6; G.mat('Lejos', tuple((c / 255) ** 2.2 for c in ((28, 112, 150) if C.get('isla') else base if not M or len(M['b']) < 700 else urb)), 1.); V = np.array([[x, y, e] for q in (R - 30, r2) for x, y in ((-q, -q), (q, -q), (q, q), (-q, q))], float); f = np.array([[k, 4 + k, 4 + (k + 1) % 4] for k in range(4)] + [[k, 4 + (k + 1) % 4, (k + 1) % 4] for k in range(4)]); G.mesh('Horizonte', V, f, None, 'Lejos', flat=True)
    shapely.prepare(corr); blk = [corr.buffer(5)]
    # Garajes y tribunas
    def boxrow(name, sg, idx, a, b, h0, h1, matf, uvl, top):
        i = idx % N; za = side[sg]['z'](i, np.full((len(i), 1), a))[:, 0]; A, B = P[i] + RG[i] * sg * a, P[i] + RG[i] * sg * b; m = len(i); s = idx * ds / uvl; V = np.vstack([np.c_[A, za + h0], np.c_[A, za + h1], np.c_[B, za + h1], np.c_[B, za - 3]]); uv = np.vstack([np.c_[s, np.ones(m)], np.c_[s, np.zeros(m)], np.c_[s, np.zeros(m)], np.c_[s, np.ones(m)]]); r = np.arange(m - 1); q = lambda k: np.vstack([np.c_[r + k * m, r + (k + 1) * m, r + 1 + (k + 1) * m], np.c_[r + k * m, r + 1 + (k + 1) * m, r + 1 + k * m]])
        G.mesh(name, V, q(0), uv, matf, flat=True); G.mesh(name + '_techo', V, np.vstack([q(1), q(2)]), uv, top, flat=True); e = np.array([[0, m, 2 * m], [0, 2 * m, 3 * m], [m - 1, 3 * m - 1, 2 * m - 1], [m - 1, 4 * m - 1, 3 * m - 1]]); G.mesh(name + '_lado', V, e, uv, top, flat=True); blk.append(Polygon(np.vstack([A, B[::-1]])).buffer(4))
    G.mat('Garage', (1, 1, 1), .6, tex=tex_garage(), two=True); G.mat('Techo', (.75, .76, .78), .7, two=True); G.mat('Publico', (1, 1, 1), .9, tex=tex_crowd(acc_col), two=True)
    fi = PI[t >= 1]
    if len(fi) > 20: boxrow('Garajes', ps, fi[6:-6:3], pc + GAR + .5, pc + GAR + 15, 0, 9, 'Garage', 7, 'Techo')
    def stand(name, sg, idx, off):
        i = idx % N; o = np.max(side[sg]['wall'][i]) + off; w = 13.; 
        if np.min(GAP[i]) / 2 < o + w + 3 or np.any(sg * K[i] < -.6 / (o + w)): return
        A, B = P[i] + RG[i] * sg * o, P[i] + RG[i] * sg * (o + w); 
        if corr.intersects(Polygon(np.vstack([A, B[::-1]])).buffer(0)): return
        z = side[sg]['z'](i, np.full((len(i), 1), o))[:, 0]; m = len(i); s = idx * ds / 11; V = np.vstack([np.c_[A, z + 1.4], np.c_[B, z + 9]]); r = np.arange(m - 1); f = np.vstack([np.c_[r, r + 1, r + m + 1], np.c_[r, r + m + 1, r + m]]); G.mesh(name, V, f, np.vstack([np.c_[s, np.ones(m) * 2.2], np.c_[s, np.zeros(m)]]), 'Publico')
        V = np.vstack([np.c_[A, z - 3], np.c_[A, z + 1.4], np.c_[B, z + 9], np.c_[B, z - 4], np.c_[A * .35 + B * .65, z + 14], np.c_[B, z + 13]]); q = lambda a, b: np.vstack([np.c_[r + a * m, r + b * m, r + 1 + b * m], np.c_[r + a * m, r + 1 + b * m, r + 1 + a * m]]); G.mesh(name + '_estructura', V, np.vstack([q(0, 1), q(2, 3), q(4, 5), [[0, m, 2 * m], [0, 2 * m, 3 * m], [m - 1, 2 * m - 1, 3 * m - 1], [m - 1, 3 * m - 1, 4 * m - 1]]]), None, 'Techo', flat=True); blk.append(Polygon(np.vstack([A, B[::-1]])).buffer(4))
    for q, (a, b) in enumerate(((-230, -130), (-120, -20), (-10, 90))): stand(f'Tribuna_{q}', -ps, np.arange(int(a / ds), int(b / ds), 4), 4)
    big = sorted(turns, key=lambda q: -side[int(q[2]) or 1]['run'][q[0] % N])[:6]
    for q, (a, b, sg) in enumerate(big): sg = int(sg) or 1; stand(f'TribunaCurva_{q}', sg, np.arange(a - int(70 / ds), a + int(10 / ds), 4), 5)
    # Carteles de frenada y pórtico de largada
    for q in (150, 100, 50): G.mat(f'Cartel{q}', (1, 1, 1), .6, tex=tex_marker(q), two=True)
    for a, b, sg in turns:
        sg = int(sg) or 1
        if side[sg]['run'][a % N] < 10: continue
        for q in (150, 100, 50):
            i = (a - int((q + 25) / ds)) % N
            if hot[(i - 3) % N]: continue
            o = side[sg]['wall'][i] - .7 if street else min(side[sg]['wall'][i] - 1, HW[i] + 5.5); c = np.r_[P[i] + RG[i] * sg * o, side[sg]['z'](np.array([i]), np.array([[o]]))[0, 0]]; r = np.r_[RG[i], 0] * .55; V = np.array([c - r + [0, 0, .5], c + r + [0, 0, .5], c + r + [0, 0, 1.9], c - r + [0, 0, 1.9]]); G.mesh(f'Cartel_{q}_{a}', V, [[0, 1, 2], [0, 2, 3]], np.array([[0, 1], [1, 1], [1, 0], [0, 0]], float), f'Cartel{q}')
    def box(c, ax1, ax2, h, mat, name):
        V = np.array([c + a * ax1 + b * ax2 + [0, 0, z] for z in (0, h) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]); f = [[0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7], [4, 5, 6], [4, 6, 7], [0, 2, 1], [0, 3, 2]]
        V2 = V[np.array(f)].reshape(-1, 3); G.mesh(name, V2, np.arange(36).reshape(-1, 3), np.tile([[0, 1], [1, 1], [1, 0], [0, 1], [1, 0], [0, 0]], (6, 1)).astype(float)[:36], mat)
    i = 4; r, tt = np.r_[RG[i], 0], np.r_[T[i], 0]; w = [min(side[s]['wall'][i], HW[i] + 4.1) + (.6 if s != ps else -.1) for s in (-1, 1)]
    for s, o in zip((-1, 1), w): box(np.r_[P[i] + RG[i] * s * o, ZC[i] - .4], r * .22, tt * .22, 7.4, 'Steel', f'Portico_{s + 1}')
    box(np.r_[P[i] + RG[i] * (w[1] - w[0]) / 2, ZC[i] + 6], r * (w[0] + w[1]) / 2, tt * .3, 1.2, 'BarrierDark', 'Portico_viga')
    hb = unary_union(blk); shapely.prepare(hb)
    # Edificios (los más cercanos) y árboles
    fac = [('#cfc8ba', '#4a5a68'), ('#e6e2d8', '#5c6f7d'), ('#b89f86', '#3f4a54'), ('#9aa3ad', '#2f4252')]; [G.mat(f'Fachada{q}', (1, 1, 1), .8, tex=tex_facade(*c)) for q, c in enumerate(fac)]; G.mat('Azotea', (.42, .41, .4), .95)
    Bs = []
    for b in (M['b'] if M else []):
        p = undo(b, 1)
        if len(p) < 3: continue
        g = Polygon(p)
        if not g.is_valid or hb.intersects(g): continue
        dd = kd.query([p.mean(0)])[0][0]
        if dd < 1100: Bs.append((dd - 6 * b[0], b[0], np.array(shapely.geometry.polygon.orient(g).exterior.coords[:-1])))
    Bs.sort(key=lambda b: b[0]); acc = [([], [], [], 0) for _ in fac]; rv, rf, rn = [], [], 0
    for q, (_, h, p) in enumerate(Bs[:C.get('edificios', 1100)]):
        z0 = float(ground(p).min()) - 1; z1 = z0 + 1 + h; m = len(p); p2 = np.roll(p, -1, 0); l = np.hypot(*(p2 - p).T); V = np.stack([np.c_[p, np.full(m, z0)], np.c_[p2, np.full(m, z0)], np.c_[p2, np.full(m, z1)], np.c_[p, np.full(m, z1)]], 1).reshape(-1, 3); u = np.maximum(1, np.round(l / 14)) ; o = np.zeros(m); v = (z1 - z0) / 13; uv = np.stack([np.c_[o, o + v], np.c_[u, o + v], np.c_[u, o], np.c_[o, o]], 1).reshape(-1, 2)
        av, af, au, k0 = acc[q % 4]; r = np.arange(m) * 4 + k0; av.append(V); au.append(uv); af.append(np.vstack([np.c_[r, r + 1, r + 2], np.c_[r, r + 2, r + 3], np.c_[r, r + 2, r + 1], np.c_[r, r + 3, r + 2]])); acc[q % 4] = (av, af, au, k0 + m * 4)
        tri = earcut.triangulate_float64(p, np.array([m], np.uint32)).reshape(-1, 3).astype(np.int64); a, b, c = p[tri[:, 0]], p[tri[:, 1]], p[tri[:, 2]]; fl = ((b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0]) < 0; tri[fl] = tri[fl][:, ::-1]; rv.append(np.c_[p, np.full(m, z1)]); rf.append(tri + rn); rn += m
    for q, (av, af, au, _) in enumerate(acc):
        if av: G.mesh(f'Edificios_{q}', np.vstack(av), np.vstack(af), np.vstack(au), f'Fachada{q}', flat=True)
    if rv: G.mesh('Azoteas', np.vstack(rv), np.vstack(rf), None, 'Azotea')
    nt = C.get('arboles', 350 if biome == 'arena' or street else 1500); cand = P[rng.integers(0, N, nt * 14)] + rng.normal(size=(nt * 14, 2)) * [[90, 90]]
    if woods or greens:
        w = unary_union(woods + (greens if len(woods) < 4 or street else [])); shapely.prepare(w); inw = shapely.contains_xy(w, cand[:, 0], cand[:, 1]); cand = np.vstack([cand[inw], cand[~inw][:int(len(cand) * (.0 if street else .05))]])
    cand = cand[~shapely.contains_xy(hb, cand[:, 0], cand[:, 1])]
    if waters: w = unary_union(waters); shapely.prepare(w); cand = cand[~shapely.contains_xy(w, cand[:, 0], cand[:, 1])]
    if C.get('isla'): cand = cand[shapely.contains_xy(hull, cand[:, 0], cand[:, 1])]
    if Bs: w = unary_union([Polygon(b[2]) for b in Bs[:1500]]).buffer(2); shapely.prepare(w); cand = cand[~shapely.contains_xy(w, cand[:, 0], cand[:, 1])]
    cand = cand[:nt]; nt = len(cand)
    if nt:
        palm = biome == 'arena' or C.get('palmeras'); G.mat('Arbol', (1, 1, 1), 1., tex=tex_tree(palm), alpha='MASK')  # las dos caras van dibujadas, con la luz de arriba: así no queda negra la de atrás
        z = ground(cand) - .4; h = rng.uniform(8, 15, nt); an = rng.uniform(0, math.pi, nt); Vs, Us, Fs = [], [], []
        for k in range(2):
            c = np.c_[np.cos(an + k * math.pi / 2), np.sin(an + k * math.pi / 2)] * (h * .46)[:, None]; V = np.stack([np.c_[cand - c, z], np.c_[cand + c, z], np.c_[cand + c, z + h], np.c_[cand - c, z + h]], 1).reshape(-1, 3); r = np.arange(nt) * 4 + k * nt * 4; Vs.append(V); Us.append(np.tile([[0, 1], [1, 1], [1, 0], [0, 0]], (nt, 1)).astype(float)); Fs.append(np.vstack([np.c_[r, r + 1, r + 2], np.c_[r, r + 2, r + 3]]))
        V = np.vstack(Vs); G.mesh('Arboles', V, np.vstack(Fs), np.vstack(Us), 'Arbol', N=np.tile([0., 0, 1], (len(V), 1)))
    # ── Lo que lee el conversor
    G.line('Track_Centreline', np.c_[P, ZC + .4], True); i = 0; a = math.atan2(T[i, 1], T[i, 0])
    fwd = np.array([T[i, 0], 0, -T[i, 1]]); q = np.array([fwd[2], 0, -fwd[0], 1.]); q /= np.linalg.norm(q)  # lleva +Y hacia adelante
    G.node('Track_Start', translation=[float(P[i, 0]), float(ZC[i] + 1), float(-P[i, 1])], rotation=[float(v) for v in q])
    os.makedirs(out, exist_ok=True); tid = C['id']; G.save(f'{out}/{tid}.glb'); real = M is not None
    json.dump({'name': C['nombre'], 'layout': 'Gran Premio', 'country': C['pais'], 'city': C.get('ciudad', ''), 'baseAltitudeM': C.get('altitud', 0), 'pitboxes': 22, 'description': C.get('texto', ''), 'recentre': False, 'minHalfWidthM': 4, 'maxWidthM': 26,
        'credit': {'title': C['nombre'], 'author': "CM'S F1" + (' / OpenStreetMap' if real else ''), 'url': 'https://www.openstreetmap.org/copyright' if real else 'https://cms-f1.netlify.app', 'short': None, 'license': 'ODbL 1.0' if real else 'AGPL-3.0', 'licenseUrl': 'https://opendatacommons.org/licenses/odbl/1-0/' if real else 'https://www.gnu.org/licenses/agpl-3.0.html'}, **C.get('ajustes', {})}, open(f'{out}/{tid}.json', 'w'), ensure_ascii=False, indent=1)
    print(f"{slug}: {L:.0f} m, {len(turns)} curvas, desnivel {np.ptp(ZC):.0f} m, boxes {'der' if ps > 0 else 'izq'} -{b0 * ds:.0f}/+{a0 * ds:.0f}, edificios {min(len(Bs), 1100)}, árboles {nt}, {os.path.getsize(f'{out}/{tid}.glb') / 1e6:.1f} MB", flush=True)

if __name__ == '__main__':
    for s in sys.argv[2:]: build(s, sys.argv[1])
