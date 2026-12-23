"""Website-only changes on the exact UI2 source. No install or write to an older product."""
from uibridge import *
import difflib
from build7 import runtime
def interface(root):
 for name in [
   'extension/popup.js','extension/popup.html','extension/popup.css','extension/reader/pdf.css',
   'extension/offscreen.js','desktop-app/src/renderer/components/settings-panel.css',
   'desktop-app/src/renderer/components/settings/FittingSelect.tsx',
   'desktop-app/src/renderer/components/SettingsPanel.tsx','desktop-app/src/main/window-manager.ts']:
  assert sha(root/name)==sha(UI/name),name
 for name in ['desktop-app/package.json','extension/manifest.json']:
  assert read(root/name)['version']=='4.7.2'
def project(base=False,options=(),layout='calm'):
 assertlab()
 files=integrate(base,options,layout)
 stamp=hashlib.sha256()
 for f,t in sorted(files.items()):
  stamp.update(f.encode()+b'\0'+t.encode()+b'\0')
 for f in ['desktop-app/out/build-provenance.json','extension/popup.css','extension/reader/pdf.css']:
  stamp.update((UI/f).read_bytes())
 EX.mkdir(exist_ok=True)
 root=EX/(('baseline-'if base else 'candidate-')+stamp.hexdigest()[:12])
 if not root.exists():
  root.mkdir()
  for f in UI.iterdir():
   if f.name in ('.git','.DS_Store'):continue
   if f.name=='desktop-app':
    app=root/'desktop-app';app.mkdir()
    for item in f.iterdir():
     if item.name not in ('out','dist','.DS_Store','node_modules'):duplicate(item,app/item.name)
    mods=app/'node_modules';mods.mkdir()
    for p in (f/'node_modules').iterdir():
     if p.name.startswith('.')and p.name!='.bin':continue
     assert p.is_symlink()
     (mods/p.name).symlink_to(p.resolve())
    for name in ['.cache','.vite']:(mods/name).mkdir()
   else:duplicate(f,root/f.name)
  for name,s in files.items():
   p=root/name
   assert p.resolve().is_relative_to(root)and not p.is_symlink()
   assert (p.read_text()if p.exists()else '')==original(name)
   p.write_text(s)
  for d in ['tmp','home']:(root/d).mkdir()
  (root/'previous').symlink_to(PR)
  write(root/'stamp',stamp.hexdigest())
 assert (root/'stamp').read_text()==stamp.hexdigest()
 for name,s in files.items():assert (root/name).read_text()==s,name
 interface(root)
 print('Project',root,flush=True)
 return root
def build(base=False,options=(),layout='calm',pack=False):
 root=project(base,options,layout)
 for name,script in [('node','tsconfig.node.json'),('web','tsconfig.web.json')]:
  step(root,'tsc-'+name,['node','node_modules/typescript/bin/tsc','--noEmit','-p',script,'--tsBuildInfoFile','../'+name+'.tsbuildinfo'])
 step(root,'build',['node','scripts/build-app.cjs'])
 if pack:
  assert readapp(PR)['CFBundleShortVersionString']=='4.7.2'
  step(root,'pack',['node',str(C/'pack-local.cjs')])
 return root
def readapp(root):return plistlib.loads((root/A.parent/'Info.plist').read_bytes())
def inspect(root,tag):
 assert readapp(root)['CFBundleShortVersionString']=='4.7.2'
 assert (root/'.ready').read_text()==sha(root/binfile)
 assert sha(UI/'extension/popup.css')==sha(root/'extension/popup.css')
 assert tag.startswith('ui-')and root.resolve()==X/tag
def product(tag,base=False,options=(),layout='calm'):
 assert tag.startswith('ui-') and re.fullmatch(r'[a-z0-9-]+',tag)
 root=build(base,options,layout,True)
 exe=native(root.name,(root/'desktop-app/scripts/plamo-page.mm').read_text())
 app=root/'local-pack/Contents/Resources/app.asar'
 pl=readapp(PR)
 pl['ElectronAsarIntegrity']['Resources/app.asar']['hash']=(root/'local-pack/archive-hash.txt').read_text().strip()
 out=X/tag
 if not out.exists():
  out.mkdir()
  duplicate(root/'extension',out/'extension')
  duplicate(PR/'VocaLume.app',out/'VocaLume.app')
  shutil.copyfile(app,out/A/'app.asar')
  shutil.copyfile(exe,out/binfile)
  (out/A.parent/'Info.plist').write_bytes(plistlib.dumps(pl,fmt=plistlib.FMT_XML,sort_keys=False))
  sp.run(['codesign','--force','--sign','-','--timestamp=none',str(out/'VocaLume.app')],check=True,env=env())
  sp.run(['codesign','--verify','--strict',str(out/'VocaLume.app')],check=True,env=env())
  write(out/'source-project',root.name)
  write(out/'.ready',sha(exe))
 inspect(out,tag)
 assert (out/'source-project').read_text()==root.name
 assert sha(out/A/'app.asar')==sha(app) and sha(out/binfile)==sha(exe) and readapp(out)==pl
 for n in (root/'extension').rglob('*'):
  if n.is_file():assert sha(n)==sha(out/n.relative_to(root))
 print('Verified',tag,flush=True)
 return out
def variant(tag,options=(),layout='calm',fault=False,parent='ui-packed'):
 assertlab()
 assert tag.startswith('ui-') and re.fullmatch(r'[a-z0-9-]+',tag)
 assert (X/parent/'.ready').is_file()and parent.startswith('ui-')
 assert not fault or 'fault'in tag
 merged=integrate(False,options,layout,fault)
 changes={os.path.relpath(f,'extension/reader'):s for f,s in merged.items()if f.startswith('extension/')}
 assert not {n for n in changes if n not in ('content.js','text-tools.js','../background.js','../reader-background.mjs')and (X/parent/'extension/reader'/n).read_text()!=changes[n]}
 out=runtime(tag,parent,changes)
 assert sha(out/'extension/popup.css')==sha(UI/'extension/popup.css')
 assert sha(out/binfile)==sha(X/parent/binfile)
 return out
if __name__=='__main__':
 for action in sys.argv[1:]:
  if action=='candidate':build()
  elif action=='base':build(True)
  elif action=='ui-v6':product(action,True)
  elif action=='ui-packed':product(action)
  else:
   label,*flags=action.split(':')
   variant(label,flags,fault='fault'in label)
