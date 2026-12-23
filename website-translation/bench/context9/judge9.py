"""Anonymous development comparison. Prints only rows that differ, order shuffled per row.
usage: judge9.py make PREFIX d|e tag,tag,tag | score PREFIX d|e"""
import sys,json,random,hashlib
from pathlib import Path
R=Path('/Volumes/VLWeb7/runs');O=Path(__file__).resolve().parents[2]/'validation/語境九/開發'
op,pre,codes,*a=sys.argv[1:]
key=O/f'判讀-{pre}-{codes}-對照.json';sc=O/f'判讀-{pre}-{codes}-評分.tsv'
def rows(tag):
 out=[]
 for c in codes:
  r=json.loads((R/f'{pre}-{c}-{tag}.json').read_text());assert not r.get('error')
  out+=[(f'{c.upper()}{i}',v['source'],v['value'],p['name'],v['ms'])for i,(p,v)in enumerate(((p,v)for p in r['pages']for v in p['rows'][1:]),1)]
 return out
if op=='make':
 tags=a[0].split(',');T=[rows(t)for t in tags];rng=random.SystemRandom();K={}
 for g in zip(*T):
  assert len({x[1]for x in g})==1
  texts=sorted({x[2]for x in g});rng.shuffle(texts)
  K[g[0][0]]={'texts':texts,'who':{t:texts.index(x[2])for t,x in zip(tags,g)}}
  print(g[0][0],g[0][1]);
  if len(texts)>1:
   for n,t in enumerate(texts):print('  ',n+1,t)
  else:print('   =',texts[0])
 assert not key.exists();key.write_text(json.dumps(K,ensure_ascii=False,indent=1))
else:
 K=json.loads(key.read_text());tot={}
 for l in sc.read_text().strip().split('\n')[1:]:
  k,*p=l.split('\t')
  for t,i in K[k]['who'].items():
   s=p[i];x=tot.setdefault((k[0],t),[0,0,0]);x[0]+=int(s[0]);x[1]+=int(s[1]);x[2]+=1
 for k,v in sorted(tot.items()):print(*k,'語意',v[0],'自然',v[1],'題',v[2])
