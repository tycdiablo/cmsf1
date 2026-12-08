import sys, json, struct, numpy as np
sys.path.insert(0, '.')
from load import load
CELL = float(sys.argv[1]) if len(sys.argv) > 1 else 14.0
OUT = sys.argv[2] if len(sys.argv) > 2 else 'out.glb'
P, C, I, j = load()
x, y, z = P[:, 0], P[:, 1], P[:, 2]

# Centro de cada rueda (por las coordenadas de los vértices de cada goma)
def wheel(x0, x1, side):
    m = (x > x0) & (x < x1) & (np.sign(y) == side) & (np.abs(y) > 600)
    return np.array([(x[m].min() + x[m].max()) / 2, (z[m].min() + z[m].max()) / 2])
W = [(wheel(-450, 370, s), s) for s in (-1, 1)] + [(wheel(2950, 3700, s), s) for s in (-1, 1)]

# Zona de cada triángulo por su centro: 0 pintura principal, 1 secundaria, 2 carbono, 3 goma, 4 llanta
c = P[I].mean(axis=1); cx, cy, cz = c[:, 0], c[:, 1], c[:, 2]
reg = np.zeros(len(I), np.int8)
reg[cz < 45] = 2                                                            # piso / tabla
reg[(cx < -560) & (cz < 420) & ~((np.abs(cy) < 200) & (cz > 150))] = 1        # alerón delantero (no la trompa)
reg[(cx > 3650) & (cz > 300)] = 1                                            # alerón trasero
reg[(cx > 3650) & (cz <= 300)] = 2                                           # difusor
reg[(cz > 850) & (cx > 2000) & (cx < 3600) & (np.abs(cy) < 70)] = 1          # aleta de la cubierta del motor
reg[(cz > 930)] = 1                                                          # toma de aire arriba del piloto
reg[(reg == 0) & (cz < 165) & (np.abs(cy) > 380) & (cx > 1000) & (cx < 3300)] = 1   # franja baja de los pontones (livery)
for (cxz, side) in W:
    d = np.hypot(cx - cxz[0], cz - cxz[1])
    on = (np.sign(cy) == side) & (np.abs(cy) > 520) & (d < 370)
    reg[on & (d >= 240)] = 3
    reg[on & (d < 240)] = 4

# Simplificación por agrupamiento: los vértices de cada celda (por zona) se juntan en uno
tri_v = I.ravel(); tri_r = np.repeat(reg, 3)
q = np.floor(P[tri_v] / CELL).astype(np.int64)
key = np.stack([tri_r.astype(np.int64), q[:, 0], q[:, 1], q[:, 2]], 1)
uk, inv = np.unique(key, axis=0, return_inverse=True)
inv = inv.ravel()
sums = np.zeros((len(uk), 3)); np.add.at(sums, inv, P[tri_v]); cnt = np.bincount(inv, minlength=len(uk))
V = sums / cnt[:, None]
T = inv.reshape(-1, 3)
ok = (T[:, 0] != T[:, 1]) & (T[:, 1] != T[:, 2]) & (T[:, 0] != T[:, 2])
T, R = T[ok], reg[ok]
Ts = np.sort(T, 1); _, first = np.unique(np.concatenate([Ts, R[:, None]], 1), axis=0, return_index=True)
T, R = T[np.sort(first)], R[np.sort(first)]

# A metros y a la orientación de three.js (el modelo viene con Z para arriba): (x, y, z) → (x, z, -y)
V = np.stack([V[:, 0], V[:, 2], -V[:, 1]], 1) / 1000.0
V -= np.array([(V[:, 0].min() + V[:, 0].max()) / 2, V[:, 1].min(), (V[:, 2].min() + V[:, 2].max()) / 2])

# Normales suaves por vértice
fn = np.cross(V[T[:, 1]] - V[T[:, 0]], V[T[:, 2]] - V[T[:, 0]])
N = np.zeros_like(V); [np.add.at(N, T[:, k], fn) for k in range(3)]
N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)

NAMES = ['paint_primary', 'paint_secondary', 'carbon', 'tyre', 'rim']
BASE = [[0.85, 0.1, 0.1, 1], [0.95, 0.95, 0.95, 1], [0.06, 0.06, 0.07, 1], [0.03, 0.03, 0.03, 1], [0.35, 0.36, 0.38, 1]]
ROUGH = [0.35, 0.35, 0.6, 0.9, 0.3]; METAL = [0.3, 0.3, 0.1, 0.0, 0.8]
buf = bytearray(); views = []; accs = []; prims = []
def add(arr, target=None):
    while len(buf) % 4: buf.append(0)
    off = len(buf); b = arr.tobytes(); buf.extend(b)
    views.append({'buffer': 0, 'byteOffset': off, 'byteLength': len(b), **({'target': target} if target else {})})
    return len(views) - 1
for r in range(5):
    tr = T[R == r]
    if not len(tr): continue
    used, local = np.unique(tr.ravel(), return_inverse=True)
    pv = V[used].astype(np.float32); nv = N[used].astype(np.float32)
    idx = local.reshape(-1).astype(np.uint32 if len(used) > 65535 else np.uint16)
    a_p = len(accs); accs.append({'bufferView': add(pv, 34962), 'componentType': 5126, 'count': len(pv), 'type': 'VEC3', 'min': pv.min(0).tolist(), 'max': pv.max(0).tolist()})
    a_n = len(accs); accs.append({'bufferView': add(nv, 34962), 'componentType': 5126, 'count': len(nv), 'type': 'VEC3'})
    a_i = len(accs); accs.append({'bufferView': add(idx, 34963), 'componentType': 5125 if idx.dtype == np.uint32 else 5123, 'count': len(idx), 'type': 'SCALAR'})
    prims.append({'attributes': {'POSITION': a_p, 'NORMAL': a_n}, 'indices': a_i, 'material': r})
    print(NAMES[r], 'triangulos', len(tr))
while len(buf) % 4: buf.append(0)
gl = {
    'asset': {'version': '2.0', 'generator': 'CMS F1 (simplificado)', 'copyright': 'F1 2026 concept (polygon model) por Qvist_designs, CC-BY-4.0, https://sketchfab.com/3d-models/f1-2026-concept-polygon-model-ea3bde709b1e4dc9b0ec8557d106ed42'},
    'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'name': 'f1-car', 'mesh': 0}],
    'meshes': [{'name': 'f1-car', 'primitives': prims}],
    'materials': [{'name': NAMES[k], 'pbrMetallicRoughness': {'baseColorFactor': BASE[k], 'metallicFactor': METAL[k], 'roughnessFactor': ROUGH[k]}} for k in range(5)],
    'accessors': accs, 'bufferViews': views, 'buffers': [{'byteLength': len(buf)}],
}
js = json.dumps(gl, separators=(',', ':')).encode()
while len(js) % 4: js += b' '
out = struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(js) + 8 + len(buf)) + struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(buf), b'BIN\x00') + bytes(buf)
open(OUT, 'wb').write(out)
print('total triangulos', len(T), 'vertices', len(V), 'tamaño', round(len(out) / 1e6, 2), 'MB', 'largo', round(V[:, 0].max() - V[:, 0].min(), 2), 'm')
