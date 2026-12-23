"""Isolated browser trials. The only web document is a supplied synthetic fixture."""
from experiment import N,Z
from lab7 import *
from uiharness import check_ui,ui_verify,uiharness
def supply():
 try:
  raw=sp.check_output(['/usr/bin/pmset','-g','batt'],text=True,timeout=3)
  return '交流電' if 'AC Power' in raw else '電池' if 'Battery Power' in raw else '不詳'
 except (OSError,sp.SubprocessError):
  return '不詳'
def check(r,sak,mode,kv='f16',solo=False,stock=False):
 assert not r.get('error')and not r['errors'] and set(r['network'])=={'https://example.invalid/fixture'}
 assert 'Chrome/145.'in r['ua']
 if sak:
  assert r['backend']['backend']=='webgpu'and not r['backend']['gpuFallback']
  assert r['settings'][:5]==['bilingual','zh-hant',True,'plamo-3-translate-0.8b-q4_k_m','in-browser']
 else:
  check_ui(r)
  assert 'org.jtl.companion'in r['native']['started'] and not r['requests'] and not r['headingAudit']['invalid']
  phases=[v for t,v in r['phases']]
  assert any('decoder=direct'in x and ('paired-capable'in x)!=solo for x in phases)
  if solo:assert not any('Model phase page-batch'in x for x in phases)
  elif stock:
   assert mode=='compat' and not any('Model phase page-cache 'in x for x in phases)
  else:assert any('Model phase page-cache '+kv in x for x in phases)
 if mode in ['speed','dev','blind','article']:
  for page in r['pages']:
   if 'metrics'not in page:continue
   m=page['metrics']
   assert m['total']==m['coverage']==len(page['rows'])and not page['diff'] and m['full']is not None,(page['name'],m)
   if page['name']=='long':assert m['total']==44
   for row in page['rows']:
    assert row['lines']<=1 and not row['clipped'] and row['value'].strip() and row['ms'] is not None,row
    assert not row['value'].endswith('…'),row
  if mode=='speed':assert len(r['pages'])==8
  if mode=='blind':assert len(r['pages'])==4
 return r
def launch(label,arm,mode='speed',source=None,formal=False,solo=False,kv='f16',extra=None,js=None):
 assertlab()
 assert all(re.fullmatch('[a-zA-Z0-9_-]+',t)for t in [label,arm])and kv in ['f16','q8']
 sak=arm=='sak'
 if arm=='v6':arm='ui-v6'
 root=X/('ui-v6'if sak else arm)
 ui_verify(root)
 assert (root/'.ready').exists()
 js=js or uiharness();source=source or js/'input.json'
 h=Path(tempfile.mkdtemp(prefix='h-',dir=X/'home'))
 model=h/'Library/Application Support/live-translate/models/gguf'/M.name
 model.parent.mkdir(parents=True);model.symlink_to(M)
 for n in ['cache','config','data','Library/Caches']:(h/n).mkdir()
 out=X/'runs'/(label+'.json');log=X/'logs'/(label+'.log')
 assert not any(p.exists()for p in (out,log,X/'runs'/(label+'-native.tsv')))
 runtime=(root/'VocaLume.app').resolve()
 assert runtime.is_relative_to(X)
 stock=runtime==X/'ui2/previews/arm-B/VocaLume.app'
 assert not stock or (mode=='compat' and not formal and not solo and arm=='ui-backward8')
 e=dict(env(h),VL_SIX_TIMING_LABEL=label,VL_STUDY_WEB_KV=kv,VL_EXTENSION=str(root/'extension'),VL_APP_BIN=str(runtime/'Contents/MacOS/VocaLume'),ARTICLE_INPUT=str(source),STUDY_SIX=mode)
 if solo:e['VL_PAGE_PAIR']='0'
 if extra:e.update(extra)
 who='/Chromium.app/' if sak else str(runtime)+'/'
 print('Trial',label,arm,mode,now(),flush=True)
 pre=ready(5 if formal else 2)
 power=supply()
 readings=[]
 with log.open('xb')as fp:
  p=sp.Popen(['node',str(js/'run.mjs'),str(out),'sak'if sak else'vl','blind3'],env=e,cwd=X,stdout=fp,stderr=fp)
  while p.poll()is None:
   readings.append(observe(who))
   try:p.wait(timeout=2)
   except sp.TimeoutExpired:pass
 save(X/'runs'/(label+'-load.json'),dict(before=pre,during=readings,arm=arm,mode=mode,kv=kv,solo=solo,input=sha(source),formal=formal,ended=now(),status=p.returncode,power=[power,supply()]))
 if p.returncode:raise RuntimeError('inspect test log '+label)
 r=check(read(out),sak,mode,kv,solo,stock)
 print('Complete',label,[(v['name'],*[v['metrics'].get(k)for k in ['first','screen','full']])for v in r['pages']if 'metrics'in v],flush=True)
 return r
if __name__=='__main__':
 for a in sys.argv[1:]:
  label,arm,mode,*opts=a.split(',')
  launch(label,arm,mode,source=Q/'development.json'if mode=='blind'else None,formal='formal'in opts,kv='q8'if 'q8'in opts else'f16',solo='solo'in opts)
