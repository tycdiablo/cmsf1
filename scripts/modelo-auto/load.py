import json,struct,numpy as np
import os
SRC=os.environ.get('MODELO', 'f1_2026_concept_polygon_model.glb')  # el .glb original (40 MB, no se guarda en el repo)
CT={5120:np.int8,5121:np.uint8,5122:np.int16,5123:np.uint16,5125:np.uint32,5126:np.float32}
NC={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4}
def load():
  f=open(SRC,'rb').read()
  clen,_=struct.unpack('<I4s',f[12:20]); j=json.loads(f[20:20+clen])
  off=20+clen; blen,_=struct.unpack('<I4s',f[off:off+8]); bin_=f[off+8:off+8+blen]
  def acc(i):
    a=j['accessors'][i]; bv=j['bufferViews'][a['bufferView']]
    dt=np.dtype(CT[a['componentType']]); n=NC[a['type']]
    st=bv.get('byteStride',0) or dt.itemsize*n
    base=bv.get('byteOffset',0)+a.get('byteOffset',0)
    raw=np.frombuffer(bin_,dtype=np.uint8,count=st*(a['count']-1)+dt.itemsize*n,offset=base)
    arr=np.lib.stride_tricks.as_strided(raw.view(np.uint8),shape=(a['count'],n*dt.itemsize),strides=(st,1)).copy().view(dt).reshape(a['count'],n)
    if a.get('normalized') and dt!=np.float32: arr=arr.astype(np.float32)/np.iinfo(dt).max
    return arr.astype(np.float32) if dt==np.float32 or a.get('normalized') else arr
  P=[];C=[];I=[];base=0
  for m in j['meshes']:
    for p in m['primitives']:
      pos=acc(p['attributes']['POSITION']); col=acc(p['attributes']['COLOR_0'])[:,:3]
      idx=acc(p['indices']).ravel().astype(np.int64) if 'indices' in p else np.arange(len(pos))
      P.append(pos);C.append(col);I.append(idx+base);base+=len(pos)
  return np.concatenate(P),np.concatenate(C),np.concatenate(I).reshape(-1,3),j
