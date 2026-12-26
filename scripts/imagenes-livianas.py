"""Copias livianas de las imágenes pesadas de Supabase Storage, para no gastar su transferencia.

Netlify vacía la caché de imágenes en cada publicación y vuelve a bajar los originales: con logos de 4 MB eran 43 MB por vez.
Uso:  python3 -I scripts/imagenes-livianas.py media/logos/archivo.png media/news/otro.png …
Deja la copia en web/public/liviana/ y la anota en web/src/lib/livianas.json (lo lee img() en web/src/lib/img.js). El original no se toca.
"""
import io, json, pathlib, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image

WEB = pathlib.Path(__file__).resolve().parent.parent / 'web'
BASE = 'https://ksbhhczhjxorextqynjc.supabase.co/storage/v1/object/public/'
OUT, LISTA = WEB / 'public/liviana', WEB / 'src/lib/livianas.json'
OUT.mkdir(exist_ok=True)

def una(ruta):
    raw = urllib.request.urlopen(BASE + ruta, timeout=60).read()
    im = Image.open(io.BytesIO(raw))
    im = im.convert('RGBA' if im.mode in ('RGBA', 'LA', 'P') else 'RGB')
    lado = 900 if '/logos/' in ruta else 1600
    im.thumbnail((lado, lado), Image.LANCZOS)
    f = OUT / (ruta.replace('/', '_').rsplit('.', 1)[0] + '.webp')
    im.save(f, quality=86, method=6)
    return ruta, f.name, len(raw), f.stat().st_size

hechas = list(ThreadPoolExecutor(6).map(una, sys.argv[1:]))
lista = json.loads(LISTA.read_text()) if LISTA.exists() else {}
lista.update({r: n for r, n, _, _ in hechas})
LISTA.write_text(json.dumps(dict(sorted(lista.items())), indent=1) + '\n')
print(len(hechas), 'imágenes:', sum(h[2] for h in hechas) // 1000, 'KB →', sum(h[3] for h in hechas) // 1000, 'KB')
