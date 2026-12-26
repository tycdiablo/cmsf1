"""Acomoda las cámaras de los autos con permiso (van en los `extras` del nodo CAR del modelo). uso: camaras.py <modelo.glb>"""
import json, os, struct, sys
CAMS = {
    # T-cam como la del LC26 y la de la tele: apenas sobre el casco, con el halo a media pantalla
    'formula-1-2026.glb': {'tcam': {'pos': [0.08, 1.10, -0.16], 'pitchDeg': -13, 'fov': 55}, 'cockpit': {'pos': [-0.001, 0.755, 0.265], 'pitchDeg': -4, 'fov': 60}},
    'ferrari-f2002.glb': {'tcam': {'pos': [0.08, 1.04, -0.5], 'pitchDeg': -11, 'fov': 55}},
}
f = sys.argv[1]; b = open(f, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n])
car = [x for x in j['nodes'] if x.get('name') == 'CAR'][0]; car['extras']['cameras'].update(CAMS.get(os.path.basename(f), {}))
t = json.dumps(j, separators=(',', ':'), ensure_ascii=False).encode(); t += b' ' * (-len(t) % 4); r = b[20 + n:]
open(f, 'wb').write(b[:8] + struct.pack('<III', 20 + len(t) + len(r), len(t), 0x4E4F534A) + t + r)
