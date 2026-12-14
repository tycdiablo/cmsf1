# Auto AM26 (Sketchfab «AM26 - F1 25/F1 2026 DLC», DeX) → web/public/models/am26.glb + plantilla de livery.
# Uso: python3 build_am26.py <am26.glb> <carpeta de salida>
#  · Junta las piezas por material (≈20 en vez de 158: menos llamadas de dibujo con 20 autos en pista).
#  · Pintura con coordenadas nuevas: tres vistas (lado izquierdo, arriba, lado derecho) + el halo aparte y ampliado,
#    en una imagen de 2048 × 2048 (la plantilla). Materiales: paint_primary (carrocería), paint_secondary (alerones,
#    espejos, cámara), halo. Sin livery cargada usan los colores del equipo.
#  · Gomas: flanco con el color del compuesto (tyre_sidewall, una textura por compuesto) y banda de rodadura.
#  · Saca los logos de marcas de las llantas.
import sys, os, io, json, struct, math, re
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'circuito-3d'))
from glb import load, acc, world
SRC, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
j, b = load(SRC); W = world(j)

SECONDARY = ('frontwing_', 'rearwing_top', 'rearwingmoving_top', 'camera_wing', 'wing_mirror_')
groups = {}  # nombre del material final -> listas
def final_mat(mesh_name, mat_name):
    if mat_name in ('force_india_paint', 'force_india_number_14'):
        if mesh_name.startswith('hal_'): return 'halo'
        return 'paint_secondary' if mesh_name.startswith(SECONDARY) else 'paint_primary'
    return {'sidewall': 'tyre_sidewall', 'tread_medium': 'tyre_tread', 'discs': 'disc'}.get(mat_name, mat_name)
for ni, n in enumerate(j['nodes']):
    if 'mesh' not in n: continue
    me = j['meshes'][n['mesh']]; M = W[ni]; Rn = np.linalg.inv(M[:3, :3]).T
    for p in me['primitives']:
        mi = p.get('material'); mname = j['materials'][mi]['name']
        pos = acc(j, b, p['attributes']['POSITION']).astype(np.float64)
        nor = acc(j, b, p['attributes']['NORMAL']).astype(np.float64)
        uv = acc(j, b, p['attributes']['TEXCOORD_0']).astype(np.float64)
        idx = acc(j, b, p['indices']).reshape(-1, 3).astype(np.int64)
        wp = (M @ np.c_[pos, np.ones(len(pos))].T).T[:, :3]
        wn = (Rn @ nor.T).T; wn /= np.maximum(np.linalg.norm(wn, axis=1, keepdims=True), 1e-12)
        if np.linalg.det(M[:3, :3]) < 0: idx = idx[:, ::-1]
        fm = final_mat(me['name'], mname)
        # Ruedas: cada una va aparte (nodo propio en su eje) para que la web la haga girar y doblar
        cm = re.search(r'_(fl|fr|bl|br)(?:_|$)', me['name']) if me['name'].startswith(('wheel_', 'x0_tyre_', 'disc_')) else None
        if cm: fm = f'{fm}@{cm.group(1)}'
        g = groups.setdefault(fm, {'P': [], 'N': [], 'U': [], 'I': [], 'n': 0, 'src': mi})
        g['P'].append(wp); g['N'].append(wn); g['U'].append(uv); g['I'].append(idx + g['n']); g['n'] += len(wp)
for g in groups.values():
    g['P'] = np.vstack(g['P']); g['N'] = np.vstack(g['N']); g['U'] = np.vstack(g['U']); g['I'] = np.vstack(g['I'])

