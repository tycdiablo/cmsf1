import sys,json; sys.path.insert(0,sys.argv[1])
from glb import *
d=sys.argv[3]
j,b=load(sys.argv[2])
road=None
for ni,pi,p,wp,tri in prims(j,b):
    if ni==98: road=(wp,tri)
wp,tri=road
cent=wp[tri].mean(1)
R=np.vstack([wp,cent])[:,[0,2]]
sv=json.load(open(d+'/svgpts.json')); S=np.array(sv['o']); Lsvg=sv['L']
# road length estimate: we want scale so that path length ~ 5412 m
def nn(A,B):
    out=np.empty(len(A),int); dd=np.empty(len(A))
    for i in range(0,len(A),500):
        D=((A[i:i+500,None,:]-B[None,:,:])**2).sum(-1); k=D.argmin(1); out[i:i+500]=k; dd[i:i+500]=D[np.arange(len(k)),k]
    return out,dd
def umeyama(X,Y):
    mx,my=X.mean(0),Y.mean(0); Xc,Yc=X-mx,Y-my
    U,s,Vt=np.linalg.svd(Yc.T@Xc/len(X)); D=np.eye(2)
    if np.linalg.det(U@Vt)<0: D[1,1]=-1
    Rm=U@D@Vt; c=(s*np.diag(D)).sum()/((Xc**2).sum()/len(X)); t=my-c*Rm@mx; return c,Rm,t
Rsub=R[::max(1,len(R)//6000)]
best=None
for mir in (1,-1):
    X0=S*np.array([1,mir])
    for a in range(0,360,10):
        th=np.radians(a); Rm=np.array([[np.cos(th),-np.sin(th)],[np.sin(th),np.cos(th)]])
        c=5412/Lsvg
        X=X0[::4]; t=Rsub.mean(0)-c*(Rm@X.mean(0))
        for it in range(25):
            Y=c*(X@Rm.T)+t; k,dd=nn(Y,Rsub)
            c,Rm,t=umeyama(X,Rsub[k])
        Y=c*(X@Rm.T)+t; k,dd=nn(Y,Rsub); err=np.sqrt(dd).mean()
        if best is None or err<best[0]: best=(err,mir,a,c,Rm,t)
err,mir,a,c,Rm,t=best
print('err m',err,'mirror',mir,'rot0',a,'scale',c,'len m',c*Lsvg)
np.savez(d+'/align.npz',mir=mir,c=c,Rm=Rm,t=t)
from PIL import Image,ImageDraw
mn=R.min(0); sc=900/(R.max(0)-mn).max()
im=Image.new('RGB',(920,920),'white'); dr=ImageDraw.Draw(im)
for p in R[::3]: x,y=(p-mn)*sc+10; dr.point((x,y),fill='gray')
Y=c*((S*np.array([1,mir]))@Rm.T)+t
pts=[tuple((p-mn)*sc+10) for p in Y]; dr.line(pts+[pts[0]],fill='red',width=2)
x,y=pts[0]; dr.ellipse((x-6,y-6,x+6,y+6),fill='blue'); x,y=pts[40]; dr.ellipse((x-4,y-4,x+4,y+4),fill='green')
im.save(d+'/align.png')
