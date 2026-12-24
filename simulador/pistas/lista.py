"""Arma public/tracks/index.json del juego y web/src/lib/simTracks.json (circuitos y pilotos que muestra la página Simulador). `python lista.py <copia de LibreCorsa>`"""
import json, os, sys
H = os.path.dirname(os.path.abspath(__file__)); R = sys.argv[1]
CFG = json.load(open(f'{H}/circuitos.json', encoding='utf-8')); out = []
ix = {c['id']: json.load(open(f)) for c in CFG.values() if os.path.exists(f := f"{R}/public/tracks/{c['id']}/circuit.json")}
json.dump(list(ix.values()), open(f'{R}/public/tracks/index.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
for slug, c in CFG.items():
    if c['id'] not in ix: print('falta', c['id']); continue
    d = json.load(open(f"{R}/public/tracks/{c['id']}/track_data.json")); S = d['samples']; k = max(1, len(S) // 90); P = [(s['p'][0], s['p'][2]) for s in S[::k]]
    x0, x1 = min(p[0] for p in P), max(p[0] for p in P); y0, y1 = min(p[1] for p in P), max(p[1] for p in P); f = 92 / max(x1 - x0, y1 - y0); ox, oy = (100 - (x1 - x0) * f) / 2, (100 - (y1 - y0) * f) / 2
    out.append({'slug': slug, 'id': c['id'], 'nombre': c['nombre'], 'pais': c['pais'], 'km': round(ix[c['id']]['lengthM'] / 1000, 3), 'curvas': ix[c['id']]['turns'], 'd': 'M' + 'L'.join(f'{(x - x0) * f + ox:.1f} {(y - y0) * f + oy:.1f}' for x, y in P) + 'Z'})
L = json.load(open(f'{H}/../liga.json', encoding='utf-8')); T = {t['id']: t for t in L['equipos']}
json.dump({'circuitos': out, 'pilotos': [{'livery': 'liga_' + p['codigo'].lower(), 'nombre': p['nombre'], 'equipo': T[p['equipo']]['nombre']} for p in L['pilotos']]}, open(f'{H}/../../web/src/lib/simTracks.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':')); print(len(out), 'circuitos')
