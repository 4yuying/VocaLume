"""Round 9 protocol: A round 7, B Sakutto grouping port, C hybrid, D stock Sakutto 1.15.2.
Load gate, retries, sealing and reveal are round 8's. Changes: four fixed roles,
and all four score columns are validated (round 8 skipped the fourth).
"""
import os,sys
from pathlib import Path
H=Path(__file__).resolve().parent
os.environ.setdefault('TMPDIR','/Volumes/VLWeb7/tmp')
sys.path[:0]=[str(H),str(H.parent/'context8'),str(H.parent/'context7')]
import trial8 as T
from trial8 import *
R9=D/'validation/語境九'
T.Y=R9
import place9
ROLES=['v7','b','c','sak']
LABELS=['第七輪','移植 B','混合 C','Sakutto 1.15.2']
def sources9(tags):
 paths=[f for f in Q.iterdir() if f.suffix in ('.py','.js','.cjs','.mjs','.inc')]+[Q/'rules.md',*Q.glob('development*.json')]
 paths+=packet(N)+packet(H)
 paths+=[EARLIER/'maple/候選封存.json',EARLIER/'maple/單獨修補.patch',EARLIER/'maple/測速/中位數.tsv',Z/'開發/事前方案.md',Z/'開發/移植驗收.md']
 for rt in [X/CONTROL,*(X/t for t in tags)]:
  ui_verify(rt)
  assert sha(rt/binfile)==(rt/'.ready').read_text()
  paths+=[rt/A/'app.asar',rt/binfile,rt/A.parent/'Info.plist',rt/A.parent/'MacOS/VocaLume']+packet(rt/'extension')
 return paths+reference_files()
