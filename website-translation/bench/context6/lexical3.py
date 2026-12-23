"""Use one scope for the page's guard and final validation in both local components."""
from lab import *
from variants import change
from desktop import prepare,build,install_desktop
import difflib, zipfile, runpy, tempfile
tag='lexicalc';opts=dict(short=True,selftest=True,other='sensewide3')
root=B/'build'/('desktop-'+tag)
src=B/'build/desktop-sensewide3'
L='desktop-app/src/engines/translator/LlamaWorkerTranslator.ts'
out=R/'詞界後測'
def copy(source,dest):
 assert not dest.exists()and not dest.is_symlink()
 sp.run(['cp','-cR',str(source),str(dest)],check=True)
def source():
 assert sha(B/'lexicalb/extension/translation-guards.js')!=sha(B/'candidate/extension/translation-guards.js')
 assert (src/'pack-ok').exists()
 out.mkdir(exist_ok=True)
 if not root.exists():
  root.mkdir()
  copy(B/'extension',root/'extension')
  app=root/'desktop-app';app.mkdir()
  for f in (src/'desktop-app').iterdir():
   if f.name in ['out','dist','node_modules','resources'] or f.name.startswith('.'):continue
   copy(f,app/f.name)
  libs=app/'node_modules';libs.mkdir()
  for t in (src/'desktop-app/node_modules').iterdir():
   if t.is_symlink() and (not t.name.startswith('.') or t.name=='.bin'):(libs/t.name).symlink_to(t.resolve())
  (app/'resources').symlink_to((src/'desktop-app/resources').resolve())
  (root/'home').mkdir();(root/'tmp').mkdir()
  (root/'previous').symlink_to(B/'base')
 prepare(tag,**opts)
 assert not (root/'extension').is_symlink()
 web=B/tag/'extension'
 if not web.exists():
  web.parent.mkdir(exist_ok=True)
  copy(B/'candidate/extension',web)
 def orig(path):return (src/path).read_text()
 changes={}
 def edit(path,s):
  assert s!=orig(path)
  goal=root/path
  if goal.read_text()!=s:
   assert not (root/'out').exists() and not (root/'pack-ok').exists()
   assert not goal.is_symlink() and goal.resolve().is_relative_to(root)
   assert goal.read_text()==orig(path),path
   goal.write_text(s)
  if path.startswith('extension/')and not path.endswith('.d.mts'):
   local=web/Path(path).name
   assert not local.is_symlink() and local.resolve().is_relative_to(web)
   assert (B/'candidate'/path).read_text()==orig(path)
   if local.read_text()!=s:
    assert local.read_text()==orig(path)
    local.write_text(s)
   sp.run(['node','--check',str(local)],env=env(),check=True)
  changes[path]=s
 guard=(B/'lexicalb/extension/translation-guards.js').read_text()
 edit('extension/translation-guards.js',guard)
 t='extension/translation-guards.d.mts'
 edit(t,change(orig(t),'terminology?: Array<{source:string;target:string}>)','terminology?: Array<{source:string;target:string}>, japanesePage?: boolean)'))
 t='extension/translation-policy.mjs'
 p=change(orig(t),"export function validateTranslation(value,direction,source='',glossary=[],liveCaption=false){","export function validateTranslation(value,direction,source='',glossary=[],liveCaption=false,japanesePage=false){")
 p=change(p,'const protectedSource=protectNames(source,glossary);',"const protectedSource=protectNames(source,glossary,[],japanesePage&&from==='ja'&&to==='zh'&&!liveCaption);")
 edit(t,p)
 t='extension/translation-policy.d.mts'
 edit(t,change(orig(t),'glossary?: Array<{source:string;target:string}>): string;\nexport function phraseTranslation','glossary?: Array<{source:string;target:string}>, liveCaption?: boolean, japanesePage?: boolean): string;\nexport function phraseTranslation'))
 t='extension/background.js'
 p=(B/'lexicalb'/t).read_text()
 p=change(p,"const protectedText=protectNames(text,terms,[],japanesePage);","let protectedText=protectNames(text,terms,[],japanesePage);\n  let checkAsPage=japanesePage;")
 p=change(p,"const translated=checkedTranslation(protectedText.restore(taiwanProviderOutput(text,direction,result?.text)),direction,text,terms);","""const restored=protectedText.restore(taiwanProviderOutput(text,direction,result?.text));
   const translated=checkAsPage?validateTranslation(restored,direction,text,terms,false,true):checkedTranslation(restored,direction,text,terms);""")
 p=change(p,'   if(!received&&!invalidNativeResult)throw error;',"""   if(!received&&!invalidNativeResult)throw error;
   // A desktop predating the page guard may have inferred the old span.
   // Keep the existing one-retry budget. Do not relax output checks.
   if(checkAsPage){
    const legacy=protectNames(text,terms);
    if(legacy.text!==protectedText.text){
     protectedText=legacy;fields.text=legacy.text;checkAsPage=false;
    }
   }""")
 edit(t,p)
 t=L
 p=change(orig(t),'    const protectedSource = protectNames(text, namingGlossary)',"""    const japanesePage = this.id === 'plamo-3' && from === 'ja' && to === 'zh' &&
      !!context?.webGroup && !personalGlossary.length
    const protectedSource = protectNames(text, namingGlossary, [], japanesePage)""")
 p=change(p,'const protectedText = protectNames(text, namingGlossary, lockedTerms)','const protectedText = protectNames(text, namingGlossary, lockedTerms, japanesePage)')
 p=change(p,'text, serialContext?.glossary)\n      const output = await request(serialContext)','text, serialContext?.glossary, false, japanesePage)\n      const output = await request(serialContext)')
 edit(t,p)
 delta=''
 for f,s in changes.items():delta+=''.join(difflib.unified_diff(orig(f).splitlines(True),s.splitlines(True),fromfile='a/'+f,tofile='b/'+f))
 pf=out/'詞界修正.patch';arc=out/'詞界前後原始碼.zip'
 if not pf.exists():pf.write_text(delta)
 assert pf.read_text()==delta
 if not arc.exists():
  with zipfile.ZipFile(arc,'x',compression=zipfile.ZIP_DEFLATED)as z:
   for f,s in changes.items():z.writestr('study6/'+f,orig(f));z.writestr('proposed/'+f,s)
 folder=Path(tempfile.mkdtemp(prefix='words-',dir=B/'tmp'))
 with zipfile.ZipFile(arc)as z:
  for f,s in changes.items():
   assert z.read('study6/'+f).decode()==orig(f) and z.read('proposed/'+f).decode()==s
   (folder/f).parent.mkdir(parents=True,exist_ok=True);(folder/f).write_text(orig(f))
 for args in [['--check'],[]]:sp.run(['git','apply','--whitespace=error',*args,str(pf)],cwd=folder,check=True)
 assert all((folder/f).read_text()==s for f,s in changes.items())
 print('Patch verified',len(changes),sha(pf),flush=True)
def compile_app():
 check()
 source()
 verify=runpy.run_path(str(C/'check-desktop.py'))['verify']
 verify(tag,'test-local',['src/main/page-sense.test.ts','src/main/page-capacity.test.ts','src/main/page-pair.test.ts','src/main/plamo-3-prompt.test.ts','src/main/extension-companion.test.ts','src/main/worker-pool.test.ts','src/engines/translator/LlamaWorkerTranslator.test.ts'])
 build(tag,**opts)
 install_desktop('lexrun',tag,original='window3')
 for f in [helper,Path('VocaLume.app/Contents/MacOS/VocaLume')]:
  assert sha(B/'lexrun'/f)==sha(B/'window3'/f)
 assert sha(B/'lexrun'/A/'app.asar')==sha(root/'local-pack/Contents/Resources/app.asar')
if __name__=='__main__':
 if 'prepare' in sys.argv:source()
 else:compile_app()
