"""Anota en cada pista la prueba que ya hizo abrir.sh (vuelta limpia de los dos autos, al agarre exigido) en vez de repetirla con planes.sh.
uso: planes_de_abrir.py <copia de LibreCorsa> <carpeta de registros de abrir.sh> <id>[=<nombre del registro>] …"""
import datetime, json, re, sys
R, T = sys.argv[1:3]
for a in sys.argv[3:]:
    id, _, reg = a.partition('='); f = f'{R}/public/tracks/{id}/track_data.json'
    l = [x for x in open(f'{T}/{reg or id}.abr') if x.startswith('read back')][-1]
    g = float(re.search(r'at grip ([\d.]+)', l).group(1)); v = re.findall(r'([\d.]+) s \(plan ([\d.]+) s, (\d+) off, (\d+) hits, worst ([\d.]+) m\)', l)
    assert len(v) == 4 and all(x[2] == x[3] == '0' for x in v), id
    d = json.load(open(f, encoding='utf-8'))
    d['metadata']['aiPlans'] = {c: {'ok': True, 'physicsLapS': float(x[0]), 'planLapS': float(x[1]), 'wallHits': 0, 'offTrackFrames': 0, 'maxErrM': float(x[4]), 'checked': str(datetime.date.today()), 'maxGrip': g} for c, x in zip(('f12026-car', 'lc26'), v)}
    json.dump(d, open(f, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print('listo')
