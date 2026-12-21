"""Read only the tensor storages needed in the supplied checkpoint."""
import pickle,collections,zipfile,io,sys,json,numpy as np,os
class Tensors(pickle.Unpickler):
 def find_class(self,m,n):
  return {('collections','OrderedDict'):collections.OrderedDict,('torch','FloatStorage'):'<f4',('torch','LongStorage'):'<i8',('torch._utils','_rebuild_tensor_v2'): lambda buf,offset,size,stride,*args: np.ndarray(size,buf.dtype,buf,offset*buf.itemsize,tuple(x*buf.itemsize for x in stride))}[m,n]
 def persistent_load(self,t):
  _,dtype,key,loc,n=t
  return np.frombuffer(z.read(base+'/data/'+key),dtype,count=n)
with zipfile.ZipFile(sys.argv[1]) as z:
 base=z.namelist()[0].split('/')[0]
 bundle=Tensors(io.BytesIO(z.read(base+'/data.pkl'))).load()
assert bundle["events"]==['Prolongation','Block','SoundRep','WordRep','Interjection']
# Pack only inference parameters. [output, input, kernel] -> [output/16, kernel*input, 16]
root=os.path.dirname(os.path.abspath(__file__))+'/../dist/'
index={}
with open(root+'speech.f16','wb') as f:
 for model,prefix in [('primary',''),('companion','rt.')]:
  for k,v in bundle[model].items():
   if v.ndim==0 or 'reconstruction_head' in k or 'temporal_extractor' in k:continue
   if 'unit_embeddings' in k:v=v.T
   if v.ndim==3:v=v.transpose(0,2,1).reshape(v.shape[0],-1)
   index[prefix+k]=[f.tell()//2,*v.shape]
   if v.ndim==2 and v.shape[0]%16==0 and 'mel_filterbank' not in k:
    v=v.reshape(v.shape[0]//16,16,-1).transpose(0,2,1)
   f.write(v.astype('<f2').tobytes())
with open(root+'speech.json','w') as f:
 json.dump(dict(index=index,fusion=bundle['fusion'],events=bundle['events']),f,separators=(',',':'))