# El aro del halo no es una pieza aparte: viene dentro de la pintura del chasis (safetycell). Se separa por posición
# (en metros del auto ya escalado: más de 0,84 m de alto, sobre el cockpit) y va a su propio material.
_all = np.vstack([g['P'] for g in groups.values()]); _mn, _mx = _all.min(0), _all.max(0)
KS = 5.6 / (_mx[2] - _mn[2]); KZ = (_mn[2] + _mx[2]) / 2
def meters(P): return np.c_[P[:, 0] * KS, (P[:, 1] - _mn[1]) * KS, (P[:, 2] - KZ) * KS]
g = groups['paint_primary']; cm = meters(g['P'][g['I']].reshape(-1, 3)).reshape(-1, 3, 3).mean(1)
hoop = (cm[:, 1] > 0.84) & (np.abs(cm[:, 0]) < 0.4) & (cm[:, 2] > -0.5) & (cm[:, 2] < 0.8)
groups['halo_hoop'] = {'P': g['P'], 'N': g['N'], 'U': g['U'], 'I': g['I'][hoop], 'src': g['src']}
g['I'] = g['I'][~hoop]
print('aro del halo: triángulos', int(hoop.sum()))

# ── Coordenadas de la plantilla (convención glTF: u a la derecha, v hacia abajo). El auto: largo en z (trompa +z),
# alto en y, ancho en x (+x = lado izquierdo del piloto).
allP = np.vstack([g['P'] for g in groups.values()])
mn, mx = allP.min(0), allP.max(0)
TEX, MARG, TITLE = 2048, 70, 56
SC = (TEX - 2 * MARG) / (mx[2] - mn[2])
HS, HT = (mx[1] - mn[1]) * SC, (mx[0] - mn[0]) * SC
B0 = MARG + TITLE; B1 = B0 + HS + TITLE + 24; B2 = B1 + HT + TITLE + 24; B3 = B2 + HS + TITLE + 24   # arriba de cada banda
hal = groups['halo']['P']; hmn, hmx = hal.min(0), hal.max(0)
STRIP_W = TEX - 2 * MARG - 400                                   # el aro del halo, desenrollado, abajo de todo
HALO_BOX = {0: (MARG + 20, B1 + 40, 660, 190), 2: (MARG + 20, B1 + HT - 200, 660, 190), 1: (MARG + STRIP_W + 40, B3, 360, TEX - B3 - 24)}
HSC = min((TEX - 2 * MARG - 2 * 40) / 3 / (hmx[2] - hmn[2]), (TEX - MARG - B3) / max(hmx[1] - hmn[1], hmx[0] - hmn[0]))
def views(P, N, halo=False):
    """Vista de cada triángulo (por su normal) y coordenadas en píxeles de sus vértices."""
    ax, ay, az = np.abs(N[:, 0]), np.abs(N[:, 1]), np.abs(N[:, 2])
    top = (ay >= 1.6 * ax) & (ay >= 0.8 * az)
    return np.where(top, 1, np.where(P[:, 0] >= 0, 0, 2))
def to_px(P, view, halo=False):
    out = np.zeros((len(P), 2))
    if not halo:
        m = view == 0; out[m, 0] = MARG + (mx[2] - P[m, 2]) * SC; out[m, 1] = B0 + (mx[1] - P[m, 1]) * SC
        m = view == 1; out[m, 0] = MARG + (mx[2] - P[m, 2]) * SC; out[m, 1] = B1 + (P[m, 0] - mn[0]) * SC
        m = view == 2; out[m, 0] = MARG + (P[m, 2] - mn[2]) * SC; out[m, 1] = B2 + (mx[1] - P[m, 1]) * SC
    else:
        for v, (x0, y0, w, h) in HALO_BOX.items():
            m = view == v
            if v == 1:
                sc = min(w / (hmx[2] - hmn[2]), h / (hmx[0] - hmn[0])); out[m, 0] = x0 + (hmx[2] - P[m, 2]) * sc; out[m, 1] = y0 + (P[m, 0] - hmn[0]) * sc
            else:
                sc = min(w / (hmx[2] - hmn[2]), h / (hmx[1] - hmn[1]))
                out[m, 0] = x0 + ((hmx[2] - P[m, 2]) if v == 0 else (P[m, 2] - hmn[2])) * sc; out[m, 1] = y0 + (hmx[1] - P[m, 1]) * sc
    return out
