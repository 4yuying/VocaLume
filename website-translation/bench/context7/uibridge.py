"""Offline assembly on the UI preview tree. Research changes are limited to listed paths."""
from language7 import *
from functional7 import inject
from build7 import compileapp,desktop,step
from packets import raw as native_code
from prepare import native
import difflib,stat,plistlib
U=X/'ui2';UI=U/'work';PR=U/'previews/arm-B';EX=X/'bridge7'
DESK='desktop-app/'
paths=['extension/'+s for s in ['reader/content.js','reader/text-tools.js','reader-background.mjs','background.js','translation-guards.js','translation-guards.d.mts','translation-guards.mjs','translation-policy.mjs','translation-policy.d.mts']]+[DESK+'src/main/'+s+'.ts' for s in ['extension-companion','worker-pool','slm-worker','plamo-3-prompt','page-metal','page-pair','page-excerpt','page-capacity.test','page-heading.test','page-sense.test']]+[DESK+s for s in ['scripts/plamo-page.mm','src/engines/types.ts','src/engines/translator/LlamaWorkerTranslator.ts']]
def original(s):return (UI/s).read_text()if(UI/s).is_file()else ''
def old(s,baseline=False):
 if not baseline or s.endswith('.test.ts'):
  return X/('source'if s.startswith(DESK)else'next')/s
 if (X/'v6source'/s).is_file():return X/'v6source'/s
 if s.startswith(DESK):return B/s
 return X/'v6'/s
def research(s,baseline=False):
 f=old(s,baseline)
 return f.read_text() if f.exists()else original(s)
def diffparts(s,r=None):
 a=original(s).splitlines(True);b=(r if r is not None else research(s)).splitlines(True)
 for op,i,j,k,l in difflib.SequenceMatcher(None,a,b,autojunk=False).get_opcodes():
  if op!='equal':yield i,a[i:j],b[k:l]
def show(filters,n=100,full=False,baseline=False):
 for name in paths:
  if name.split('/')[-1]not in filters and '*'not in filters:continue
  print(name)
  for i,a,b in diffparts(name,research(name,baseline)):
   print(i,len(a),len(b),(''.join(b)if full else (b[0]if b else '-')).strip()[:n])
def take(name,baseline,which):
 # Offsets target the exact UI2 tree. Fail if a changed region is missing.
 a=original(name).splitlines(True)
 pending=set(which)
 for i,old_lines,repl in reversed(list(diffparts(name,research(name,baseline)))):
  if i in pending:
   assert a[i:i+len(old_lines)]==old_lines
   a[i:i+len(old_lines)]=repl
   pending.remove(i)
 assert not pending,(name,pending)
 return ''.join(a)
def extension(name,base,web):
 part=name.split('/')[-1]
 if part in ('text-tools.js','content.js'):
  return research(name,True)if base else web[part]
 if part=='reader-background.mjs':
  return research(name,True)if base else web['../reader-background.mjs']
 if part=='background.js':
  s=take(name,base,{180,198,327,334,357,374,376,379,385,394,1210}|({183}if base else {182,209,218}))
  s=replace(s,'interactive=false,onPreview,pageRun){','interactive=false,onPreview,pageRun,pageHeading){')
  if not base:
   newer=web['../background.js']
   start,end='const readerTranslation=',"if(typeof installReaderTools==="
   s=replace(s,s[s.index(start):s.index(end,s.index(start))],newer[newer.index(start):newer.index(end,newer.index(start))])
  for sig in ['let textMemo=new TranslationMemo()', 'let localTranslationMemo=new TranslationMemo()', 'const LOCAL_LOAD_MS=120000','captureTransition', 'let audioOwner=null;']:
   assert sig in s,sig
  for component in ['popup.js','offscreen.js']:assert 'tab-playback' in original('extension/'+component)
  return s
 s=original(name)
 if base:return s
 if part=='translation-guards.js':return take(name,False,{80,82,83,140,172,183})
 if part=='translation-guards.d.mts':
  return replace(s,'terminology?: Array<{source:string;target:string}>): {','terminology?: Array<{source:string;target:string}>, japanesePage?: boolean): {')
 if part=='translation-policy.mjs':return take(name,False,{206,230})
 if part=='translation-policy.d.mts':
  return replace(s,'  glossary?: Array<{source:string;target:string}>): string;', '  glossary?: Array<{source:string;target:string}>, liveCaption?: boolean, japanesePage?: boolean): string;')
 assert part=='translation-guards.mjs'
 return s
def translator(name,base):
 s=original(name)if base else take(name,False,{174})
 s=replace(s,'webGroup: _webGroup, ...value','webGroup: _webGroup, pageHeading: _pageHeading, '+(''if base else 'pageNames: _pageNames, ')+'...value')
 if not base:
  s=replace(s,'protectNames(modelInput, namingGlossary, lockedTerms)','protectNames(modelInput, namingGlossary, lockedTerms, japanesePage)')
  s=replace(s,'text, serialContext?.glossary)\n      }','text, serialContext?.glossary, false, japanesePage)\n      }')
 s=replace(s,'    const key = JSON.stringify([this.workerOptions, text, from, to, serialContext, webGroup])',
  '    const pageHeading = webGroup ? context?.pageHeading : undefined\n    const key = JSON.stringify([this.workerOptions, text, from, to, serialContext, webGroup, pageHeading'+(''if base else ', japanesePage')+'])')
 return replace(s,'...(webGroup && { webGroup })','...(webGroup && { webGroup, pageHeading })')
def desk(name,base):
 part=name.split('/')[-1]
 if part=='LlamaWorkerTranslator.ts':return translator(name,base)
 if part=='types.ts':return take(name,base,{360}if base else {359,360})
 if part=='plamo-page.mm':return research(name,True)if base else native_code(False,True,True)
 if part=='plamo-3-prompt.ts':return take(name,base,{0,381,396,428})
 if part=='worker-pool.ts':
  s=take(name,base,{28,88,183,419})
  s=replace(s,'const { webGroup, ...single } = message','const { webGroup, pageHeading: _pageHeading, ...single } = message')
 elif part=='extension-companion.ts':
  s=take(name,base,{4,477,527,763,789}|({531}if base else set()))
 elif part=='slm-worker.ts':
  s=take(name,base,{69,188,191,1293,1310})
  marker='const parts = buildPlamo3Parts(msg.text, msg.from, msg.to, msg.context?.glossary, { history: msg.context?.previousSegments })'
  s=replace(s,marker,marker[:-3]+', pageHeading: msg.pageHeading })')
  s=replace(s,"if (msg.type === 'translate' && 'webGroup' in msg","if (msg.type === 'translate' && activeModelType === 'plamo-3' && 'webGroup' in msg")
 elif part in ('page-metal.ts','page-pair.ts','page-excerpt.ts')or part.endswith('.test.ts'):
  if base and part=='page-sense.test.ts':return original(name)
  s=research(name,base)
 else:raise ValueError(name)
 return s if base else desktop(part,s,4)
def integrate(base=False,options=(),layout='calm',fault=False):
 web={} if base else refine(options,layout)
 if fault:
  assert not base
  web=inject(web)
 merged={}
 for name in paths:
  t=desk(name,base)if name.startswith(DESK)else extension(name,base,web)
  if t!=original(name):
   assert t.strip()and '<<<<<<<'not in t
   merged[name]=t
 return merged
if __name__=='__main__':show(sys.argv[1:])
