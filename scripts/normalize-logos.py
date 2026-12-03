"""Recorta y normaliza logos de equipos a un lienzo común (por área visual).
Uso: python3 scripts/normalize-logos.py origen:destino[:blanco] ...
"""
import sys
from PIL import Image

W, H, TARGET = 800, 450, 340  # lienzo 16:9; TARGET = lado del cuadrado de área equivalente
MAXW, MAXH = 700, 360

for arg in sys.argv[1:]:
    src, dst, *flags = arg.split(':')
    im = Image.open(src).convert('RGBA')
    a = im.getchannel('A').point(lambda v: 255 if v > 24 else 0)
    im = im.crop(a.getbbox())
    if 'blanco' in flags:  # rellenar en blanco, conservando la transparencia
        white = Image.new('RGBA', im.size, (255, 255, 255, 255))
        white.putalpha(im.getchannel('A'))
        im = white
    w, h = im.size
    s = TARGET / (w * h) ** 0.5
    s = min(s, MAXW / w, MAXH / h)
    im = im.resize((round(w * s), round(h * s)), Image.LANCZOS)
    out = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    out.paste(im, ((W - im.width) // 2, (H - im.height) // 2), im)
    out.save(dst, 'WEBP', quality=90, method=6)
    print(dst, im.size)
