# Casco 3D («Helmet Redbull - Max Verstappen», Maubian, Sketchfab, CC BY 4.0) → web/public/models/helmet.glb + plantilla.
# Uso: python3 build_helmet.py <casco.glb> <carpeta de salida>
#  · Escala a 0,29 m de largo, centrado, mirando hacia +z (la trompa del auto).
#  · Materiales: helmet_shell (la cáscara: se pinta con la imagen del casco de cada piloto, o con el color del equipo),
#    helmet_visor (visera oscura) y helmet_trim (tomas de aire y detalles, gris oscuro). Sin el diseño de Red Bull.
#  · Plantilla 2048 × 2048 con los contornos de la cáscara (mismo lugar que las coordenadas del modelo).
import sys, os, io, json, struct
import numpy as np
from PIL import Image, ImageDraw, ImageFont
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'circuito-3d'))
from glb import load, acc, prims
SRC, OUT = sys.argv[1], sys.argv[2]; os.makedirs(OUT, exist_ok=True)
j, b = load(SRC)
parts = {}
for ni, pi, p, wp, tri in prims(j, b):
    nor = acc(j, b, p['attributes']['NORMAL']).astype(np.float64)
    uv = acc(j, b, p['attributes']['TEXCOORD_0']).astype(np.float64)
    # La cáscara venía con la textura en espejo (lo que se escribía en la plantilla se leía al revés): se da vuelta en u
    if p.get('material', 0) == 0: uv[:, 0] = 1 - uv[:, 0]
    k = p.get('material', 0)
    if k in parts:  # varias piezas con el mismo material: se suman (antes quedaba sólo la última)
        a = parts[k]; parts[k] = (np.vstack([a[0], wp]), np.vstack([a[1], nor]), np.vstack([a[2], uv]), np.vstack([a[3].reshape(-1, 3), tri.reshape(-1, 3) + len(a[0])]))
    else:
        parts[k] = (wp, nor, uv, tri)
if not {0, 1, 2} <= set(parts): sys.exit('El modelo no tiene los tres materiales esperados (cáscara, visera y detalles).')
allP = np.vstack([v[0] for v in parts.values()]); mn, mx = allP.min(0), allP.max(0)
c = (mn + mx) / 2; S = 0.29 / (mx[2] - mn[2])
NAMES = {0: 'helmet_shell', 1: 'helmet_visor', 2: 'helmet_trim'}
MAT = {0: {'baseColorFactor': [1, 1, 1, 1], 'metallicFactor': 0.1, 'roughnessFactor': 0.3},
       1: {'baseColorFactor': [0.03, 0.035, 0.05, 1], 'metallicFactor': 0.7, 'roughnessFactor': 0.08},
       2: {'baseColorFactor': [0.09, 0.09, 0.1, 1], 'metallicFactor': 0.2, 'roughnessFactor': 0.5}}
buf = bytearray(); views, accs, prims_out, mats = [], [], [], []
def add(data, target):
    while len(buf) % 4: buf.append(0)
    o = len(buf); buf.extend(data); views.append({'buffer': 0, 'byteOffset': o, 'byteLength': len(data), 'target': target}); return len(views) - 1
for k in (0, 1, 2):
    wp, nor, uv, tri = parts[k]
    # a metros, centrado y girado 180° (el modelo mira hacia -z): (x, y, z) → (-x, y, -z)
    P = ((wp - c) * S) * np.array([-1, 1, -1]); N = nor * np.array([-1, 1, -1])
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    P = P.astype(np.float32); N = N.astype(np.float32); U = uv.astype(np.float32); I = tri.ravel().astype(np.uint32 if len(P) > 65535 else np.uint16)
    a = len(accs)
    accs += [{'bufferView': add(P.tobytes(), 34962), 'componentType': 5126, 'count': len(P), 'type': 'VEC3', 'min': P.min(0).tolist(), 'max': P.max(0).tolist()},
             {'bufferView': add(N.tobytes(), 34962), 'componentType': 5126, 'count': len(P), 'type': 'VEC3'},
             {'bufferView': add(U.tobytes(), 34962), 'componentType': 5126, 'count': len(P), 'type': 'VEC2'},
             {'bufferView': add(I.tobytes(), 34963), 'componentType': 5125 if I.dtype == np.uint32 else 5123, 'count': len(I), 'type': 'SCALAR'}]
    mats.append({'name': NAMES[k], 'pbrMetallicRoughness': MAT[k], 'doubleSided': True})
    prims_out.append({'attributes': {'POSITION': a, 'NORMAL': a + 1, 'TEXCOORD_0': a + 2}, 'indices': a + 3, 'material': len(mats) - 1})
while len(buf) % 4: buf.append(0)
gl = {'asset': {'version': '2.0', 'generator': "CM'S F1 (build_helmet.py)", 'copyright': 'Helmet Redbull - Max Verstappen, Maubian (Sketchfab), CC-BY-4.0'},
      'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'name': 'helmet', 'mesh': 0}], 'meshes': [{'name': 'helmet', 'primitives': prims_out}],
      'materials': mats, 'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': len(buf)}]}
js = json.dumps(gl, separators=(',', ':')).encode()
while len(js) % 4: js += b' '
out = struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(js) + 8 + len(buf)) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(buf), b'BIN\x00') + bytes(buf)
open(os.path.join(OUT, 'helmet-raw.glb'), 'wb').write(out); print('MB', round(len(out) / 1e6, 2), 'largo', 0.29)

# ── Plantilla: cáscara blanca con los contornos de cada pieza; todo lo que no es cáscara queda gris
TEX = 2048; wp, nor, uv, tri = parts[0]; px = uv * TEX
def draw(lines):
    img = Image.new('RGB', (TEX, TEX), (58, 58, 66)); dr = ImageDraw.Draw(img)
    for t in tri: dr.polygon([tuple(px[k]) for k in t], fill=(244, 244, 247))
    if lines:
        E = np.sort(np.vstack([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]), 1)
        # bordes: por posición de UV (las costuras duplican vértices)
        key = np.round(np.c_[px[E[:, 0]], px[E[:, 1]]], 1)
        k2 = np.where((key[:, 0] < key[:, 2])[:, None] | ((key[:, 0] == key[:, 2]) & (key[:, 1] <= key[:, 3]))[:, None], key, key[:, [2, 3, 0, 1]])
        uk, cnt = np.unique(k2, axis=0, return_counts=True)
        for x0, y0, x1, y1 in uk[cnt == 1]: dr.line([(x0, y0), (x1, y1)], fill=(0, 0, 0), width=3)
        try: font = ImageFont.truetype('DejaVuSans-Bold.ttf', 40); small = ImageFont.truetype('DejaVuSans.ttf', 28)
        except Exception: font = small = ImageFont.load_default()
        dr.text((60, 1640), 'Mitad de ARRIBA de la imagen:', fill=(255, 210, 0), font=small); dr.text((60, 1675), 'lado DERECHO del casco', fill=(255, 210, 0), font=font)
        dr.text((60, 1760), 'Mitad de ABAJO de la imagen:', fill=(255, 210, 0), font=small); dr.text((60, 1795), 'lado IZQUIERDO del casco', fill=(255, 210, 0), font=font)
        dr.text((60, 1880), "CM'S F1 · Plantilla del casco · blanco = se pinta", fill=(220, 220, 228), font=small)
    return img
draw(True).save(os.path.join(OUT, 'plantilla-casco.png')); draw(False).save(os.path.join(OUT, 'casco-base.png'))
print('plantillas listas')
