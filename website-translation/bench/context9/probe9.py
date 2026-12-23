"""Offline question: does Sakutto's newline packing explain the wording gap?
Same Q4_K_M model through the round-7 native helper. Development articles only.
"""
import sys,os
from pathlib import Path
H=Path(__file__).resolve().parent
sys.path[:0]=[str(H.parent/'context8'),str(H.parent/'context7')]
os.environ.setdefault('TMPDIR','/Volumes/VLWeb7/tmp')
from lab7 import *
reference()
import direct
SETS=[('A',Q/'development.json'),('B',Q/'development-b.json'),('C',Q/'development-c.json'),
      ('D',D/'bench/context8/development-d.json'),('E',D/'bench/context8/development-e.json')]
def estimate(texts):
 return json.loads(sp.run(['node','--no-warnings',str(H/'tokens.mjs')],input=json.dumps(texts),text=True,capture_output=True,check=True).stdout)
def groups(paras,width=4):
 """takeBatch in session.ts: first visible prose alone, then <=48 each, <=160 total."""
 cost=estimate(paras);out=[[0]];cur=[];total=0
 for i in range(1,len(paras)):
  if cost[i]>48:
   if cur:out.append(cur);cur=[];total=0
   out.append([i]);continue
  if cur and (len(cur)>=width or total+cost[i]>160):out.append(cur);cur=[];total=0
  cur.append(i);total+=cost[i]
 if cur:out.append(cur)
 return out
class Decoder(direct.Model):
 def __init__(self,label,root,lanes=4,flag='f16'):
  self.name='nfour';self.seq=0;self.label=label
  self.log=(X/'logs'/(label+'.log')).open('xb')
  self.p=sp.Popen([str((root/binfile)),str(M),str(root/libs),flag],stdin=sp.PIPE,stdout=sp.PIPE,stderr=self.log,env=dict(env(),VL_PAGE_LANES=str(lanes)))
  first=self.p.stdout.readline().split();assert first and first[0]==b'ready',(label,first);print('ready',first)
def one(model,text,lang,ctx=''):
 r=model.batch([direct.parts(text,lang,ctx)],limit=480)[0]
 assert r['status']=='done',r
 return r['value'].strip()
def pack(model,rows,lang,ctx='',label=False):
 text='\n'.join(('[%02d] '%(i+1)+s if label else s)for i,s in enumerate(rows))
 out=[l.strip()for l in one(model,text,lang,ctx).split('\n')]
 if len(out)!=len(rows) or not all(out):return None
 if label:
  if not all(l.startswith('[%02d]'%(i+1))for i,l in enumerate(out)):return None
  out=[l[4:].strip()for l in out]
 return out
def run(label):
 out={};miss={}
 with Decoder(label,X/'ui-proof7')as m:
  for code,f in SETS:
   n=0
   for a in read(f):
    P=a['paras'];lang=a['lang'];solo=[one(m,s,lang)for s in P]
    res={'solo':solo}
    for name,w,lab,ctx in [('pack4',4,0,0),('pack8',8,0,0),('label4',4,1,0),('pack4ctx',4,0,1),('pack3',3,0,0),('pack2',2,0,0)]:
     vals=list(solo)
     for g in groups(P,w):
      if len(g)<2:continue
      got=pack(m,[P[i]for i in g],lang,P[g[0]-1]if ctx else '',bool(lab))
      if got is None:miss.setdefault(name,[]).append(f'{code}{n+g[0]+1}x{len(g)}');continue
      for i,v in zip(g,got):vals[i]=v
     res[name]=vals
    for i,s in enumerate(P):out[f'{code}{n+i+1}']=dict(lang=lang,src=s,**{k:v[i]for k,v in res.items()})
    n+=len(P)
   print(code,n,flush=True)
 save(X/'runs'/(label+'.json'),dict(rows=out,miss=miss));print('line mismatch',miss)
if __name__=='__main__':run(sys.argv[1])