tri_px = {}
# ── Aro del halo desenrollado: a lo largo del aro (u) y alrededor del tubo (v; arriba del tubo en el medio de la franja)
g = groups['halo_hoop']; I0 = g['I']; P = g['P'][I0.ravel()]; Nn = g['N'][I0.ravel()]; I = np.arange(len(P)).reshape(-1, 3)
M = meters(P); zc = (M[:, 2].min() + M[:, 2].max()) / 2 - 0.05
th = np.arctan2(M[:, 0], M[:, 2] - zc); r = np.hypot(M[:, 0], M[:, 2] - zc)
bins = np.linspace(th.min(), th.max(), 121); bc = (bins[:-1] + bins[1:]) / 2
rc = np.array([r[(th >= a) & (th < c)].mean() if ((th >= a) & (th < c)).any() else np.nan for a, c in zip(bins[:-1], bins[1:])])
yc = np.array([M[(th >= a) & (th < c), 1].mean() if ((th >= a) & (th < c)).any() else np.nan for a, c in zip(bins[:-1], bins[1:])])
ok = ~np.isnan(rc); rc = np.interp(bc, bc[ok], rc[ok]); yc = np.interp(bc, bc[ok], yc[ok])
k = np.ones(5) / 5; rc = np.convolve(np.r_[rc[:2], rc, rc[-2:]], k, 'valid'); yc = np.convolve(np.r_[yc[:2], yc, yc[-2:]], k, 'valid')
cx, cz = rc * np.sin(bc), rc * np.cos(bc) + zc
occ = np.r_[ok[:-1] | ok[1:]].astype(float)                 # tramos sin malla (huecos entre piezas) casi no ocupan lugar
arc = np.r_[0, np.cumsum(np.hypot(np.diff(cx), np.diff(cz)) * np.maximum(occ, 0.08))]
ri, yi, ai = np.interp(th, bc, rc), np.interp(th, bc, yc), np.interp(th, bc, arc)
phi = np.arctan2(r - ri, M[:, 1] - yi)                     # 0 = arriba del tubo, ±π = abajo (costura)
SH = TEX - B3 - 24
U = MARG + (ai - arc[0]) / (arc[-1] - arc[0]) * STRIP_W
V = B3 + (phi + np.pi) / (2 * np.pi) * SH
V = V.reshape(-1, 3)
for t in range(len(V)):                                     # triángulos que cruzan la costura de abajo: del mismo lado
    if V[t].max() - V[t].min() > SH / 2: V[t][V[t] < B3 + SH / 2] += SH
V = np.clip(V.ravel(), B3, B3 + SH)
px = np.c_[U, V]
g['P'], g['N'], g['I'], g['U'] = P, Nn, I, px / TEX; tri_px['halo_hoop'] = (px, I)
print('aro: largo %.2f m, alrededor del tubo %d px, %.0f px por metro' % (arc[-1] - arc[0], SH, STRIP_W / (arc[-1] - arc[0])))
for name in ('paint_primary', 'paint_secondary', 'halo'):
    g = groups[name]; P, Nn, I = g['P'], g['N'], g['I']
    fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
    fn /= np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-18)
    cen = P[I].mean(1)
    fv = views(cen, fn)
    # un vértice por (vértice, vista): las costuras de la plantilla no se mezclan
    key = I * 3 + fv[:, None]
    uk, inv = np.unique(key.ravel(), return_inverse=True)
    vid, vv = uk // 3, uk % 3
    newP = P[vid]; newN = Nn[vid]; px = to_px(newP, vv, halo=(name == 'halo'))
    g['P'], g['N'], g['I'] = newP, newN, inv.reshape(-1, 3)
    g['U'] = px / TEX; tri_px[name] = (px, g['I'])
    print(name, 'triángulos', len(g['I']), 'vértices', len(newP))

