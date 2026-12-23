"""Replays round 10's blind articles on the round 12 build. Text only, never timed. usage: replay12.py KEY TAG SEALED_KEY"""
import sys
from pathlib import Path
H=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(H/'context10'),str(H/'context12')]
import trial10,run8,dev9,profile12
from trial10 import *
key,tag,old=sys.argv[1:]
src=D/'validation/語境十/birch/文章輸入.json'
if not (X/f'runs/{key}.json').exists():
 run8.ready=dev9.lenient
 run8.launch(key,tag,'blind',src,False,False,'f16',None,profile12.harness12())
a,b=[{(p['name'],str(t['k']),t['orig']):t['value']for p in read(X/f'runs/{k}.json')['pages']for t in p.get('rows',[])}for k in (key,old)]
assert a.keys()==b.keys()
bad=[(k,b[k],a[k])for k in a if a[k]!=b[k]]
print(key,'vs',old,'segments',len(a),'different',len(bad))
for v in bad:print(*v,sep='\n  ')
