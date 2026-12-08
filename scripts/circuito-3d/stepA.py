# Paso A: texturas. Reemplaza logos de terceros por el de CM'S F1, achica a 512 px y pasa a JPEG lo opaco.
import json,struct,sys,io
from PIL import Image
src,logo,out=sys.argv[1:4]
LOGOS={40,45,46,47,48,49,51,52,62,67,81,89,90,98,103}
f=open(src,'rb'); f.read(12); cl,_=struct.unpack('<II',f.read(8)); j=json.loads(f.read(cl)); bl,_=struct.unpack('<II',f.read(8)); B=f.read(bl)
mark=Image.open(logo).convert('RGBA')
def banner(w,h,bg=(225,6,0)):
    im=Image.new('RGBA',(w,h),bg+(255,))
    m=mark.copy(); m.thumbnail((int(w*0.86),int(h*0.78)),Image.LANCZOS)
    im.alpha_composite(m,((w-m.width)//2,(h-m.height)//2)); return im
# imágenes que necesitan transparencia
alpha_imgs=set()
for m in j['materials']:
    if m.get('alphaMode') in ('MASK','BLEND'):
        t=m.get('pbrMetallicRoughness',{}).get('baseColorTexture',{}).get('index')
        if t is not None: alpha_imgs.add(j['textures'][t]['source'])
newdata={}
for i,im in enumerate(j['images']):
    bv=j['bufferViews'][im['bufferView']]; o=bv.get('byteOffset',0)
    I=Image.open(io.BytesIO(B[o:o+bv['byteLength']])); I=I.convert('RGBA')
    if i in LOGOS:
        w,h=I.size
        if i==62:  # cartel con reloj: sólo la parte verde de arriba
            top=int(h*0.72); I.paste(banner(w,top,(20,20,28)),(0,0))
        else:
            I=banner(w,h, (20,20,28) if i in (40,47,48,49,67,81) else (225,6,0))
    s=min(1,512/max(I.size))
    if s<1: I=I.resize((max(1,round(I.width*s)),max(1,round(I.height*s))),Image.LANCZOS)
    buf=io.BytesIO()
    if i in alpha_imgs and I.getchannel('A').getextrema()[0]<250:
        I.quantize(colors=256,method=Image.FASTOCTREE).save(buf,'PNG',optimize=True); im['mimeType']='image/png'
    else:
        I.convert('RGB').save(buf,'JPEG',quality=80,optimize=True); im['mimeType']='image/jpeg'
    newdata[im['bufferView']]=buf.getvalue()
# reempaquetar BIN
out_bin=bytearray()
for k,bv in enumerate(j['bufferViews']):
    data=newdata.get(k)
    if data is None: o=bv.get('byteOffset',0); data=B[o:o+bv['byteLength']]
    while len(out_bin)%4: out_bin.append(0)
    bv['byteOffset']=len(out_bin); bv['byteLength']=len(data); out_bin+=data
while len(out_bin)%4: out_bin.append(0)
j['buffers']=[{'byteLength':len(out_bin)}]
js=json.dumps(j,separators=(',',':')).encode()
while len(js)%4: js+=b' '
g=struct.pack('<III',0x46546C67,2,12+8+len(js)+8+len(out_bin))+struct.pack('<II',len(js),0x4E4F534A)+js+struct.pack('<II',len(out_bin),0x004E4942)+bytes(out_bin)
open(out,'wb').write(g)
print('MB',len(g)/1e6,'imgs MB',sum(map(len,newdata.values()))/1e6,'alpha',len(alpha_imgs))
