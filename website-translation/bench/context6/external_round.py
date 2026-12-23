"""Fully external mutable home for non-timed follow-ups. Independent of all primary timings.
No changes to the original preflight, frozen executables, extension, question set or rubric.
"""
import tempfile
from confirm import P,Z,validate,verify_clone,readq,roles,rng,bind,stamp,payload
from lab import *
from measure import tsv
def ready(n):
 assert W.is_mount()and Path(os.environ['TMPDIR']).resolve().is_relative_to(W)
 history=[];span=[]
 for index in range(30):
  v=sample()+budget();history.append(v)
  assert shutil.disk_usage(W).free>=5000*2**20
  enough=(v[1]<330 and v[2]==1 and v[3]==0 and v[5]>=128 and v[8]>=1000 and v[9]>=60 and v[6]+v[7]>=4300)
  if span and (v[-1]!=span[-1][-1] or span[0][5]-v[5]>6):span=[]
  if not enough:span=[]
  else:span.append(v)
  if len(span)>=n:return history
  if index<29:time.sleep(5)
 raise RuntimeError('Preflight declined launch '+str(v[5:]))
def approve_protocol():
 f=P/'外接執行紀錄.json'
 files=bind([C/'external_round.py',P/'候選封存.json',P/'試題封存.json'])
 if not f.exists():
  assert not list((B/'runs').glob('confirm-*.log'))and not (Z/'order.json').exists()
  save(f,dict(time=dt.datetime.now(dt.timezone.utc).isoformat(),items=files,
    outputsBeforeRevision=0,
    reason='內碟空間不足。改用外接家目錄、快取和設定檔。維持已封存的研究組、引擎、評分、題目和順序。獨立後測不測速度。',
    launch='連續五次全機 CPU 合計低於 330%，壓力正常，無競爭推論，無新增換出。可用比例至少 60%，實體空閒與檔案頁合計至少 4300 MiB，交換空間至少 1000 MiB，外接卷至少 5000 MiB。內碟只留作系統使用，至少 128 MiB 且取樣期間可用空間下降不超過 6 MiB。'))
 assert read(f)['items']==files
def home_env():
 home=Path(tempfile.mkdtemp(prefix='vl-residence-',dir=W/'tmp'))
 models=home/'Library/Application Support/live-translate/models/gguf'
 models.mkdir(parents=True)
 # Only a link to the already authorized, read-only GGUF. No model is copied into evidence.
 path=models/M.name;path.symlink_to(M)
 for child in ['Library/Caches','cache','config','data']:(home/child).mkdir(parents=True,exist_ok=True)
 e=dict(env(),HOME=str(home),CFFIXED_USER_HOME=str(home),XDG_CACHE_HOME=str(home/'cache'),XDG_DATA_HOME=str(home/'data'),XDG_CONFIG_HOME=str(home/'config'))
 assert path.resolve()==M.resolve() and home.resolve().is_relative_to(W)
 assert sp.check_output(['node','-p','require("node:os").homedir()'],text=True,env=e,cwd=W).strip()==str(home)
 assert Path(e['TMPDIR']).resolve().is_relative_to(W)
 return e