class Study9(Study):
 def own(self):return [self.P/n for n in ('開發選擇.md','修補-B.patch','修補-C.patch')]
 def freeze(self,b,c):
  assert b!=c and all(re.fullmatch('ui-e8-[a-z0-9-]+',t)for t in (b,c))
  assert not self.freeze_file.exists() and not self.source.exists() and not self.S.exists()
  assert all(f.is_file()for f in self.own())
  model=common()
  trials=list(ROLES);Random.shuffle(trials)
  blind=list(ROLES);Random.shuffle(blind)
  speed=[[trials[(i+shift)%4]for i in [0,1,3,2]]for shift in range(4)]
  items=fingerprint(sources9([b,c])+self.own())
  self.S.mkdir(parents=True)
  save(self.freeze_file,dict(time=now(),name=self.name,candidate=dict(b=b,c=c),primary='f16',control=CONTROL,weights=model,blind=blind,speed=speed,items=items))
  print('Frozen',sha(self.freeze_file),flush=True)
 def fixed(self,heavy=False):
  f=read(self.freeze_file)
  if heavy:
   assert common()==f['weights']
   items=fingerprint(sources9([f['candidate']['b'],f['candidate']['c']])+self.own())
   assert items==f['items'],[k for k,s in items.items()if f['items'].get(k)!=s]
  else:
   for k,s in f['items'].items():
    if k.startswith(('source/bench/context7/','source/bench/context8/','source/bench/context9/')):assert sha(D/k[7:])==s,k
  assert f['control']==CONTROL=='ui-proof7'and f['primary']=='f16'and set(f['blind'])==set(ROLES)
  return f
 def trial(self,role,mode,slot,seq):
  self.verify_questions()
  f=self.fixed()
  tag={'v7':CONTROL,'sak':'sak'}.get(role)or f['candidate'][role]
  for n in [1,2,3]:
   key=f'{self.name}-{mode}-{slot}-{seq}-{n}'
   flag=self.S/(key+'.json')
   if flag.exists():
    rec=read(flag)
    assert rec['role']==role and rec['mode']==mode
    if rec['accepted']:return rec
    continue
   log=X/'runs'/(key+'-load.json');output=X/'runs'/(key+'.json')
   if not log.exists()and not output.exists()and not(X/'logs'/(key+'.log')).exists():
    print('Running',key,now(),flush=True)
    try:
     with contextlib.redirect_stdout(io.StringIO()):launch(key,tag,mode,self.json if mode=='blind'else None,formal=True,kv='f16')
    except Exception as e:
     print('Trial stopped',key,type(e).__name__,flush=True)
     if not log.exists():raise RuntimeError('No complete load capture for '+key)from None
   load=read(log)
   assert load['arm']==tag and load['mode']==mode and load['formal']and load['kv']=='f16'and not load['solo']
   assert load['input']==sha(self.json if mode=='blind'else uiharness()/'input.json')
   error=valid_load(load)
   assert all(i[9]>=55 for i in load['before'][-5:])and sum(load['before'][-1][6:8])>=3200
   if load['power']!=['交流電','交流電']:error='電源條件變更'
   audit={}
   if not error:
    try:
     r=check(read(output),role=='sak',mode,'f16');fixture_check(r,mode)
     if role!='sak':
      from prompt_audit import verify
      verify(key)
      audit={n:sha(X/'runs'/(key+'-'+n+'.tsv'))for n in ['native','prompt']}
    except Exception as e:error='驗證未完整 '+type(e).__name__
   rec=dict(role=role,mode=mode,slot=slot,seq=seq,attempt=n,label=key,accepted=not error,reason=error,load=sha(log),sha=sha(output)if output.exists()else None,audit=audit)
   save(flag,rec)
   print('Result',key,error or 'OK',flush=True)
   if not error:return rec
  raise RuntimeError('Trial failed after three attempts')
 def view(self):
  """What the reviewer reads: distinct texts only, reshuffled, no repeat count. Two
  versions that share a decoder would otherwise reveal themselves by identical columns."""
  import json
  f=self.S/'view.json';assert not f.exists()and not self.score.exists()
  rows=[]
  for v in lines(self.anon)[1:]:
   texts=sorted(set(v[5:9]));Random.shuffle(texts);rows.append(texts)
   print('\n'+v[0],v[2],'\n  ①',v[3],' ②',v[4])
   for i,t in enumerate(texts,1):print('  ',i,t)
  save(f,rows)
 def expand(self,file):
  """Lines: number TAB one score per distinct text, space separated TAB reason."""
  view=read(self.S/'view.json');given=lines(Path(file));assert len(given)==36 and not self.score.exists()
  out=[['段','A','B','C','D','簡評']]
  for i,(g,v,texts)in enumerate(zip(given,lines(self.anon)[1:],view),1):
   pts=g[1].split();assert int(g[0])==i==int(v[0])and len(pts)==len(texts)and all(re.fullmatch('[01]{3}',x)for x in pts),i
   out.append([str(i)]+[pts[texts.index(t)]for t in v[5:9]]+[g[2]])
  tsv(self.score,out);self.valid_scores();print('Scores saved',flush=True)
 def valid_scores(self):
  self.verify_questions();self.fixed()
  lock=read(self.lock)
  assert [lock[k]for k in ('questions','anonymous','key','inputs')]==[sha(f)for f in (self.questions,self.anon,self.key,self.S/'blind.json')]
  scores=lines(self.score)
  assert scores[0]==['段','A','B','C','D','簡評']and len(scores)==37
  for i,(s,v)in enumerate(zip(scores[1:],lines(self.anon)[1:]),1):
   assert len(s)==6 and int(s[0])==i and s[5].strip(),i
   assert all(re.fullmatch('[01]{3}',pt)for pt in s[1:5]),i
   seen={}
   for label,pt in zip(v[5:9],s[1:5]):assert seen.setdefault(label,pt)==pt,i
  return scores[1:]
 def reveal(self):
  seal=read(self.seal_file)
  assert seal['anonymous']==sha(self.lock)and seal['scores']==sha(self.score)
  scores=self.valid_scores();mapping=read(self.key)
  out=[['段','語言','原文','要點一','要點二']+[l+'譯文'for l in LABELS]+[l+'評分'for l in LABELS]+['盲評理由']]
  for s,v,b in zip(scores,lines(self.anon)[1:],mapping):
   assert set(b)==set(ROLES)
   out.append(v[:5]+[v[5+b.index(k)]for k in ROLES]+[s[1+b.index(k)]for k in ROLES]+[s[-1]])
  tsv(self.P/'逐句對照.tsv',out);save(self.P/'解盲.json',mapping);save(self.P/'盲測順序.json',read(self.S/'blind.json'))
  tot=[['語言','版本','語意 36','自然度 18','兩項皆對','兩項皆錯','語意較 Sakutto 高','較低','平手','自然度較高','較低','平手','與 Sakutto 同文']]
  for lng in ('en','ja'):
   rows=[s for s in out[1:]if s[1]==lng]
   for j,l in enumerate(LABELS):
    sem=lambda t:int(t[0])+int(t[1]);nat=lambda t:int(t[2])
    V=[s[9+j]for s in rows];S=[s[12]for s in rows]
    cmp=lambda fn:[sum(((fn(a)>fn(b))-(fn(a)<fn(b)))==w for a,b in zip(V,S))for w in (1,-1,0)]
    tot.append([lng,l,sum(map(sem,V)),sum(map(nat,V)),sum(sem(t)==2 for t in V),sum(sem(t)==0 for t in V),*cmp(sem),*cmp(nat),sum(s[5+j]==s[8]for s in rows)])
  tsv(self.P/'分數.tsv',tot)
  for r in tot[1:]:print(*r)
if __name__=='__main__':
 name,op,*a=sys.argv[1:]
 assert op in ('freeze','material','hide','view','expand','seal','reveal','batch','fixed')
 getattr(Study9(name),op)(*a)