# ── Plantilla (con contornos) y base sin líneas
FILL = {'paint_primary': (225, 6, 0), 'paint_secondary': (244, 244, 247), 'halo': (40, 40, 48), 'halo_hoop': (40, 40, 48)}
def draw(lines):
    img = Image.new('RGB', (TEX, TEX), (58, 58, 66)); dr = ImageDraw.Draw(img)
    for name in ('paint_primary', 'paint_secondary', 'halo', 'halo_hoop'):
        px, I = tri_px[name]
        for t in I: dr.polygon([tuple(px[k]) for k in t], fill=FILL[name])
    if lines:
        for name in ('paint_primary', 'paint_secondary', 'halo', 'halo_hoop'):
            px, I = tri_px[name]
            col = (0, 0, 0) if not name.startswith('halo') else (150, 150, 160)
            for t in I[::1]:
                pts = [tuple(px[k]) for k in t]
                # sólo bordes de las piezas (las aristas que no comparte otro triángulo) para que se vea limpio
            # contorno real: aristas de borde
            E = np.sort(np.vstack([I[:, [0, 1]], I[:, [1, 2]], I[:, [2, 0]]]), 1)
            ue, cnt = np.unique(E, axis=0, return_counts=True)
            for a, c in ue[cnt == 1]: dr.line([tuple(px[a]), tuple(px[c])], fill=col, width=2)
        try: font = ImageFont.truetype('DejaVuSans-Bold.ttf', 38); small = ImageFont.truetype('DejaVuSans.ttf', 26)
        except Exception: font = small = ImageFont.load_default()
        for y, t in ((B0, 'LADO IZQUIERDO  (trompa a la izquierda)'), (B1, 'VISTA DE ARRIBA  (trompa a la izquierda)'),
                     (B2, 'LADO DERECHO  (trompa a la derecha)'), (B3, 'HALO: el aro estirado (pata izq. → frente → pata der.)'), (B1 + 40, 'HALO, pilar (izq.)'), (B1 + HT - 200, 'HALO, pilar (der.)')):
            dr.text((MARG, y - TITLE + 4) if not t.startswith('HALO ') or 'vista' in t else (MARG + 20, y - 36), t, fill=(255, 255, 255), font=font if 'vista' in t or not t.startswith('HALO') else small)
        dr.text((MARG, 14), "CM'S F1 · Plantilla de livery 3D (AM26) · Rojo = color principal · Blanco = secundario (alerones) · Gris oscuro = halo", fill=(220, 220, 228), font=small)
    return img
draw(True).save(os.path.join(OUT, 'plantilla-livery.png'))
draw(False).save(os.path.join(OUT, 'livery-base.png'))

# ── Texturas de las gomas
def sidewall(color):
    S = 1024; img = Image.new('RGB', (S, S), (22, 22, 24)); dr = ImageDraw.Draw(img); c = S / 2
    def ring(r0, r1, col):
        dr.ellipse((c - r1 * S, c - r1 * S, c + r1 * S, c + r1 * S), fill=col)
        dr.ellipse((c - r0 * S, c - r0 * S, c + r0 * S, c + r0 * S), fill=(22, 22, 24))
    ring(0.405, 0.43, color)
    try: font = ImageFont.truetype('DejaVuSans-Bold.ttf', 34)
    except Exception: font = ImageFont.load_default()
    for k, txt in enumerate(("CM'S F1", 'CM\'S F1')):
        base = k * math.pi
        for i, ch in enumerate(txt):
            a = base + (i - len(txt) / 2) * 0.075
            tile = Image.new('RGBA', (48, 48), (0, 0, 0, 0)); ImageDraw.Draw(tile).text((10, 4), ch, fill=color + (255,), font=font)
            tile = tile.rotate(-math.degrees(a) - 90 + 180, resample=Image.BICUBIC)
            x = c + math.cos(a - math.pi / 2) * 0.372 * S; y = c + math.sin(a - math.pi / 2) * 0.372 * S
            img.paste(tile, (int(x - 24), int(y - 24)), tile)
    rng = np.random.default_rng(3); a = np.array(img).astype(np.int16)
    a += rng.integers(-5, 6, a.shape[:2])[..., None]
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8))
COMP = {'S': (225, 30, 35), 'M': (245, 200, 20), 'H': (235, 235, 235), 'I': (40, 180, 70), 'W': (30, 110, 220)}
for k, col in COMP.items(): sidewall(col).save(os.path.join(OUT, f'tyre-{k}.jpg'), quality=85)
rng = np.random.default_rng(5); tr = (20 + rng.integers(0, 10, (256, 512))).astype(np.uint8)
tread = Image.fromarray(np.stack([tr, tr, tr + 1], 2)).filter(ImageFilter.GaussianBlur(0.6))
tbuf = io.BytesIO(); tread.save(tbuf, 'JPEG', quality=80)

