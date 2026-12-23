from variants import *
import plistlib
# Keep a disposable app per desktop experiment. No link can resolve to a user's build output.
def prepare(tag,short=False,selftest=False,other=None):
 root=B/'build'/('desktop-'+tag)
 src=B/'desktop-app'
 node=Path(os.environ.get('VL_NODE_CACHE',D.parent/'VocaLume-4.7.2/repo/desktop-app/node_modules'))
 assert (node/'typescript/bin/tsc').is_file() and (node/'@electron/asar/package.json').is_file()
 root.mkdir(exist_ok=True)
 target=root/'desktop-app'
 if not target.exists():
  target.mkdir()
  for p in src.iterdir():
   if p.name in ['node_modules','out','resources']or p.name.startswith('.'):continue
   if p.is_dir():sp.run(['cp','-cR',str(p),str(target/p.name)],check=True)
   else:shutil.copyfile(p,target/p.name)
  mods=target/'node_modules';mods.mkdir()
  for p in node.iterdir():
   if p.name.startswith('.') and p.name!='.bin':continue
   (mods/p.name).symlink_to(p)
  (root/'extension').symlink_to(B/'extension')
  (target/'resources').symlink_to(D/'source/desktop-app/resources')
  (root/'previous').symlink_to(B/'base')
  (root/'home').mkdir()
  (root/'tmp').mkdir()
 if other and 'wide' in other:shutil.copyfile(C/'wide.test.ts',target/'src/main/page-capacity.test.ts')
 if other and 'sense' in other:shutil.copyfile(C/'sense.test.ts',target/'src/main/page-sense.test.ts')
 for name in ['extension-companion.ts','slm-worker.ts','plamo-3-prompt.ts','page-metal.ts','page-pair.ts','worker-pool.ts']:
  f=Path('src/main')/name;s=(src/f).read_text()
  if short and name=='extension-companion.ts':
   s=change(s,"m.text.length >= (from === 'ja' ? 10 : 60)", "m.text.length >= 10")
  if selftest and name=='slm-worker.ts':
   s=change(s,"        await direct.exchange(buildPlamo3Parts('こんばんは。', 'ja', 'ko'), 64)","""        // Exercise the tokenizer, prefill, sampling and end token. No page text is prepared.
        const probe = await direct.exchange(buildPlamo3Parts('はい。', 'ja', 'zh'), 64)
        if (!probe.trim()) throw new Error('Empty decoder self-test')""")
  if other:
   from desktop_extras import custom
   s=custom(name,s,other)
  if (target/f).read_text()!=s:
   assert not (target/'out').exists()
   (target/f).write_text(s)
 return root
def build(tag,**kw):
 root=prepare(tag,**kw)
 dest=root/'desktop-app'
 e=dict(env(),BUILD=str(dest),LAB=str(root),CFFIXED_USER_HOME=str(root/'home'),HOME=str(root/'home'),TMPDIR=str(root/'tmp'))
 for name,cmd in [
  ('tsc',['node','node_modules/typescript/bin/tsc','--noEmit','-p','tsconfig.node.json','--tsBuildInfoFile','../node.tsbuildinfo']),
  ('build',['node','scripts/build-app.cjs']),
  ('pack',['node',str(C/'pack-local.cjs')])]:
  ok=root/(name+'-ok')
  if ok.exists():continue
  with (root/(name+'.log')).open('w')as f:sp.run(cmd,cwd=dest,env=e,stdout=f,stderr=sp.STDOUT,check=True)
  ok.write_text('ok')
  print(tag,name,flush=True)
 return root
def install_desktop(which,tag,original='base'):
 out=clone(which,original)
 root=B/'build'/('desktop-'+tag)
 assert (root/'pack-ok').exists()
 new=root/'local-pack/Contents/Resources/app.asar'
 dest=out/A/'app.asar'
 if sha(dest)!=sha(new):
  assert sha(dest)==sha(B/original/A/'app.asar')
  shutil.copyfile(new,dest)
  info=out/A.parent/'Info.plist'
  cfg=plistlib.loads(info.read_bytes())
  cfg['ElectronAsarIntegrity']['Resources/app.asar']['hash']=(root/'local-pack/archive-hash.txt').read_text().strip()
  info.write_bytes(plistlib.dumps(cfg,sort_keys=False))
 print(which,sha(dest)[:16],flush=True)
 return out
if __name__=='__main__':
 for tag in sys.argv[1:]:
  assert tag in ('control','start','short','joint')
  build(tag,short=tag in ('short','joint'),selftest=tag in ('start','joint'))
  install_desktop('d'+tag,tag)
