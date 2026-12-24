import pyarrow.fs as fs, pyarrow.parquet as pq, os, pickle, sys
from concurrent.futures import ThreadPoolExecutor
s=fs.S3FileSystem(anonymous=True,region='us-west-2',proxy_options=os.environ.get('HTTPS_PROXY'),connect_timeout=15,request_timeout=30)
R='overturemaps-us-west-2/release/2026-12-16.0/'
T=['theme=buildings/type=building','theme=base/type=water','theme=base/type=land_use','theme=base/type=land_cover','theme=base/type=land','theme=transportation/type=segment']
def one(f):
    for k in range(3):
        try:
            m=pq.ParquetFile(f.path,filesystem=s).metadata;break
        except Exception as e:
            if k==2: return f.path,None
    names={m.schema.column(i).path:i for i in range(m.num_columns)}
    o=[]
    for g in range(m.num_row_groups):
        r=m.row_group(g);st=[r.column(names['bbox.'+c]).statistics for c in('xmin','xmax','ymin','ymax')]
        o.append((st[0].min,st[1].max,st[2].min,st[3].max) if all(st) else None)
    return f.path,o
t=sys.argv[1]
fl=[f for f in s.get_file_info(fs.FileSelector(R+T[int(t)])) if f.path.endswith('.parquet')]
print(T[int(t)],len(fl),sum(f.size for f in fl)/1e9,flush=True)
with ThreadPoolExecutor(24) as ex: res=dict(ex.map(one,fl))
pickle.dump(res,open(f'idx{t}.pkl','wb'));print('ok',sum(v is None for v in res.values()),sum(len(v or []) for v in res.values()))