# ── Imágenes originales (las de la llanta sin logos), a JPEG salvo las que usan transparencia
def img_bytes(i):
    bv = j['bufferViews'][j['images'][i]['bufferView']]; o = bv.get('byteOffset', 0)
    return b[o:o + bv['byteLength']]
def clean_wheel(im):
    # El disco de la llanta (abajo a la izquierda en esta textura) trae letras de una marca: se pintan del gris oscuro
    a = np.array(im.convert('RGB')).astype(np.int16); h, w = a.shape[:2]
    yy, xx = np.mgrid[0:h, 0:w]; r = np.hypot(xx - 0.29 * w, yy - 0.685 * h)
    m = (r > 0.1 * w) & (r < 0.23 * w) & (a.min(2) > 95)
    a[m] = (34, 34, 36)
    return Image.fromarray(a.astype(np.uint8))
tex_out = {}
def texture_for(src_mat):
    t = j['materials'][src_mat].get('pbrMetallicRoughness', {}).get('baseColorTexture')
    if not t: return None
    i = j['textures'][t['index']]['source']
    if i in tex_out: return tex_out[i]
    im = Image.open(io.BytesIO(img_bytes(i)))
    if j['materials'][src_mat]['name'] == 'force_india_wheel': im = clean_wheel(im)
    buf = io.BytesIO()
    if im.mode in ('RGBA', 'LA', 'P') and np.array(im.convert('RGBA'))[..., 3].min() < 250 and j['materials'][src_mat]['name'] == 'glass':
        im.convert('RGBA').save(buf, 'PNG', optimize=True); mt = 'image/png'
    else:
        im = im.convert('RGB')
        if max(im.size) > 1024: im = im.resize((1024, 1024), Image.LANCZOS)
        im.save(buf, 'JPEG', quality=85); mt = 'image/jpeg'
    tex_out[i] = (buf.getvalue(), mt); return tex_out[i]

# ── GLB nuevo: un nodo, una malla, un primitivo por material
buf = bytearray(); views_, accs, images, textures, materials, prims = [], [], [], [], [], []
def add(data, target=None):
    while len(buf) % 4: buf.append(0)
    off = len(buf); buf.extend(data); views_.append({'buffer': 0, 'byteOffset': off, 'byteLength': len(data), **({'target': target} if target else {})}); return len(views_) - 1
def add_img(data, mt):
    images.append({'bufferView': add(data), 'mimeType': mt}); textures.append({'source': len(images) - 1, 'sampler': 0}); return len(textures) - 1
PBR = {'paint_primary': ([1, 1, 1, 1], 0.3, 0.35), 'paint_secondary': ([1, 1, 1, 1], 0.3, 0.35), 'halo': ([0.08, 0.08, 0.09, 1], 0.2, 0.45), 'halo_hoop': ([0.08, 0.08, 0.09, 1], 0.2, 0.45),
       'tyre_sidewall': ([1, 1, 1, 1], 0.0, 0.85), 'tyre_tread': ([1, 1, 1, 1], 0.0, 0.92), 'disc': ([0.25, 0.25, 0.27, 1], 0.6, 0.5)}
