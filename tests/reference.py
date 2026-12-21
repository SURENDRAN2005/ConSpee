import numpy as np,json
rng=np.random.default_rng(21)
t=np.arange(48000)/16000
x=[rng.normal(0,.06,len(t)),.1*np.sin(t**2*900)*np.sin(14*t)**2+rng.normal(0,.001,len(t)),.03*np.sin(1234*t)+.022*np.sin(553*t)+rng.normal(0,.002,len(t)),np.r_[np.zeros(5500),rng.normal(0,.07,20000),np.zeros(5000),rng.normal(0,.05,17500)]]
x=np.stack(x).astype('f')
x.tofile('fixtures.bin')
from speech.runtime import Detector,torch
torch.set_num_threads(3)
import sys
a=Detector(sys.argv[1])
with torch.inference_mode():
 y=torch.tensor(x)
 n=torch.full((len(x),),48000)
 l=a.primary(y,n)['logits']
 z,mask=a.front(y,n)
 b=a.extra(z.half().float(),mask)
 print(l,b)
 p=a.scores(y,n)
 print(p)
 json.dump(p.tolist(),open('reference.json','w'))
