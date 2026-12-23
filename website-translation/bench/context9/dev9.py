"""Development comparison. Never opens blind material."""
import os,sys
from pathlib import Path
H=Path(__file__).resolve().parent
os.environ.setdefault('TMPDIR','/Volumes/VLWeb7/tmp')
sys.path[:0]=[str(H),str(H.parent/'context8'),str(H.parent/'context7')]
import json
import pages8
from pages8 import *
OFF=read(X/'runs/probe9-a.json')['rows']
def show(tags):
 """Match against stock Sakutto output and the offline packed decode, per tag."""
 for t in tags:
  n=same=off=0;miss=[]
  for code in 'de':
   for a in range(1,4):
    f=X/f'runs/text8-{code}-{t}-{a}.json'
    g=[p for p in (X/f'runs/text8-{code}-sak-{b}.json'for b in (1,2,3))if p.exists()]
    if f.exists()and read(X/f'runs/text8-{code}-{t}-{a}-load.json')['status']==0:break
   else:raise RuntimeError(t)
   ref=[r for r in map(read,g)if not r.get('error')and len(r['pages'])==4][-1]
   get=lambda r:[v['value']for p in r['pages']for v in p['rows'][1:]]
   for i,(v,s)in enumerate(zip(get(read(f)),get(ref)),1):
    n+=1;same+=v==s;o=OFF[f'{code.upper()}{i}'];off+=v==o['pack4']
    if v!=s:miss.append(f'{code.upper()}{i}')
  print(t,n,'same as Sakutto',same,'same as offline pack4',off,'diff',miss[:40])
def lenient(n=2):
 """Development text only, times are discarded: CPU load may be high. Memory pressure,
 competing inference, disk and swap conditions stay. The formal gate is untouched."""
 import time
 hist=[];seq=0
 for ix in range(120):
  v=trial8_observe();hist.append(v)
  seq=seq+1 if v[2]==1 and v[3]==0 and v[5]>1200 and v[9]>=48 and(len(hist)<2 or hist[-2][-1]==v[-1])else 0
  if seq==n:return hist
  time.sleep(2)
 raise RuntimeError('Memory busy')
import lab7,run8,place9
def timed(prefix,which,tags):
 """Interleaved development runs under the same load, for direction only."""
 for i,code in enumerate(which):
  for tag in tags[::1 if i%2==0 else -1]:
   label=f'{prefix}-{code}-{tag}'
   if (X/f'runs/{label}-load.json').exists():continue
   try:launch(label,tag,'blind',source=N/f'development-{code}.json')
   except Exception as ex:print('Stopped',label,type(ex).__name__,flush=True)
trial8_observe=lab7.observe
if __name__=='__main__':
 run8.ready=lenient
 if sys.argv[1]=='show':show(sys.argv[2].split(','))
 elif sys.argv[1]=='timed':timed(sys.argv[2],sys.argv[3],sys.argv[4].split(','))
 elif sys.argv[1]=='pages':
  for i,tag in enumerate(sys.argv[3].split(',')):
   try:launch(f'{sys.argv[2]}-{i}-{tag}',tag,'speed')
   except Exception as ex:print('Stopped',tag,type(ex).__name__,ex,flush=True)
 else:dev(sys.argv[2],sys.argv[3].split(','))
