import json,struct,numpy as np
CT={5120:np.int8,5121:np.uint8,5122:np.int16,5123:np.uint16,5125:np.uint32,5126:np.float32}
NC={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}
def load(path):
    f=open(path,'rb'); f.read(12); cl,_=struct.unpack('<II',f.read(8)); j=json.loads(f.read(cl)); bl,_=struct.unpack('<II',f.read(8)); b=f.read(bl); return j,b
def acc(j,b,i):
    a=j['accessors'][i]; bv=j['bufferViews'][a['bufferView']]; n=NC[a['type']]; dt=np.dtype(CT[a['componentType']])
    off=bv.get('byteOffset',0)+a.get('byteOffset',0); stride=bv.get('byteStride',0) or dt.itemsize*n
    raw=np.frombuffer(b,dtype=np.uint8,count=stride*(a['count']-1)+dt.itemsize*n,offset=off)
    arr=np.lib.stride_tricks.as_strided(raw,shape=(a['count'],dt.itemsize*n),strides=(stride,1)).copy().view(dt).reshape(a['count'],n)
    if a.get('normalized'): arr=arr.astype(np.float32)/np.iinfo(dt).max
    return arr
def node_mat(n):
    if 'matrix' in n: return np.array(n['matrix']).reshape(4,4).T
    t=n.get('translation',[0,0,0]); x,y,z,w=n.get('rotation',[0,0,0,1]); s=n.get('scale',[1,1,1])
    R=np.array([[1-2*(y*y+z*z),2*(x*y-z*w),2*(x*z+y*w)],[2*(x*y+z*w),1-2*(x*x+z*z),2*(y*z-x*w)],[2*(x*z-y*w),2*(y*z+x*w),1-2*(x*x+y*y)]])
    M=np.eye(4); M[:3,:3]=R*np.array(s); M[:3,3]=t; return M
def world(j):
    W={}
    def walk(i,P):
        M=P@node_mat(j['nodes'][i]); W[i]=M
        for c in j['nodes'][i].get('children',[]): walk(c,M)
    for r in j['scenes'][0]['nodes']: walk(r,np.eye(4))
    return W
def prims(j,b):
    W=world(j)
    for ni,n in enumerate(j['nodes']):
        if 'mesh' not in n: continue
        for pi,p in enumerate(j['meshes'][n['mesh']]['primitives']):
            pos=acc(j,b,p['attributes']['POSITION']).astype(np.float64)
            wp=(W[ni]@np.c_[pos,np.ones(len(pos))].T).T[:,:3]
            idx=acc(j,b,p['indices']).ravel() if 'indices' in p else np.arange(len(pos))
            yield ni,pi,p,wp,idx.reshape(-1,3)
