"""Standalone local runs after scoring. Preserve the formal harness and files."""
from lab import *
def verify_clone():
 # The app clone is on the external research volume. Both executables, the
 # browser and the model match the already used files. Only app.asar changed.
 for f in [helper,Path('VocaLume.app/Contents/MacOS/VocaLume')]:
  assert sha(B/'lexrun'/f)==sha(B/'window3'/f)
 assert sha(B/'lexrun'/A/'app.asar')==sha(B/'build/desktop-lexicalc/local-pack/Contents/Resources/app.asar')
 for f in ['translation-policy.mjs','translation-guards.js','background.js']:
  assert sha(B/'lexicalc/extension'/f)==sha(B/'build/desktop-lexicalc/extension'/f)
def once(label,web,app,mode,inputs,opts=None,runner=None,strict=False):
 external_only=os.environ.get('VL_EXTRA_ONLY')=='1'
 if app!='lexrun'and not external_only:
  return run(label,web,mode,app=app,inputs=inputs,extra=opts,runner=runner,strict=strict)
 verify_clone()
 assert app in ['lexrun','window3','base']
 sak=web=='sak'
 if sak:assert app=='base'and mode=='blind'and strict
 assert web in ['candidate','lexicalc','base','sak']
 js=runner or harness()
 folder=B/'runs';out=folder/(label+'.json');log=folder/(label+'.log')
 assert not out.exists()and not log.exists()
 root=B/app/'VocaLume.app'
 opt=dict(env(),VL_SIX_TIMING_LABEL=label,VL_STUDY_WEB_KV='f16',VL_EXTENSION=str(B/web/'extension'),VL_APP_BIN=str(root/'Contents/MacOS/VocaLume'),ARTICLE_INPUT=str(inputs or js/'input.json'),STUDY_SIX=mode)
 if sak:opt['VL_EXTENSION']=str(B/'base/extension')
 if opts:opt.update(opts)
 if external_only:
  assert mode in {'dev','compat','private','interrupt','scroll','layout','blind'}
  from extra_room import room
  pre=room(5 if strict else 3)
 else:pre=idle(5 if strict else 3,reuse=True)
 if not external_only and pre[-1][5]<512:
  assert pre[-1][6]+pre[-1][7]>4000 and pre[-1][8]>=780 and pre[-1][9]>=50,pre[-1][5:]
 assert pre[-1][-1]==pre[-2][-1]
 live=[]
 with log.open('xb')as fp:
  p=sp.Popen(['node',str(js/'run.mjs'),str(out),'sak' if sak else 'vl','blind3'],env=opt,cwd=W,stdout=fp,stderr=fp)
  while p.poll() is None:
   live.append(sample('/Chromium.app/' if sak else str(root)+'/'))
   try:p.wait(timeout=2)
   except sp.TimeoutExpired:pass
 save(folder/(label+'-load.json'),dict(before=pre,during=live))
 assert p.returncode==0,label
 r=read(out)
 assert not r.get('error') and not r['errors']and set(r['network'])=={'https://example.invalid/fixture'}
 assert 'Chrome/145.' in r['ua']
 if sak:
  assert r['backend']['backend']=='webgpu' and not r['backend']['gpuFallback']
  assert r['settings'][:5]==['bilingual','zh-hant',True,'plamo-3-translate-0.8b-q4_k_m','in-browser']
 else:
  assert 'org.jtl.companion' in r['native']['started'] and not r['requests'] and not r['headingAudit']['invalid']
  assert any('decoder=direct' in s for t,s in r['phases'])
  if opts and opts.get('VL_PAGE_PAIR')=='0':
   assert not any('Model phase page-batch' in s for t,s in r['phases'])
  else:assert any('Model phase page-cache f16' in s for t,s in r['phases'])
 if mode in ['blind','dev','speed']:
  for pg in r['pages']:
   if 'metrics'not in pg:continue
   assert pg['metrics']['total']==pg['metrics']['coverage'] and not pg['diff']and pg['metrics']['full'] is not None,(label,pg['name'],pg['metrics'])
   assert all(x['value']and x['ms']is not None and not x['clipped']and x['lines']<=1 and not x['value'].endswith('…') for x in pg['rows'])
 return r
def relaunch(prefix,web,app,mode,inputs=None,opts=None,runner=None,strict=False):
 for i in range(8):
  label=prefix+'-v'+str(i);passed=B/'runs'/(label+'-ok')
  source=B/'runs'/(label+'.json')
  if passed.exists():
   assert passed.read_text()==sha(source)
   return label,read(source)
  if source.exists()or (B/'runs'/(label+'.log')).exists():continue
  r=once(label,web,app,mode,inputs,opts,runner,strict)
  passed.write_text(sha(source))
  print('Verified',label,flush=True)
  return label,r
 raise RuntimeError('Inspect previous attempts before repeating.')
def dev():
 check()
 for key,browser,app,extra in [
  ('paired','lexicalc','lexrun',None),('old','lexicalc','window3',None),
  ('reader','candidate','lexrun',None),('solo','lexicalc','lexrun',{'VL_PAGE_PAIR':'0'})]:
  try:relaunch('devlex-'+key,browser,app,'dev',C/'additional.json',extra)
  except Exception as exc:print('Retained',key,repr(exc),flush=True)
def controls():
 import functional
 check()
 for mode in ['compat','private','interrupt','scroll','layout']:
  try:relaunch('check-lex-'+mode,'lexicalc','lexrun',mode,None,{'VL_REAL_LAYOUT':'1'},functional.runner())
  except Exception as exc:print('Retained',mode,repr(exc),flush=True)
if __name__=='__main__':
 if 'dev' in sys.argv:dev()
 if 'controls' in sys.argv:controls()
