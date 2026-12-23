"""Real UI2 controls, using the same external profiles and independent official comparator."""
from trial8 import *
from assemble8 import web,CONTENT,TEXT
from build7 import runtime
from functional7 import inject
from prompt_audit import verify
from bridgebuild import PR,UI
sys.path.insert(0,str(N.parent/'review7'))
from privacy import proof as scoped
from geometry import harness as layout_driver

def shield_driver():
 base=uiharness()
 entry=N/'shield.mjs'
 dest=X/('screen8-'+digest(sha(Path(__file__))+sha(entry)+sha(base/'run.mjs'))[:12])
 hook="  if(mode==='blind'){"
 source=replace((base/'suites.mjs').read_text(),hook,"""  if(mode==='shield'){
   const {exercise}=await import('./shield.mjs')
   return exercise({report,open,wait,worker,save,out,api,vl})
  }
"""+hook)
 if not dest.exists():
  duplicate(base,dest)
  (dest/'suites.mjs').write_text(source)
  write(dest/'shield.mjs',entry.read_text())
 assert (dest/'suites.mjs').read_text()==source and sha(dest/'shield.mjs')==sha(entry)
 return dest

def versioned(folder):
 # The old controls only change the fixtures. Use the bounded preflight for every launch.
 driver=uiharness()
 name='controls8-'+digest(folder.name+sha(driver/'run.mjs')+sha(folder/'suites.mjs'))[:12]
 dest=X/name
 if not dest.exists():
  duplicate(folder,dest)
  (dest/'run.mjs').write_text((driver/'run.mjs').read_text())
 for p in folder.rglob('*'):
  if p.is_file():
   expected=driver/'run.mjs'if p.name=='run.mjs'else p
   assert sha(expected)==sha(dest/p.relative_to(folder))
 return dest

def setup(key,tag):
 assertlab()
 base=X/tag
 assert tag.startswith('ui-e8-')and base.is_dir()
 mixed=key in ('forward','backward')
 if mixed:
  backward=key=='backward'
  app,ext=(PR,base)if backward else(base,UI)
  name='ui-'+key+'8';out=X/name
  if not out.exists():
   out.mkdir()
   (out/'VocaLume.app').symlink_to((app/'VocaLume.app').resolve())
   duplicate(ext/'extension',out/'extension')
   write(out/'.ready',sha(app/binfile))
  assert sha(out/A/'app.asar')==sha(app/A/'app.asar')and sha(out/binfile)==sha(app/binfile)
  for f in ['reader/content.js','reader/text-tools.js','background.js','reader-background.mjs','popup.css']:
   assert sha(out/'extension'/f)==sha(ext/'extension'/f)
  return name,'compat'
 if key=='miss':
  parts={Path(k).name:(base/k).read_text()for k in [CONTENT,TEXT]}
  name=tag+'-fault'
  updated=inject(parts)
  out=runtime(name,tag,updated)
  assert updated['content.js']==(out/CONTENT).read_text()
  return name,'miss'
 if key=='sak-layout':return 'sak','layout'
 if key in ('control-layout','control-shield'):return CONTROL,key.split('-')[-1]
 return tag,key

def run(prefix,tag,keys):
 assert re.fullmatch('[a-z0-9-]+',prefix)
 for key in keys:
  arm,mode=setup(key,tag)
  assert mode in ('compat','layout','miss','solo','scroll','interrupt','private','shield')
  label=f'{prefix}-{key}'+('-compat'if key in ('forward','backward')else'')
  out=X/f'runs/{label}.json'
  load=X/f'runs/{label}-load.json'
  if not load.exists():
   if mode=='solo':
    r=launch(label,arm,'speed',solo=True)
   else:
    js=shield_driver()if mode=='shield'else versioned(layout_driver()if key=='sak-layout' else scoped())
    r=launch(label,arm,mode,js=js,extra={'VL_REAL_LAYOUT':'1',**({'SHOTS':'1'}if mode=='layout'else{})})
  info=read(load)
  assert info['arm']==arm and not info['status']and info['mode']==('speed'if mode=='solo'else mode)
  assert not info['formal']
  r=check(read(out),arm=='sak',info['mode'],solo=mode=='solo',stock=key=='backward')
  if mode=='solo':fixture_check(r,'speed')
  if key=='sak-layout':
   for p in r['pages'][:3]:
    assert p['initial']['display']==p['state']['display']==p['next']['display']=='bilingual'
    assert p['swapped']['display']=='replace'
  elif mode=='layout':
   for p in r['pages'][:3]:
    assert p['initial']['mode']==p['state']['mode']=='bilingual'
    assert p['metrics']['coverage']==p['metrics']['total']==13 and not p['diff']
  if mode=='shield':
   assert len(r['pages'])==2
   print(key,[(d['name'],d['protectedHits'],d['missing'],d['unknown'])for d in r['pages']],flush=True)
   audit=verify(label)
   if key=='shield':
    assert all(not any((d['protectedHits'],d['missing'],d['unknown'])) and d['restored']and not d['state']['failed']and d['state']['done']==len(d['publicRows'])for d in r['pages'])
    expect={h for page in r['pages']for _,h in page['publicRows']}
    assert {rec['source']for rec in audit}-{digest('はい。')}==expect
    assert all(not rec['context']or rec['context']in expect for rec in audit)
  print('Checked',key,'pages',len(r['pages']),'pressure',max(v[2]for v in info['during']),flush=True)
if __name__=='__main__':run(sys.argv[1],sys.argv[2],sys.argv[3:])