tyre_tex = None
mat_index = {}
wheel_prims = {}
for gname, g in sorted(groups.items()):
    name, _, corner = gname.partition('@')
    if name in mat_index:
        mi_ = mat_index[name]
    else:
      if name in PBR:
          col, met, rough = PBR[name]; mat = {'name': 'halo' if name == 'halo_hoop' else name, 'pbrMetallicRoughness': {'baseColorFactor': col, 'metallicFactor': met, 'roughnessFactor': rough}}
          if name == 'tyre_sidewall':
              tb = io.BytesIO(); Image.open(os.path.join(OUT, 'tyre-M.jpg')).save(tb, 'JPEG', quality=85)
              mat['pbrMetallicRoughness']['baseColorTexture'] = {'index': add_img(tb.getvalue(), 'image/jpeg')}
          if name == 'tyre_tread':
              mat['pbrMetallicRoughness']['baseColorTexture'] = {'index': add_img(tbuf.getvalue(), 'image/jpeg')}
      else:
          src = j['materials'][g['src']]; pb = src.get('pbrMetallicRoughness', {})
          mat = {'name': name, 'pbrMetallicRoughness': {'metallicFactor': 0.0 if 'carbon' not in name else 0.15, 'roughnessFactor': 0.55 if 'carbon' in name else 0.7}}
          if pb.get('baseColorFactor'): mat['pbrMetallicRoughness']['baseColorFactor'] = pb['baseColorFactor']
          tx = texture_for(g['src'])
          if tx: mat['pbrMetallicRoughness']['baseColorTexture'] = {'index': add_img(*tx)}
          if name == 'glass': mat['alphaMode'] = 'BLEND'
      if name in ('paint_primary', 'paint_secondary', 'halo', 'halo_hoop', 'glass'): mat['doubleSided'] = True
      materials.append(mat); mi_ = len(materials) - 1; mat_index[name] = mi_
    if corner:
        # centro de la rueda (de la goma) y vértices relativos a ese centro
        tg = groups.get(f'tyre_tread@{corner}', g)['P']
        cen = (tg.min(0) + tg.max(0)) / 2          # el eje de la rueda: centro de la banda de rodadura
        g['P'] = g['P'] - cen; wheel_prims.setdefault(corner, {'c': cen, 'p': []})
    P = g['P'].astype(np.float32); Nn = g['N'].astype(np.float32); U = g['U'].astype(np.float32); I = g['I'].ravel()
    I = I.astype(np.uint32 if len(P) > 65535 else np.uint16)
    a_p = len(accs); accs.append({'bufferView': add(P.tobytes(), 34962), 'componentType': 5126, 'count': len(P), 'type': 'VEC3', 'min': P.min(0).tolist(), 'max': P.max(0).tolist()})
    a_n = len(accs); accs.append({'bufferView': add(Nn.tobytes(), 34962), 'componentType': 5126, 'count': len(P), 'type': 'VEC3'})
    a_u = len(accs); accs.append({'bufferView': add(U.tobytes(), 34962), 'componentType': 5126, 'count': len(P), 'type': 'VEC2'})
    a_i = len(accs); accs.append({'bufferView': add(I.tobytes(), 34963), 'componentType': 5125 if I.dtype == np.uint32 else 5123, 'count': len(I), 'type': 'SCALAR'})
    prim = {'attributes': {'POSITION': a_p, 'NORMAL': a_n, 'TEXCOORD_0': a_u}, 'indices': a_i, 'material': mi_}
    (wheel_prims[corner]['p'] if corner else prims).append(prim)
while len(buf) % 4: buf.append(0)
gl = {'asset': {'version': '2.0', 'generator': "CM'S F1 (build_am26.py)", 'copyright': 'AM26 - F1 25/F1 2026 DLC, subido a Sketchfab por DeX'},
      'scene': 0, 'scenes': [{'nodes': [0]}],
      'nodes': [{'name': 'am26', 'mesh': 0, 'children': list(range(1, 1 + len(wheel_prims)))}] + [{'name': f'wheel_{k}', 'mesh': 1 + n, 'translation': [float(x) for x in w['c']]} for n, (k, w) in enumerate(sorted(wheel_prims.items()))],
      'meshes': [{'name': 'am26', 'primitives': prims}] + [{'name': f'wheel_{k}', 'primitives': w['p']} for k, w in sorted(wheel_prims.items())],
      'materials': materials, 'textures': textures, 'images': images, 'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}],
      'accessors': accs, 'bufferViews': views_, 'buffers': [{'byteLength': len(buf)}]}
js = json.dumps(gl, separators=(',', ':')).encode()
while len(js) % 4: js += b' '
out = struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(js) + 8 + len(buf)) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(buf), b'BIN\x00') + bytes(buf)
open(os.path.join(OUT, 'am26-raw.glb'), 'wb').write(out)
print('materiales', [m['name'] for m in materials]); print('MB', round(len(out) / 1e6, 2))