def launch(label,web,app,mode='blind',solo=False):
 assert mode in ['blind','dev']
 assert app in ['window3','lexrun','base'] and web in roles
 folder=B/'runs';file=folder/(label+'.json');log=folder/(label+'.log')
 assert not log.exists()and not file.exists()
 js=harness();sak=web=='sak'
 assert sak==(app=='base')
 root=B/app/'VocaLume.app'
 text=P/'articles.json'if mode=='blind'else C/'additional.json'
 profile=home_env()
 opt=dict(profile,VL_SIX_TIMING_LABEL=label,VL_STUDY_WEB_KV='f16',VL_EXTENSION=str(B/('base'if sak else web)/'extension'),VL_APP_BIN=str(root/'Contents/MacOS/VocaLume'),ARTICLE_INPUT=str(text),STUDY_SIX=mode)
 if solo:opt['VL_PAGE_PAIR']='0'
 before=ready(5 if mode=='blind'else 3)
 live=[]
 with log.open('xb') as fp:
  p=sp.Popen(['node',str(js/'run.mjs'),str(file),'sak'if sak else'vl','blind3'],env=opt,cwd=W,stdout=fp,stderr=fp)
  while p.poll()is None:
   live.append(sample('/Chromium.app/' if sak else str(root)+'/')+budget())
   try:p.wait(timeout=2)
   except sp.TimeoutExpired:pass
 save(folder/(label+'-load.json'),dict(before=before,during=live,after=sample()+budget(),externalHome=True))
 assert p.returncode==0,'Inspect failed test configuration without reading translations'
 results=read(file)
 assert not results.get('error') and not results['errors']and set(results['network'])=={'https://example.invalid/fixture'}and 'Chrome/145.' in results['ua']
 if sak:
  assert results['settings'][:5]==['bilingual','zh-hant',True,'plamo-3-translate-0.8b-q4_k_m','in-browser']
  assert results['backend']['backend']=='webgpu'and not results['backend']['gpuFallback']
 else:
  assert 'org.jtl.companion'in results['native']['started'] and not results['requests'] and not results['headingAudit']['invalid']
  assert any('decoder=direct' in s for t,s in results['phases'])
  if solo:assert not any('Model phase page-batch'in s for t,s in results['phases'])
  else:assert any('Model phase page-cache f16'in s for t,s in results['phases'])
 if mode=='blind':assert len(results['pages'])==4
 for pg in results['pages']:
  assert not pg['diff'] and pg['metrics']['coverage']==pg['metrics']['total']==len(pg['rows'])
  assert all(r['value']and r['ms']is not None and r['lines']<=1 and not r['clipped']and not r['value'].endswith('…') for r in pg['rows'])
 return results
def arm(prefix,web,app,mode='blind',solo=False):
 for i in range(6):
  key=prefix+'-v'+str(i);pf=B/'runs'/(key+'.json');mark=B/'runs'/(key+'-ok')
  if mark.exists():
   assert mark.read_text()==sha(pf)
   return key,read(pf)
  if pf.exists()or (B/'runs'/(key+'.log')).exists():continue
  result=launch(key,web,app,mode,solo)
  mark.write_text(sha(pf))
  return key,result
 raise RuntimeError('Repeated incomplete attempts')
def collect():
 from trial import check_frozen
 check_frozen();verify_clone()
 assert not (Z/'order.json').exists()
 order=validate()['order'];q=readq()
 approve_protocol()
 runs={};values={}
 for web in order:
  app={'candidate':'window3','lexicalc':'lexrun','sak':'base'}[web]
  key,result=arm('confirm-external-'+web,web,app)
  runs[web]=key
  values[web]=[x for page in result['pages']for x in page['rows']if x['prose']]
  assert len(values[web])==36
  print(len(values),'of 3 complete, no identities displayed',flush=True)
 tab=[['段','語言','標題','原文','要點一','要點二','甲','乙','丙']]
 key=dict(order=[],runs=runs)
 for i,pt in enumerate(q):
  code=roles.copy();rng.shuffle(code);key['order'].append(code)
  row=[i+1,*pt]
  for n in code:
   item=values[n][i]
   assert item['orig']==pt[2]and item['value']and item['value']==' '.join(item['verbatim'].split())and item['ms']is not None and int(item['k'])==i+1 and not item['value'].endswith('…')
   row.append(item['value'])
  tab.append(row)
 save(Z/'order.json',key)
 tsv(P/'匿名逐句.tsv',tab)
 stamp('盲評',payload(key))
 print('Anonymous outputs locked',sha(P/'盲評封存.json'),flush=True)
def controls():
 check();verify_clone()
 for title,web,solo in [('reader','candidate',False),('solo','lexicalc',True)]:
  key,r=arm('devlex-'+title,web,'lexrun','dev',solo)
  print('Complete',key,flush=True)
if __name__=='__main__':
 if 'collect'in sys.argv:collect()
 if 'controls'in sys.argv:controls()
