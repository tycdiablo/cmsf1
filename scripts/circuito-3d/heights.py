# Alturas del asfalto a lo largo del trazado + matriz modelo→unidades del SVG. Escribe la entrada en tracks.json.
# Uso: python3 heights.py <glb original> <carpeta con align.npz y svgpts.json> <tracks.json> <slug> <nodos del asfalto, ej. 82,98> <archivo.glb> <MB>
import sys,json,os; sys.path.insert(0,os.path.dirname(__file__))
from glb import *
src,d,out,slug,nodes,fname,mb=sys.argv[1:8]; nodes={int(x) for x in nodes.split(',')}
j,b=load(src)
A=np.load(d+'/align.npz'); c=float(A['c']); Rm=A['Rm']; t=A['t']
R=np.vstack([wp for ni,pi,p,wp,tri in prims(j,b) if ni in nodes])
sv=json.load(open(d+'/svgpts.json')); S=np.array(sv['o'])[::2]
M=c*(S@Rm.T)+t
H=np.array([np.median(R[((R[:,0]-x)**2+(R[:,2]-z)**2)<64,1]) if (((R[:,0]-x)**2+(R[:,2]-z)**2)<64).any() else np.nan for x,z in M])
bad=np.isnan(H); i=np.arange(len(H)); H[bad]=np.interp(i[bad],i[~bad],H[~bad])
Hs=np.convolve(np.r_[H[-4:],H,H[:4]],np.ones(9)/9,'valid'); y0=float(Hs[0])
Rt=Rm.T/c; m=np.eye(4); m[0,0],m[0,2]=Rt[0,0],Rt[0,1]; m[2,0],m[2,2]=Rt[1,0],Rt[1,1]; m[1,1]=1/c
off=-(Rt@t); m[0,3],m[2,3]=off[0],off[1]; m[1,3]=-y0/c
tr=json.load(open(out)) if os.path.exists(out) else {}
tr.setdefault(slug,{}).update({'file':fname,'size_mb':float(mb),'matrix':m.T.ravel().round(7).tolist(),'heights':[round(float(h),4) for h in (Hs-y0)/c],'path_len':round(sv['L'],2)})
json.dump(tr,open(out,'w'),separators=(',',':'))
