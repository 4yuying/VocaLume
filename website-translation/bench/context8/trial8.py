"""Frozen protocol. The key stays in the test volume until scores are sealed."""
from testbed8 import *
from browser8 import launch_browser,check_browser,driver as webdriver
BROWSER='ui-browser8-final'
from secrets import SystemRandom
import unicodedata,contextlib,io
Random=SystemRandom()
EARLIER=Y
Y=Z
def lines(f):
 with f.open() as fp:return list(csv.reader(fp,delimiter='\t'))
def digest(s):return hashlib.sha256(s.encode()).hexdigest()
def fingerprint(files):
 d={}
 for f in sorted(set(files)):
  base=next(r for r in (D,X,W)if f.is_relative_to(r))
  key={D:'source',X:'VLWeb7',W:'VLWeb471'}[base]+'/'+f.relative_to(base).as_posix()
  assert key not in d and not f.is_dir()
  d[key]=sha(f)
 return d
def packet(folder):
 return [f for f in folder.rglob('*') if f.is_file() and not any(n.startswith('.') or n in ['tests','node_modules','__pycache__']for n in f.relative_to(folder).parts)]
def reference_files():
 return [C/k for k in ['lab.py','stages.py','trial.py','formal.py','measure.py','weight_check.py','layout.py','native.py','time.inc']]+packet(C/'controls')+packet(uiharness())+[W/'sak.zip',W/'upstream/bench/pages/long-article.html',R/'正式中位數.tsv',D/'validation/語境五結果.md']
def sources(tag):
 paths=[f for f in Q.iterdir() if f.suffix in ('.py','.js','.cjs','.mjs','.inc')]+[Q/'rules.md',*Q.glob('development*.json')]
 paths+=packet(N)+packet(X/BROWSER/'extension')+packet(webdriver())
 paths+=[Z/'開發/移植驗收.md']
 paths+=[EARLIER/'maple/候選封存.json',EARLIER/'maple/單獨修補.patch',EARLIER/'maple/測速/中位數.tsv',Z/'開發/事前方案.md']
 for rt in [X/CONTROL,X/tag]:
  ui_verify(rt)
  assert sha(rt/binfile)==(rt/'.ready').read_text()
  paths +=[rt/A/'app.asar',rt/binfile,rt/A.parent/'Info.plist',rt/A.parent/'MacOS/VocaLume']+packet(rt/'extension')
 return paths+reference_files()
def common():
 assertlab()
 reference()
 from weight_check import same
 data=same()
 assert data==read(R/'同模型核對.json')and data['desktop']==data['webgpu']==modelsha
 local=[p for p in (X/'officialBase').rglob('*') if p.is_file() and not p.is_symlink() and p.stat().st_size==data['bytes']]
 assert len(local)==1 and sha(local[0])==modelsha
 assert sha(W/'sak.zip')=='e6f6a093efc35aba6ee12eb6f4df0faa0dc508c83999f3a52581f46aeddc37ae'
 with zipfile.ZipFile(W/'sak.zip')as z:
  for n in z.namelist():
   if not n.endswith('/'):assert z.read(n)==(W/'sak'/n).read_bytes()
 assert read(W/'sak/manifest.json')['version']=='1.15.2'
 return data

def valid_load(load):
 v=load['before'][-5:];a=load['during']
 assert len(v)==5 and all(i[1]<360 and i[2]==1 and i[3]==0 and i[5]>1200 and i[9]>=48 for i in v)
 assert len(set(x[-1]for x in v))==1
 if load['status']:return '執行失敗'
 if not a:return '無負載紀錄'
 if any(i[2]!=1 for i in a):return '記憶體壓力'
 if any(i[3]!=0 for i in a):return '其他推論程序'
 return ''
def fixture_check(r,mode):
 if mode=='blind':
  for k,p in enumerate(r['pages']):
   assert p['name']=='blind-three-'+str(k+1) and len(p['rows'])==10
   for j,t in enumerate(p['rows']):
    if j:assert str(t['k'])==str(k*9+j)
    if r['kind']=='vl':assert t['orig']==t['source'] and t['lines']==1
    assert t['verbatim'].strip()==t['value'].strip()
 elif mode=='speed':
  reference()
  import formal
  formal.checks(r,'benchmark')
  for p in r['pages'][:6]:
   if p['name']=='long':
    assert all(t['verbatim'].strip()==t['value'].strip()for t in p['rows'])
    if r['kind']=='vl':assert all(t['lines']==1 for t in p['rows'])
