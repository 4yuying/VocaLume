from measure import *
from secrets import SystemRandom
from collections import defaultdict
rng=SystemRandom()
S=B/'sealed';ROLE=['base','candidate','sak']
Names=['第五輪','第六輪','Sakutto 1.15.2'];mapping=dict(zip(ROLE,Names))
def digest(p):return hashlib.sha256(p.encode()).hexdigest()
def bind(files):
 out={}
 for f in sorted(files):
  root=next(z for z in [C,R,B,W] if f.is_relative_to(z))
  names={C:'bench/context6',R:'validation/語境六',B:'VLWeb471/study6',W:'VLWeb471'}
  out[names[root]+'/'+str(f.relative_to(root))]=sha(f)
 return out
def snapshot():
 files=[C/f for f in ['lab.py','trial.py','measure.py','rules.md','stages.py']]
 files+=[f for f in (C/'harness').rglob('*')if f.is_file()]
 files+=[C/f for f in ('formal.py','weight_check.py','variants.py','scheduling.py','anchor.inc','context.inc','sense.inc','tw.inc','privacy_rules.py','block.inc','page_checks.py','matching.py','wide_ts.py','wide.py','native.py','desktop.py','desktop_extras.py','time.inc')]
 files+=[R/f for f in ('獨立研究.patch','研究測試.patch','修補核對.json','同模型核對.json','開發選擇.md')]
 files+=[B/'build/wide3/plamo-page.mm',B/'build/wide3/time.inc']
 for n in ['base','candidate']:
  files +=[B/n/A/'app.asar',B/n/helper,B/n/A.parent/'Info.plist',B/n/'VocaLume.app/Contents/MacOS/VocaLume']
  files +=[f for f in (B/n/'extension').rglob('*')if f.is_file() and not f.name.startswith('.') and 'tests' not in f.parts]
 files += [W/'sak.zip',W/'upstream/bench/pages/long-article.html',W/'sak/manifest.json']
 return bind(files)
def freeze():
 check();harness();S.mkdir(exist_ok=True)
 from weight_check import same
 assert same()==read(R/'同模型核對.json')
 order=ROLE.copy();rng.shuffle(order)
 runOrder=[order[i:]+order[:i]for i in range(len(ROLE))]
 sequence=ROLE.copy();rng.shuffle(sequence)
 f=R/'候選封存.json'
 assert not f.exists() and not (C/'material.tsv').exists()
 save(f,dict(time=dt.datetime.now(dt.timezone.utc).isoformat(),speed=runOrder,blind=sequence,model=sha(M),items=snapshot()))
 print('FROZEN',sha(f),runOrder,flush=True)
def check_frozen(full=True):
 f=read(R/'候選封存.json')
 if full:check();assert f['model']==sha(M)
 assert f['items']==snapshot()
 return f
def material():
 rows=list(csv.reader((C/'material.tsv').open(),delimiter='\t'))
 assert len(rows)==36 and all(len(z)==5 for z in rows)
 articles=[];pts=[]
 for i in range(4):
  block=rows[9*i:9*i+9];lang,title=block[0][:2]
  assert lang==('en' if i<2 else 'ja') and title and all(row[:2]==[lang,title]for row in block)
  articles.append(dict(lang=lang,title=title,paras=[row[2] for row in block]))
  pts+=[[len(pts)+j+1,*r] for j,r in enumerate(block)]
 assert len(set(r[2]for r in rows))==36
 texts=[f.read_text()for f in (C.parent).glob('context*/articles.json') if f.parent!=C]
 texts.extend([p.read_text()for p in [C/'development.json',C/'development-b.json',C/'harness/input.json']])
 for r in rows:
  assert all(not any(ch in v for ch in '\n\t<>') and v.strip() for v in r)
  assert all(r[2]not in old for old in texts)
  assert r[3]!=r[4]
 return articles,pts
def prepare():
 f=check_frozen(False)
 articles,pts=material();assert not (R/'事前要點.tsv').exists()
 save(C/'articles.json',articles)
 tsv(R/'事前要點.tsv',[['段','語言','標題','原文','要點一','要點二']]+pts)
 save(R/'試題封存.json',dict(time=dt.datetime.now(dt.timezone.utc).isoformat(),items=bind([C/'material.tsv',C/'articles.json',R/'事前要點.tsv',R/'候選封存.json'])))
 print('Questions locked',sha(R/'試題封存.json'),flush=True)
def check_questions():
 assert read(R/'試題封存.json')['items']==bind([C/'material.tsv',C/'articles.json',R/'事前要點.tsv',R/'候選封存.json'])
 return material()[1]
def one(label,arm,phase):
 counter=0
 while True:
  tryname=label+'-a'+str(counter);ok=S/(tryname+'-ok.json')
  if ok.exists():
   row=read(ok);assert row['sha']==sha(B/'runs'/(tryname+'.json'))
   if row['ok']:return tryname
  elif not any((B/'runs'/(tryname+x)).exists() for x in ['.log','.json','-native.tsv','-load.json']):
   try:r=run(tryname,arm,phase,inputs=(C/'articles.json') if phase=='blind'else None,strict=True,extra={'SHOTS':'1'} if phase=='layout'else {'VL_REAL_LAYOUT':'1'} if phase=='geometry' else {})
   except Exception:
    if (B/'runs'/(tryname+'.log')).exists():print('Incomplete attempt retained',tryname,flush=True)
    raise
   a=read(B/'runs'/(tryname+'-load.json'))
   clean=all(s[2]==1 and s[3]==0 for s in a['during'])
   passed=clean if phase=='speed'else True
   save(ok,dict(sha=sha(B/'runs'/(tryname+'.json')),ok=passed,uncontaminated=clean))
   print('completed',tryname,'clean',clean,flush=True)
   if passed:return tryname
  counter+=1
  if counter>12:raise RuntimeError('Repeated interference. See load data.')
