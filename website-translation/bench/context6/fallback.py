"""Separate follow-up. Preserve the guard without enabling pairing or sending a heading."""
from lab import *
from variants import change
from lexical3 import copy
from desktop import install_desktop
from external_round import ready
import zipfile, difflib, runpy, tempfile
tag='fallback2'
base=B/'build/desktop-lexicalc'
root=B/'build/desktop-fallback2'
app=root/'desktop-app'
out=R/'詞界後測/單路回退'
main='desktop-app/src/main/extension-companion.ts'
llama='desktop-app/src/engines/translator/LlamaWorkerTranslator.ts'
types='desktop-app/src/engines/types.ts'
web='extension/background.js'
def code():
 def orig(f):return (base/f).read_text()
 src=orig(main)
 src=change(src,"pageHeading?: string; pageRun?: string; id?:","pageHeading?: string; pageRun?: string; pageRetryRun?: string; id?:")
 i=src.index('        const webGroup = pageHelper')
 j=src.index('        if (!webGroup &&',i)
 src=src[:i]+"""        // A local single request still needs the page spelling rules. A retry
        // cannot enter a page group or provide context to another request.
        const documentRun = m.pageRun ?? m.pageRetryRun
        const pageRead = !!key && !writtenRequest && !liveCaption && !interactive && !requestTerms.length &&
          store.get('translationEngine') === 'offline-plamo3' && typeof documentRun === 'string' &&
          /^[0-9a-f-]{32,36}:[0-9]{1,12}$/i.test(documentRun) && to === 'zh' && (from === 'ja' || from === 'en')
        const pageNames = pageRead && from === 'ja'
        const webGroup = pageRead && m.pageRetryRun === undefined && pageHelper && store.get('slmKvCacheQuant') !== false &&
          !ctx.pipeline?.active && !ctx.pipeline?.running && !performanceState().speculativeTranslationPaused &&
          typeof m.text === 'string' && m.text.length >= 10 && m.text.length <= 420 ? JSON.stringify([m.pageRun, direction, m.quality, m.writingStyle]) : undefined
        const pageHeading = webGroup ? excerpt : undefined
        if (webGroup) key = JSON.stringify([webGroup, pageHeading, key])
        else if (pageNames) key = JSON.stringify(['page-names', documentRun, key])
"""+src[j:]
 src=change(src,'previousSegments: [], ...(webGroup && { webGroup, pageHeading })','previousSegments: [], ...(pageNames && { pageNames }), ...(webGroup && { webGroup, pageHeading })')
 t=change(orig(types),'  webGroup?: string','  /** Japanese page name boundaries also apply to a single local request. */\n  pageNames?: boolean\n  webGroup?: string')
 l=change(orig(llama),'!!context?.webGroup && !personalGlossary.length','!!(context?.pageNames || context?.webGroup) && !personalGlossary.length')
 l=change(l,'serialContext, context?.webGroup, context?.pageHeading])','serialContext, context?.webGroup, context?.pageHeading, japanesePage])')
 l=change(l,'signal: _signal, onPartial: _onPartial, ...value','signal: _signal, onPartial: _onPartial, pageNames: _pageNames, ...value')
 w=change(orig(web),'     delete fields.pageRun; delete fields.pageHeading;',"""     if(japanesePage && typeof fields.pageRun==='string')fields.pageRetryRun=fields.pageRun;
     delete fields.pageRun; delete fields.pageHeading;""")
 return {main:src,llama:l,types:t,web:w}