class Study:
 def __init__(self,name):
  assert re.fullmatch('[a-z][a-z0-9]{0,13}',name)
  self.name=name;self.P=Y/name;self.S=X/'sealed'/name
  self.freeze_file=self.P/'候選封存.json'
  self.source=self.P/'新文章.tsv'
  self.json=self.P/'文章輸入.json'
  self.questions=self.P/'題目封存.json'
  self.anon=self.P/'匿名逐段.tsv'
  self.lock=self.P/'盲評封存.json'
  self.score=self.P/'匿名評分.tsv'
  self.key=self.S/'key.json'
  self.seal_file=self.P/'評分封存.json'
 def freeze(self,tag,kv='f16'):
  assert re.fullmatch(r'[a-z][a-z0-9_-]+',tag)and kv in ('f16','q8')
  assert not self.freeze_file.exists() and not self.source.exists() and not self.S.exists()
  assert (self.P/'開發選擇.md').is_file()and (self.P/'單獨修補.patch').is_file()
  assert kv=='f16' and tag.startswith('ui-')and tag!=CONTROL
  model=common()
  trials=['v7','f16','web','sak'];Random.shuffle(trials)
  blind=['v7',kv,'web','sak'];Random.shuffle(blind)
  # Balanced Latin square, including the predecessor in the same round.
  speed=[[trials[(i+shift)%4]for i in [0,1,3,2]] for shift in range(4)]
  items=fingerprint(sources(tag)+[self.P/'開發選擇.md',self.P/'單獨修補.patch'])
  self.S.mkdir(parents=True)
  save(self.freeze_file,dict(time=now(),name=self.name,candidate=tag,primary=kv,control=CONTROL,weights=model,blind=blind,speed=speed,items=items))
  print('Frozen',sha(self.freeze_file),speed,flush=True)
 def fixed(self,heavy=False):
  f=read(self.freeze_file)
  if heavy:
   assert common()==f['weights']
   items=fingerprint(sources(f['candidate'])+[self.P/'開發選擇.md',self.P/'單獨修補.patch'])
   assert items==f['items'],[k for k,s in items.items()if f['items'].get(k)!=s]
  else:
   for k,s in f['items'].items():
    if k.startswith(('source/bench/context7/','source/bench/context8/')):assert sha(D/k[7:])==s,k
  assert f['control']==CONTROL=='ui-proof7'
  assert f['primary']=='f16'and 'v7'in f['blind'] and 'v6'not in f['blind']
  return f
 def material(self):
  f=self.fixed()
  rows=lines(self.source)
  assert rows[0]==['段','語言','標題','原文','要點一','要點二']and len(rows)==37
  docs=[]
  for i,(idx,lng,title,source,a,b) in enumerate(rows[1:]):
   assert int(idx)==i+1 and lng==('en'if i<18 else'ja')
   assert all(v.strip()==v and v for v in (source,a,b,title))and a!=b
   if not i%9:docs.append(dict(title=title,lang=lng,paras=[]))
   assert docs[-1]['title']==title
   docs[-1]['paras'].append(source)
  assert len(set(v[3] for v in rows[1:]))==36
  assert len(set(t['title']for t in docs))==4
  old=[*Q.glob('development*.json'),C/'material.tsv',uiharness()/'input.json']
  old.extend(N.glob('development*.json'))
  old.extend(EARLIER.glob('*/新文章.tsv'))
  old.extend(p for p in (D/'validation/語境六').rglob('新文章.tsv'))
  old.extend(p for p in Y.glob('*/新文章.tsv') if p!=self.source)
  old.extend(p for p in (D/'bench/context5').rglob('*.tsv')if p.is_file())
  old.extend(p for p in (D/'bench/context6').rglob('*.tsv')if p.is_file())
  for file in old:
   if not file.exists():continue
   data=unicodedata.normalize('NFKC',file.read_text()).casefold()
   assert not any(unicodedata.normalize('NFKC',v[3]).casefold()in data for v in rows[1:]),file
  save(self.json,docs)
  save(self.questions,dict(time=now(),freeze=sha(self.freeze_file),material=sha(self.source),json=sha(self.json),references=len(old)))
  print('Questions sealed',sha(self.questions),flush=True)
 def verify_questions(self):
  d=read(self.questions)
  assert d['freeze']==sha(self.freeze_file) and d['material']==sha(self.source) and d['json']==sha(self.json)
 def trial(self,role,mode,slot,seq):
  self.verify_questions()
  f=self.fixed()
  kv='browser'if role=='web'else'f16'
  tag={'v7':CONTROL,'sak':'sak','web':BROWSER}.get(role,f['candidate'])
  for n in [1,2,3]:
   key=f'{self.name}-{mode}-{slot}-{seq}-{n}'
   flag=self.S/(key+'.json')
   if flag.exists():
    rec=read(flag)
    assert rec['role']==role and rec['mode']==mode
    if rec['accepted']:return rec
    continue
   log=X/'runs'/(key+'-load.json')
   output=X/'runs'/(key+'.json')
   if not log.exists()and not output.exists()and not(X/'logs'/(key+'.log')).exists():
    print('Running',key,now(),flush=True)
    try:
     with contextlib.redirect_stdout(io.StringIO()):
      if role=='web':launch_browser(key,tag,mode,self.json if mode=='blind'else None,formal=True)
      else:launch(key,tag,mode,self.json if mode=='blind'else None,formal=True,kv=kv)
    except Exception as e:
     print('Trial stopped',key,type(e).__name__,flush=True)
     if not log.exists():raise RuntimeError('No complete load capture for '+key)from None
   load=read(log)
   assert load['arm']==tag and load['mode']==mode and load['formal']and load['kv']==kv and not load['solo']
   assert load['input']==sha(self.json if mode=='blind'else uiharness()/'input.json')
   error=valid_load(load)
   assert all(i[9]>=55 for i in load['before'][-5:])and sum(load['before'][-1][6:8])>=3200
   if load['power']!=['交流電','交流電']:error='電源條件變更'
   audit={}
   if not error:
    try:
     r=check_browser(read(output),mode)if role=='web'else check(read(output),role=='sak',mode,kv)
     fixture_check(r,mode)
     if role not in ('sak','web'):
      from prompt_audit import verify
      verify(key)
      audit={n:sha(X/'runs'/(key+'-'+n+'.tsv')) for n in ['native','prompt']}
    except Exception as e:error='驗證未完整 '+type(e).__name__
   rec=dict(role=role,mode=mode,slot=slot,seq=seq,attempt=n,label=key,accepted=not error,reason=error,load=sha(log),sha=sha(output)if output.exists()else None)
   rec['audit']=audit
   save(flag,rec)
   print('Result',key,error or 'OK',flush=True)
   if not error:return rec
  raise RuntimeError('Trial failed after three attempts')
 def batch(self,mode):
  assert mode in ['blind','speed']
  self.verify_questions()
  f=self.fixed(True)
  schedule=[f['blind']] if mode=='blind'else f['speed']
  plan=[]
  for i,row in enumerate(schedule,1):
   for j,role in enumerate(row,1):plan.append(self.trial(role,mode,i,j))
  self.fixed(True)
  save(self.S/(mode+'.json'),plan)
 def outputs(self,mode):
  plan=read(self.S/(mode+'.json'))
  for rec in plan:
   out=X/'runs'/(rec['label']+'.json')
   assert sha(out)==rec['sha'] and rec['accepted'] and rec['mode']==mode
   assert sha(X/'runs'/(rec['label']+'-load.json'))==rec['load']
   for n,d in rec['audit'].items():assert sha(X/'runs'/(rec['label']+'-'+n+'.tsv'))==d
   yield rec,read(out)
 def hide(self):
  self.verify_questions()
  assert not self.anon.exists()and not self.score.exists()and not self.key.exists()
  f=self.fixed()
  rows=lines(self.source)[1:]
  rmap={}
  for rec,data in self.outputs('blind'):
   content=[row for p in data['pages']for row in p['rows'][1:]]
   assert [r['orig']for r in content]==[row[3]for row in rows]
   rmap[rec['role']]=[r['value']for r in content]
  assert set(rmap)==set(f['blind'])
  mapping=[];out=[['段','語言','原文','要點一','要點二','A','B','C','D']]
  for i,row in enumerate(rows):
   keys=list(rmap);Random.shuffle(keys)
   mapping.append(keys)
   out.append(row[:2]+row[3:]+[rmap[k][i]for k in keys])
  save(self.key,mapping)
  tsv(self.anon,out)
  save(self.lock,dict(time=now(),questions=sha(self.questions),anonymous=sha(self.anon),key=sha(self.key),inputs=sha(self.S/'blind.json')))
  print('Blinded',len(rows),'rows',sha(self.lock),flush=True)
 def valid_scores(self):
  self.verify_questions();self.fixed()
  lock=read(self.lock)
  assert [lock[k]for k in ('questions','anonymous','key','inputs')]==[sha(f)for f in (self.questions,self.anon,self.key,self.S/'blind.json')]
  scores=lines(self.score)
  assert scores[0]==['段','A','B','C','D','簡評']and len(scores)==37
  for i,(s,v)in enumerate(zip(scores[1:],lines(self.anon)[1:]),1):
   assert len(s)==6 and int(s[0])==i and s[5].strip(),i
   assert all(re.fullmatch('[01]{3}',pt)for pt in s[1:4]),i
   seen={}
   for label,pt in zip(v[5:],s[1:4]):
    if label in seen:assert seen[label]==pt,i
    seen[label]=pt
  return scores[1:]
 def seal(self):
  self.valid_scores()
  assert not (self.P/'解盲.json').exists()
  save(self.seal_file,dict(time=now(),anonymous=sha(self.lock),scores=sha(self.score),count=144,code='要點一、要點二、自然度'))
  print('Scores sealed',sha(self.seal_file),flush=True)
 def reveal(self):
  seal=read(self.seal_file)
  assert seal['anonymous']==sha(self.lock)and seal['scores']==sha(self.score)
  scores=self.valid_scores();mapping=read(self.key)
  roles=['v7',self.fixed()['primary'],'web','sak']
  labels=['第七輪','移植桌面','移植瀏覽器','Sakutto 1.15.2']
  out=[['段','語言','原文','要點一','要點二']+[l+'譯文' for l in labels]+[l+'評分'for l in labels]+['盲評理由']]
  for i,(s,v,b)in enumerate(zip(scores,lines(self.anon)[1:],mapping)):
   assert set(b)==set(roles)
   out.append(v[:5]+[v[5+b.index(k)]for k in roles]+[s[1+b.index(k)]for k in roles]+[s[-1]])
  tsv(self.P/'逐句對照.tsv',out)
  save(self.P/'解盲.json',mapping)
  save(self.P/'盲測順序.json',read(self.S/'blind.json'))
  totals=[['語言','版本','語意 36','自然度 18','兩項皆對','兩項皆錯','語意較對照高','較低','平手','自然度較高','較低','平手']]
  for lng in ('en','ja'):
   for j,l in enumerate(labels):
    vals=[s[j+9]for s in out[1:]if s[1]==lng]
    ref=[s[12]for s in out[1:]if s[1]==lng]
    tt=lambda a:[sum(map(int,t))for t in zip(*a)]
    sem=lambda s:sum(map(int,s[:2]))
    nat=lambda s:int(s[-1])
    wins=lambda fn:[sum((fn(v)-fn(r)>0)-(fn(v)-fn(r)<0)==w for v,r in zip(vals,ref))for w in (1,-1,0)]
    a,b,c=tt(vals)
    totals.append([lng,l,a+b,c,sum(sem(v)==2 for v in vals),sum(sem(v)==0 for v in vals),*wins(sem),*wins(nat)])
  tsv(self.P/'分數.tsv',totals)
  for row in totals[1:]:print(*row)
if __name__=='__main__':
 name,operation,*args=sys.argv[1:]
 assert operation in ('freeze','material','hide','seal','reveal','batch','fixed')
 getattr(Study(name),operation)(*args)