def collect():
 f=check_frozen();pts=check_questions();runs={}
 for n in f['blind']:runs[n]=one('blind-'+n,n,'blind')
 anonymize(runs,pts)
def anonymize(runs,pts):
 order=[];rows=[];sources={}
 for arm,tag in runs.items():
  p=read(B/'runs'/(tag+'.json'))['pages']
  assert all(len(x['rows'])==10 for x in p)
  values=[v for x in p for v in x['rows'] if v['prose']]
  assert len(values)==36
  sources[arm]=values
 for i,pt in enumerate(pts):
  codes=ROLE.copy();rng.shuffle(codes);order.append(codes)
  options=[]
  for n in codes:
   entry=sources[n][i]
   assert entry['orig']==pt[3]and int(entry['k'])==i+1 and entry['ms']is not None and entry['value'] and not entry['value'].endswith('…')
   options.append(entry['value'])
  rows.append([*pt,*options])
 cols=['段','語言','標題','原文','要點一','要點二','甲','乙','丙']
 assert not (S/'key.json').exists()
 save(S/'key.json',dict(order=order,runs=runs))
 tsv(R/'匿名逐句.tsv',[cols]+rows)
 save(R/'盲評封存.json',dict(time=dt.datetime.now(dt.timezone.utc).isoformat(),items=bind([S/'key.json',R/'匿名逐句.tsv',R/'試題封存.json']+[B/'runs'/(v+'.json')for v in runs.values()])))
 print('Anonymous results ready',len(rows),flush=True)
def validate_scores():
 allrows=list(csv.reader((R/'匿名逐句.tsv').open(),delimiter='\t'))[1:]
 scores=list(csv.reader((R/'匿名評分.tsv').open(),delimiter='\t'))[1:]
 assert len(scores)==len(allrows)==36
 for i,(items,scoreset)in enumerate(zip(allrows,scores)):
  assert len(scoreset)==5 and int(scoreset[0])==int(items[0])==i+1,(i,scoreset)
  same={}
  for val,code in zip(items[-3:],scoreset[1:4]):
   assert re.fullmatch('[01]{3}',code)
   assert same.setdefault(val,code)==code,(i+1,'identical answers must score equally')
 return allrows,scores
def seal():
 check_questions()
 rows,scores=validate_scores()
 f=read(R/'盲評封存.json')['items']
 assert f['validation/語境六/匿名逐句.tsv']==sha(R/'匿名逐句.tsv')
 assert f['VLWeb471/study6/sealed/key.json']==sha(S/'key.json')
 save(R/'評分封存.json',dict(time=dt.datetime.now(dt.timezone.utc).isoformat(),items=bind([R/'匿名評分.tsv',R/'盲評封存.json',R/'匿名逐句.tsv'])))
 print('Locked scores',sha(R/'評分封存.json'),flush=True)
def reveal():
 assert read(R/'評分封存.json')['items']==bind([R/'匿名評分.tsv',R/'盲評封存.json',R/'匿名逐句.tsv'])
 rows,scores=validate_scores()
 key=read(S/'key.json')
 assert read(R/'盲評封存.json')['items']==bind([S/'key.json',R/'匿名逐句.tsv',R/'試題封存.json']+[B/'runs'/(v+'.json')for v in key['runs'].values()])
 table=[['段','語言','標題','原文','要點一','要點二',*[v for n in Names for v in (n+'譯文',n+'要點一',n+'要點二',n+'自然度')],'盲評說明']]
 sums=defaultdict(lambda:[0]*3);keys=[['段','甲','乙','丙']]
 for i,(row,score,ordr)in enumerate(zip(rows,scores,key['order'])):
  vals=row[:-3];keys.append([i+1]+ordr)
  for n in ROLE:
   idx=ordr.index(n)
   a,b,c=map(int,score[idx+1])
   vals.extend([row[6+idx],a,b,c])
   summary=sums[row[1],n];summary[0]+=a+b;summary[1]+=c;summary[2]+=int(a+b==2)
  table.append(vals+[score[4]])
 tsv(R/'解盲對照.tsv',keys);tsv(R/'逐句對照.tsv',table)
 tsv(R/'盲評總分.tsv',[['語言','引擎','語意 /36','自然 /18','兩項全通過 /18']]+[[k[0],mapping[k[1]],*v] for k,v in sums.items()])
 print(dict(sums))
def speed():
 f=check_frozen();check_questions()
 plan=[]
 for i,order in enumerate(f['speed']):
  for arm in order:
   tag=one('speed-'+str(i+1)+'-'+arm,arm,'speed');plan.append([i+1,arm,tag])
 if not (S/'speed.json').exists():save(S/'speed.json',plan)
 else:assert read(S/'speed.json')==plan
if __name__=='__main__':
 for action in sys.argv[1:]:
  assert action in {'freeze','prepare','collect','seal','reveal','speed'}
  globals()[action]()
