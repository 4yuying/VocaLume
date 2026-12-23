"""Versioned, offline study products. No signing, installation or release."""
from lab7 import *
import plistlib
from prepare import native
files=['extension-companion.ts','slm-worker.ts','worker-pool.ts','page-metal.ts']
def engine(src,n=4,flat=False):
 assert n in (3,4)
 if n==4:
  src=replace(src,'Lane stream[3];','Lane stream[4];')
  src=replace(src,'const int lanes=requested && std::string(requested)=="3" ? 3 : 2;', '''const int lanes=requested && std::string(requested)=="4" ? 4 :
                        requested && std::string(requested)=="3" ? 3 : 2;''')
 if flat:
  src=replace(src,'                if(q.cached.size()<q.header)end=std::min(end,q.header);','                // Fill the static template and the literal prompt in a single prefill.')
 return src
def desktop(name,s,n=4):
 if name=='page-metal.ts'and n==4:
  s=replace(s,"totalmem() >= 16 * 1024 ** 3 ? '3' : '2'","totalmem() >= 16 * 1024 ** 3 ? '4' : '2'")
 if name=='extension-companion.ts':
  # Companion already restricts webGroup to JA/EN => zh on a single offline page.
  s=replace(s,"from === 'en' && totalmem() >= 16 * 1024 ** 3 ? 3 : 2",f"totalmem() >= 16 * 1024 ** 3 ? {n} : 2")
 if name=='slm-worker.ts':
  s=replace(s,"pageJobs.size < (msg.from === 'en' ? direct.capacity : 2)","pageJobs.size < (msg.from === 'en' || msg.from === 'ja' ? direct.capacity : 2)")
 if name=='worker-pool.ts':
  s=replace(s,"message.from === 'en' ? this.pageCapacity : 2","message.from === 'en' || message.from === 'ja' ? this.pageCapacity : 2")
 return s
def setup(tag,n=4,flat=False,edit=None,ext=None,cpp=None):
 assertlab()
 assert re.fullmatch('[a-z0-9-]+',tag)
 root=X/'build'/('desk-'+tag);app=root/'desktop-app'
 if not root.exists():
  root.mkdir()
  duplicate(X/'source/desktop-app',app)
  duplicate(X/'source/extension',root/'extension')
  for name in ['content.js','text-tools.js']:
   f=Path('extension/reader')/name
   shutil.copyfile(X/'next'/f,root/f)
  (root/'previous').symlink_to(X/'old')
  (app/'resources').symlink_to(D/'source/desktop-app/resources')
  mods=app/'node_modules';mods.mkdir()
  dep=Path(os.environ.get('VL_NODE_CACHE',D.parent/'VocaLume-4.7.2/repo/desktop-app/node_modules'))
  assert (dep/'typescript/bin/tsc').is_file() and (dep/'@electron/asar/package.json').is_file()
  for p in dep.iterdir():
   if p.name.startswith('.') and p.name!='.bin':continue
   (mods/p.name).symlink_to(p)
  for d in ['home','tmp']:(root/d).mkdir()
 def change(f,s,base='source'):
  if (root/f).read_text()!=s:
   assert not(root/'build-ok').exists() and (root/f).read_bytes()==(X/base/f).read_bytes() and (root/f).resolve().is_relative_to(root),f
   (root/f).write_text(s)
 for name in files:
  f=Path('desktop-app/src/main')/name
  s=desktop(name,(X/'source'/f).read_text(),n)
  if edit:s=edit(name,s)
  change(f,s)
 f='desktop-app/scripts/plamo-page.mm'
 code=engine((X/'source'/f).read_text(),n,flat)
 change(f,cpp(code) if cpp else code)
 if ext:
  for key,s in ext.items():change('extension/reader/'+key,s,'next')
 return root
