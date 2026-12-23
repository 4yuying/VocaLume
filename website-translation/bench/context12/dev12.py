"""Development timing for round 12, not evidence. usage: dev12.py KEY TAG"""
import sys
from pathlib import Path
H=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(H/'context10'),str(H/'context12')]
import trial10
from trial10 import *
import testbed8,profile12
testbed8.existing.ready=quiet
key,tag=sys.argv[1:]
testbed8.existing.launch(key,tag,'speed',None,True,False,'f16',{},profile12.harness12())
r=read(X/f'runs/{key}.json')
print([(p['name'],p['metrics']['first'],p['metrics']['full'])if'metrics'in p else(p['name'],p['ms'])for p in r['pages']])
for l in open(X/f'runs/{key}-native.tsv'):
 t=l.split('\t')
 if t[1]in('entry','backend','model','context-end','ready')or t[1:3]==['receive','1']or t[1:3]==['done','1']or t[1:3]==['receive','2']:print(t[1],t[2],round(int(t[0])/1000-r['pages'][0]['start']))
