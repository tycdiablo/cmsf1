# Baja lo que hay alrededor de un circuito (Overture Maps / OpenStreetMap) a raw/<slug>.pkl
import pickle,sys,os,json,math,shapely,pyarrow.fs as fs, pyarrow.parquet as pq, numpy as np
from concurrent.futures import ThreadPoolExecutor
s=fs.S3FileSystem(anonymous=True,region='us-west-2',proxy_options=os.environ.get('HTTPS_PROXY'),connect_timeout=15,request_timeout=60)
G={f['properties']['id']:f for f in json.load(open('f1.geojson'))['features']}
COL=[['geometry','bbox','height','num_floors'],['geometry','bbox','subtype','class'],['geometry','bbox','subtype','class'],['geometry','bbox','subtype'],['geometry','bbox','subtype','class'],['geometry','bbox','subtype','class']]
IDX=[pickle.load(open(f'idx{t}.pkl','rb')) for t in range(6)]
def one(slug,gid,R=2600):
    if os.path.exists(f'raw/{slug}.pkl'): return
    c=np.array(G[gid]['geometry']['coordinates'])[:,:2];lo,la=(c.min(0)+c.max(0))/2
    dy=R/111320;dx=dy/math.cos(math.radians(la));b=(lo-dx,lo+dx,la-dy,la+dy);out={'c':(lo,la)}
    jobs=[(t,f,[i for i,g in enumerate(o) if g is None or not(g[1]<b[0] or g[0]>b[1] or g[3]<b[2] or g[2]>b[3])]) for t in range(6) for f,o in IDX[t].items() if o]
    jobs=[(t,f,[i]) for t,f,gs in jobs for i in gs]
    def rd(j):
        t,f,gs=j
        for k in range(3):
            try:
                tb=pq.ParquetFile(f,filesystem=s).read_row_groups(gs,columns=COL[t]);break
            except Exception as e:
                if k==2: raise
        bb=tb['bbox'].combine_chunks();x0,x1,y0,y1=[np.array(bb.field(n)) for n in('xmin','xmax','ymin','ymax')]
        m=~((x1<b[0])|(x0>b[1])|(y1<b[2])|(y0>b[3]))
        return t,tb.filter(m).drop(['bbox']).to_pylist()
    for t in range(6): out[t]=[]
    with ThreadPoolExecutor(8) as ex:
        for t,r in ex.map(rd,jobs): out[t]+=r
    pickle.dump(out,open(f'raw/{slug}.pkl','wb'));print(slug,len(jobs),[len(out[t]) for t in range(6)],flush=True)
os.makedirs('raw',exist_ok=True)
for a in sys.argv[1:]: one(*a.split('='))
