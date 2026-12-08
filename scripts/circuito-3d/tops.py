import sys; sys.path.insert(0,sys.argv[1])
from glb import *
from PIL import Image,ImageDraw
j,b=load(sys.argv[2]); out=sys.argv[3]
allp=[]; items=[]
for ni,pi,p,wp,tri in prims(j,b):
    allp.append(wp); items.append((ni,p.get('material'),wp,tri))
A=np.vstack(allp); mn=A.min(0); mx=A.max(0)
sc=180/max(mx[0]-mn[0],mx[2]-mn[2])
tiles=[]
for ni,mat,wp,tri in items:
    im=Image.new('RGB',(190,190),'white'); d=ImageDraw.Draw(im)
    xy=(wp[:,[0,2]]-mn[[0,2]])*sc+5
    for t in tri[::max(1,len(tri)//6000)]:
        d.polygon([tuple(xy[k]) for k in t],fill='black')
    d.text((3,3),f"n{ni} m{mat} {len(tri)}",fill='red'); tiles.append(im)
cols=10; rows=(len(tiles)+cols-1)//cols
sheet=Image.new('RGB',(190*cols,190*rows),'gray')
for i,t in enumerate(tiles): sheet.paste(t,((i%cols)*190,(i//cols)*190))
sheet.save(out); print('bbox',mn,mx)
