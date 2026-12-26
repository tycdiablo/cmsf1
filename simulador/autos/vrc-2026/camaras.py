"""Acomoda las cámaras del auto de VRC (van en los `extras` del nodo CAR del modelo). uso: camaras.py <modelo.glb>"""
import json, struct, sys
CAM = {'tcam': {'pos': [0, 1.33, -0.17], 'pitchDeg': -12, 'fov': 62}, 'cockpit': {'pos': [-0.001, 0.755, 0.265], 'pitchDeg': -4, 'fov': 60}}
f = sys.argv[1]; b = open(f, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]; j = json.loads(b[20:20 + n])
car = [x for x in j['nodes'] if x.get('name') == 'CAR'][0]; car['extras']['cameras'].update(CAM)
t = json.dumps(j, separators=(',', ':'), ensure_ascii=False).encode(); t += b' ' * (-len(t) % 4); r = b[20 + n:]
open(f, 'wb').write(b[:8] + struct.pack('<III', 20 + len(t) + len(r), len(t), 0x4E4F534A) + t + r)