def setup():
 assert W.is_mount() and shutil.disk_usage(W).free>5000*2**20
 assert (base/'pack-ok').exists()
 root.mkdir(exist_ok=True);out.mkdir(exist_ok=True)
 if not app.exists():
  copy(base/'extension',root/'extension')
  app.mkdir()
  for f in (base/'desktop-app').iterdir():
   if f.name in ['out','dist','node_modules','resources'] or f.name.startswith('.'):continue
   copy(f,app/f.name)
  libs=app/'node_modules';libs.mkdir()
  for t in (base/'desktop-app/node_modules').iterdir():
   if t.is_symlink() and (not t.name.startswith('.') or t.name=='.bin'):(libs/t.name).symlink_to(t.resolve())
  (app/'resources').symlink_to((base/'desktop-app/resources').resolve())
  (root/'home').mkdir();(root/'tmp').mkdir()
  (root/'previous').symlink_to(B/'base')
 reader=B/'fallback/extension'
 if not reader.exists():
  reader.parent.mkdir(exist_ok=True);copy(B/'lexicalc/extension',reader)
 changes=code()
 def edit(target,old,s):
  assert not target.is_symlink() and (target.resolve().is_relative_to(root)or target.resolve().is_relative_to(reader))
  if target.read_text()==s:return
  assert not (root/'build-ok').exists() and target.read_text()==old
  target.write_text(s)
 for f,s in changes.items():edit(root/f,(base/f).read_text(),s)
 edit(B/'fallback'/web,(base/web).read_text(),changes[web])
 sp.run(['node','--check',str(B/'fallback'/web)],check=True,env=env())
 for f,inc in [(main,'socket.inc'),(llama,'worker.inc'),(web,'browser.inc')]:
  testfile=f.replace('.ts','.test.ts') if f!=web else 'extension/tests/page-group.test.mjs'
  start=(base/testfile).read_text()
  revised=start
  if f==web:
   revised=change(start,'import {protectNames,TranslationMemo}', 'import {protectNames,TranslationMemo,validateTranslation}')
   revised=change(revised,'const ctx={matchingYoutubeGlossary,','const ctx={validateTranslation,matchingYoutubeGlossary,')
  edit(root/testfile,start,revised+'\n'+(C/inc).read_text())
 print('Independent scope',len(changes),flush=True)
def compile_app():
 check()
 ready(2)
 setup()
 envs=dict(env(),HOME=str(root/'home'),CFFIXED_USER_HOME=str(root/'home'),TMPDIR=str(root/'tmp'),CI='1',BUILD=str(app),LAB=str(root),npm_config_cache=str(root/'tmp/npm'),NPM_CONFIG_OFFLINE='true')
 tests=['src/main/'+s+'.test.ts'for s in ['page-sense','page-capacity','page-pair','plamo-3-prompt','extension-companion','worker-pool','companion-scheduler','companion-contention','companion-reconnect']]+['src/engines/translator/LlamaWorkerTranslator.test.ts']
 steps=[
  ('web',['node','--test','../extension/tests/page-group.test.mjs']),
  ('test',['node','node_modules/vitest/vitest.mjs','run','--maxWorkers=1',*tests]),
  ('tsc',['node','node_modules/typescript/bin/tsc','--noEmit','-p','tsconfig.node.json','--tsBuildInfoFile','../node.tsbuildinfo']),
  ('build',['node','scripts/build-app.cjs']),
  ('pack',['node',str(C/'pack-local.cjs')])]
 for name,cmd in steps:
  mark=root/(name+'-ok')
  if mark.exists():continue
  assert budget()[0]>=128 and sample()[2:4]==[1,0]
  file=next(root/(name+'-'+str(i)+'.log') for i in range(20) if not (root/(name+'-'+str(i)+'.log')).exists())
  with file.open('xb')as log:sp.run(cmd,cwd=app,env=envs,stdout=log,stderr=sp.STDOUT,check=True)
  mark.write_text(file.name)
  print(name,'OK',flush=True)
 install_desktop('fallrun',tag,original='lexrun')
 assert sha(B/'fallrun'/helper)==sha(B/'lexrun'/helper)
 assert sha(B/'fallrun'/A/'app.asar')==sha(root/'local-pack/Contents/Resources/app.asar')
 freeze()
def freeze():
 changes=code()
 diff=''.join(''.join(difflib.unified_diff((base/f).read_text().splitlines(True),s.splitlines(True),fromfile='a/'+f,tofile='b/'+f))for f,s in changes.items())
 pf=out/'單路修正.patch';arc=out/'單路前後原始碼.zip'
 if not pf.exists():pf.write_text(diff)
 assert pf.read_text()==diff
 if not arc.exists():
  with zipfile.ZipFile(arc,'x',compression=zipfile.ZIP_DEFLATED)as z:
   for f,s in changes.items():
    assert (root/f).read_text()==s
    z.writestr('proposed/'+f,(base/f).read_text());z.writestr('fallback/'+f,s)
 assert sha(B/'fallback'/web)==sha(root/web)
 files=[C/x for x in ('fallback.py','worker.inc','browser.inc','socket.inc','additional.json')]+[pf,arc]
 info=dict(items={str(p.relative_to(D)):sha(p)for p in files},desktop=sha(B/'fallrun'/A/'app.asar'),reader=sha(B/'fallback'/web),decoder=sha(B/'fallrun'/helper))
 f=out/'開發修正封存.json'
 if not f.exists():save(f,info)
 assert info==read(f)
 print('Isolated patch',sha(pf),flush=True)
if __name__=='__main__':compile_app()
