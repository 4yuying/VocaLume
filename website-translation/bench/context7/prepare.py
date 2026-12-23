"""Only once on /Volumes/VLWeb7. No writes to the prior studies, profiles, source product or keychain."""
from lab7 import *
import plistlib
def stage():
 assertlab()
 for d in ['tmp','logs','stage','work','artifacts','runs','profiles','build','home','old','next','source','sealed']:(X/d).mkdir(exist_ok=True)
 def copy(a,b):
  if not b.exists():duplicate(a,b)
 if not (X/'node_modules').exists():(X/'node_modules').symlink_to(W/'node_modules')
 if not (X/'upstream').exists():(X/'upstream').symlink_to(W/'upstream')
 copy(W/'officialBase',X/'officialBase')
 copy(B/'window3/VocaLume.app',X/'old/VocaLume.app')
 copy(B/'candidate/extension',X/'old/extension')
 copy(X/'old/VocaLume.app',X/'next/VocaLume.app')
 copy(B/'fallback/extension',X/'next/extension')
 copy(F/'extension',X/'source/extension')
 src=X/'source/desktop-app'
 src.mkdir(exist_ok=True)
 for p in (F/'desktop-app').iterdir():
  if p.name in ('src','scripts','build','AGENTS.md')or p.suffix in ('.json','.ts','.yml'):
   copy(p,src/p.name)
 assert sha(M)==modelsha
 for f in [A/'app.asar',binfile,A.parent/'Info.plist']:
  assert sha(X/'old'/f)==sha(B/'window3'/f)
 for k,n in [('old','candidate'),('next','fallback')]:
  for p in (B/n/'extension').rglob('*'):
   if p.is_file():assert sha(p)==sha(X/k/p.relative_to(B/n))
 with zipfile.ZipFile(R/'研究基線與修補後原始碼.zip')as z:
  name='desktop-app/scripts/plamo-page.mm'
  p=X/'source'/name
  if p.read_bytes()==z.read('study5/'+name):p.write_bytes(z.read('study6/'+name))
  assert p.read_bytes()==z.read('study6/'+name)
  for f in z.namelist():
   if not f.startswith('study6/'):continue
   src=f.removeprefix('study6/')
   dest=X/'v6source'/src
   dest.parent.mkdir(parents=True,exist_ok=True)
   if not dest.exists():dest.write_bytes(z.read(f))
   assert dest.read_bytes()==z.read(f)
 for fname,stage in [('詞界後測/詞界前後原始碼.zip','proposed'),('詞界後測/單路回退/單路前後原始碼.zip','fallback')]:
  with zipfile.ZipFile(R/fname)as z:
   for f in z.namelist():
    if not f.startswith(stage+'/'):continue
    name=f[len(stage)+1:]
    if stage=='proposed' and name in ('desktop-app/src/main/extension-companion.ts','desktop-app/src/engines/translator/LlamaWorkerTranslator.ts','desktop-app/src/engines/types.ts','extension/background.js'):continue
    assert (X/'source'/name).read_bytes()==z.read(f),name
 # The checked out open-source v1.15.2 folder stays at its original absolute path
 # so Chromium retains the extension ID and the original test authorization.
 assert sha(W/'sak.zip')=='e6f6a093efc35aba6ee12eb6f4df0faa0dc508c83999f3a52581f46aeddc37ae'
 with zipfile.ZipFile(W/'sak.zip')as z:
  for n in z.namelist():
   if not n.endswith('/'):assert z.read(n)==(W/'sak'/n).read_bytes()
 assert read(W/'sak/manifest.json')['version']=='1.15.2'
 print('Research and comparator verified',flush=True)
def harness():
 out=X/'harness'
 for p in (C/'harness').rglob('*'):
  if not p.is_file()or p.name.startswith('.'):continue
  file=out/p.relative_to(C/'harness')
  s=p.read_text()
  if p.name=='run.mjs':
   s=replace(s,'/Volumes/VLWeb471/tmp/vl-port-','/Volumes/VLWeb7/tmp/vl-port-')
   s=replace(s,"sak?resolve('sak')","sak?resolve('/Volumes/VLWeb471/sak')")
   s=replace(s,'s.engineSource,await chrome.permissions.getAll()','s.engineSource,await chrome.permissions.getAll(),s.context===true')
  write(file,s)
 return out
def native(tag,src,measure=True):
 root=X/'build'/('cpp-'+tag+(''if measure else'-plain'));root.mkdir(exist_ok=True)
 reference()
 from native import instrument
 code=instrument(src)if measure else src
 write(root/'plamo-page.mm',code)
 if measure:write(root/'time.inc',replace((C/'time.inc').read_text(),'/Volumes/VLWeb471/study6/runs/','/Volumes/VLWeb7/runs/'))
 target=root/'plamo-page'
 if not target.exists():
  headers=W/'metal-duo/headers'
  rpath='@executable_path/../../app.asar.unpacked/node_modules/@node-llama-cpp/mac-arm64-metal/bins/mac-arm64-metal'
  cmd=['xcrun','clang++','-O3','-std=c++17','-fobjc-arc','-target','arm64-apple-macos14.0','-framework','Accelerate','-framework','Foundation','-I'+str(X/'source/desktop-app/scripts'),'-I'+str(headers/'include'),'-I'+str(headers/'ggml/include'),'-L'+str(X/'old'/libs),'-lllama.metal.v0.9.0','-lggml-base','-lggml.metal.v0.9.0','-Wl,-rpath,'+rpath,str(root/'plamo-page.mm'),'-o',str(target)]
  with (root/'compile.log').open('xb')as fp:sp.run(cmd,stdout=fp,stderr=sp.STDOUT,check=True,env=dict(env(),CLANG_MODULE_CACHE_PATH=str(X/'build/clang')))
 return target
def prepare():
 stage()
 harness()
 code=(X/'source/desktop-app/scripts/plamo-page.mm').read_text()
 target=native('baseline',code)
 assert (target.parent/'plamo-page.mm').read_bytes()==(B/'build/wide3/plamo-page.mm').read_bytes()
 # Both measured helpers receive the same path-only change to isolate instrumentation.
 for name,source,app in [('v6','old','window3'),('fall','next','fallrun')]:
  root=X/name
  if not root.exists():duplicate(X/source,root)
  if (root/'.ready').exists():continue
  for f in [A/'app.asar',A.parent/'Info.plist']:
   if sha(root/f)!=sha(B/app/f):shutil.copyfile(B/app/f,root/f)
  shutil.copyfile(target,root/binfile)
  for f in [A/'app.asar',A.parent/'Info.plist']:assert sha(root/f)==sha(B/app/f)
  write(root/'.ready',sha(root/binfile))
 print('Ready',now(),flush=True)
if __name__=='__main__':prepare()
