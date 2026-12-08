# Eje real de la pista y ancho, sacados del modelo (malla del asfalto), respecto del trazado SVG.
# Uso: python3 centerline.py <glb> <carpeta con align.npz y svgpts.json> <tracks.json> <slug> <nodo centro> <nodo ancho> <largo_km> [pit_lat]
import sys,json,os; sys.path.insert(0,os.path.dirname(__file__))
from glb import *
src,d,out,slug,ncen,nw,lkm=sys.argv[1:8]; pit=float(sys.argv[8]) if len(sys.argv)>8 else None
ncen,nw=int(ncen),int(nw)
j,b=load(src)
A=np.load(d+'/align.npz'); c=float(A['c']); Rm=A['Rm']; t=A['t']
sv=json.load(open(d+'/svgpts.json')); S=np.array(sv['o'])[::2]; L=sv['L']; k=float(lkm)*1000/L; n=len(S)
road={}
for ni,pi,p,wp,tri in prims(j,b):
    if ni in (ncen,nw): road.setdefault(ni,[]).append(((wp[:,[0,2]]-t)@Rm)/c*k)
road={kk:np.vstack(v) for kk,v in road.items()}
Sm=S*k; cen=np.full(n,np.nan); half=np.full(n,np.nan)
for i in range(n):
    tg=Sm[(i+1)%n]-Sm[i-1]; tg/=np.linalg.norm(tg); nr=np.array([-tg[1],tg[0]])
    rel=road[ncen]-Sm[i]; al=rel@tg; la=rel@nr; sel=(abs(al)<5)&(abs(la)<16)
    if sel.sum()>=2: cen[i]=(la[sel].min()+la[sel].max())/2
    rel=road[nw]-Sm[i]; al=rel@tg; la=rel@nr; sel=(abs(al)<5)&(abs(la)<16)
    if sel.sum()>=2 and not np.isnan(cen[i]):
        lo=la[sel][la[sel]<cen[i]]; hi=la[sel][la[sel]>cen[i]]
        if len(lo) and len(hi): half[i]=min(cen[i]-lo.min(), hi.max()-cen[i])
idx=np.arange(n)
for arr in (cen,half):
    bad=np.isnan(arr); arr[bad]=np.interp(idx[bad],idx[~bad],arr[~bad],period=n)
sm=lambda a,w: np.convolve(np.r_[a[-w:],a,a[:w]],np.ones(2*w+1)/(2*w+1),'valid')
cen=sm(cen,6); half=np.clip(sm(half,6),5.0,8.0)
tr=json.load(open(out)); e=tr[slug]
e['center_off']=[round(float(x),2) for x in cen]; e['half_width']=[round(float(x),2) for x in half]
if pit is not None: e['pit_lat']=pit
json.dump(tr,open(out,'w'),separators=(',',':'))
print('centro: med %.2f p5 %.2f p95 %.2f | medio ancho: med %.2f min %.2f max %.2f'%(np.median(cen),np.percentile(cen,5),np.percentile(cen,95),np.median(half),half.min(),half.max()))