def toolenv(root):
 return dict(env(root/'home'),TMPDIR=str(root/'tmp'),CI='1',BUILD=str(root/'desktop-app'),LAB=str(root),npm_config_cache=str(root/'tmp/npm'),NPM_CONFIG_OFFLINE='true')
def step(root,name,cmd):
 mark=root/(name+'-ok')
 if mark.exists():return
 file=next(root/(name+'-'+str(i)+'.log')for i in range(100)if not(root/(name+'-'+str(i)+'.log')).exists())
 print(root.name,name,now(),flush=True)
 with file.open('xb')as log:sp.run(cmd,cwd=root/'desktop-app',env=toolenv(root),stdout=log,stderr=sp.STDOUT,check=True)
 write(mark,now()+'\n')
def compileapp(root):
 for name,cmd in [
  ('tsc',['node','node_modules/typescript/bin/tsc','--noEmit','-p','tsconfig.node.json','--tsBuildInfoFile','../node.tsbuildinfo']),
  ('build',['node','scripts/build-app.cjs']),
  ('pack',['node',str(C/'pack-local.cjs')])]:step(root,name,cmd)
def product(tag,root,exe,edits=None):
 out=X/tag
 if not out.exists():duplicate(X/'next',out)
 archive=root/'local-pack/Contents/Resources/app.asar'
 assert archive.is_file()
 digest=(root/'local-pack/archive-hash.txt').read_text().strip()
 pl=plistlib.loads((X/'old'/A.parent/'Info.plist').read_bytes())
 pl['ElectronAsarIntegrity']['Resources/app.asar']['hash']=digest
 fmt=plistlib.FMT_BINARY if(X/'old'/A.parent/'Info.plist').read_bytes().startswith(b'bplist')else plistlib.FMT_XML
 info=plistlib.dumps(pl,fmt=fmt,sort_keys=False)
 if not(out/'.ready').exists():
  shutil.copyfile(archive,out/A/'app.asar')
  shutil.copyfile(exe,out/binfile)
  (out/A.parent/'Info.plist').write_bytes(info)
  for name,s in (edits or {}).items():
   f=out/'extension/reader'/name
   assert f.resolve().is_relative_to(out)
   f.write_text(s)
  write(out/'.ready',sha(exe))
 assert (out/A.parent/'Info.plist').read_bytes()==info and sha(archive)==sha(out/A/'app.asar')and sha(exe)==sha(out/binfile)
 for name,s in (edits or {}).items():assert s==(out/'extension/reader'/name).read_text()
 print('Isolated build',tag,now(),flush=True)
 return out
def build(tag,n=4,flat=False,**kw):
 root=setup(tag,n,flat,**kw)
 exe=native(tag,(root/'desktop-app/scripts/plamo-page.mm').read_text())
 compileapp(root)
 return product(tag,root,exe,kw.get('ext'))
def contents(kind):return (X/'next/extension/reader'/kind).read_text()
def runtime(tag,desktopTag,web,code=None):
 # Change a web-only option. Reuse the exact tested desktop binary and helper.
 base=X/desktopTag
 assert (base/'.ready').is_file()
 target=X/tag
 if not target.exists():
  target.mkdir()
  duplicate(base/'extension',target/'extension')
  for name,s in web.items():
   f=target/'extension/reader'/name
   assert f.resolve().is_relative_to(target)
   f.write_text(s)
  if code is None:(target/'VocaLume.app').symlink_to((base/'VocaLume.app').resolve())
  else:
   exe=native(tag,code)
   duplicate((base/'VocaLume.app').resolve(),target/'VocaLume.app')
   shutil.copyfile(exe,target/binfile)
  write(target/'.ready',sha(target/binfile))
 assert sha(target/A/'app.asar')==sha(base/A/'app.asar')
 for name,s in web.items():assert (target/'extension/reader'/name).read_text()==s
 return target
if __name__=='__main__':
 for name in sys.argv[1:]:build(name,4 if 'four'in name else 3,'flat'in name)
