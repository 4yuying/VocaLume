"""Round 12 timing. Round 10's gate, harness, checks and metric code are imported unchanged.
New here: before a VocaLume run the native decoder is started once with a model path that does not
exist. It compiles its GPU kernels and exits, so no model or text is read. Runs alternate between
builds, and macOS drops the compiled kernels when another build runs.
usage: speed12.py seal | f16 | q8 | fresh | table"""
import sys,statistics,subprocess as sp
from pathlib import Path
H=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(H/'context10'),str(H/'context12')]
import trial10,trial8,run8,testbed8,profile12
from trial10 import *
P=D/'validation/語境十二'
TAG={'C':'ui-e8-named-c','G':'ui-e8-words-c','D':'sak'}
NAME={'C':'C 第十輪','G':'G 提早載入與快速載入','D':'D Sakutto 1.15.2'}
F16=['CGD','GDC','DCG','GCD'];Q8=['CG','GC','CG'];FRESH=['GD','DG','GD']
def sources():
 ps=[P/'開始前紀錄.md',*sorted((H/'context12').rglob('*.*'))]
 for t in ('ui-e8-named-c','ui-e8-words-c'):
  r=X/t;ui_verify(r);assert sha(r/binfile)==(r/'.ready').read_text()
  ps+=[r/A/'app.asar',r/binfile,*packet(r/'extension')]
 return ps
def seal():
 f=P/'候選封存.json';assert not f.exists();save(f,dict(time=now(),candidate=TAG,f16=F16,q8=Q8,fresh=FRESH,items=fingerprint(sources())));print('Sealed',sha(f))
def fixed():
 f=read(P/'候選封存.json');now_=fingerprint(sources());assert now_==f['items'],[k for k,v in now_.items()if f['items'].get(k)!=v]
def prime(tag):
 R=X/tag/'VocaLume.app/Contents/Resources'
 r=sp.run([str(R/'bridge-scripts/bin/plamo-page'),'/nonexistent.gguf',str(R/'app.asar.unpacked/node_modules/@node-llama-cpp/mac-arm64-metal/bins/mac-arm64-metal'),'f16'],stdin=sp.DEVNULL,capture_output=True)
 assert r.returncode==3
def forget():
 # Only the decoder's own cache, which this study's builds created.
 c=Path(sp.run(['getconf','DARWIN_USER_CACHE_DIR'],capture_output=True,text=True).stdout.strip())/'org.jtl.desktop.plamo-page'
 for n in ('com.apple.metal','com.apple.gpuarchiver'):shutil.rmtree(c/n,ignore_errors=True)
def cleanbase():
 """The licensed profile without compiled GPU code: Sakutto's first page after an install."""
 out=X/'officialFresh'
 if not out.exists():
  sp.run(['/bin/cp','-cR',str(X/'officialBase'),str(out)],check=True)
  for n in ('GrShaderCache','ShaderCache','GraphiteDawnCache','Default/GPUCache','Default/DawnWebGPUCache','Default/DawnGraphiteCache'):shutil.rmtree(out/n,ignore_errors=True)
 js=X/'fresh12-harness'
 if not js.exists():
  shutil.copytree(profile12.harness12(),js,symlinks=True);s=(js/'run.mjs').read_text();assert s.count("'officialBase'")==1
  (js/'run.mjs').write_text(s.replace("'officialBase'","'officialFresh'"))
 return js
def one(kind,r,j,arm,kv,js=None):
 tag=TAG[arm]
 for n in (1,2,3):
  key=f'swift12-{kind}-{r}-{j}-{n}';log=X/f'runs/{key}-load.json';o=X/f'runs/{key}.json'
  if not log.exists():
   assert not o.exists()and not(X/f'logs/{key}.log').exists(),key
   if arm=='C':prime(tag)
   if arm=='G'and kind=='fresh':forget()
   saved=run8.ready;run8.ready=quiet
   try:
    with contextlib.redirect_stdout(io.StringIO()):run8.launch(key,tag,'speed',None,True,False,kv,None,js or profile12.harness12())
   except Exception as e:
    if not log.exists():raise
   finally:run8.ready=saved
  load=read(log);assert load['arm']==tag and load['kv']==kv
  err=valid_load(load)
  if load['power']!=['交流電','交流電']:err='電源條件變更'
  if not err:
   try:
    d=check(read(o),arm=='D','speed',kv);fixture_check(d,'speed')
    if arm!='D':
     from prompt_audit import verify
     verify(key)
   except Exception as e:err='驗證未完整 '+type(e).__name__
  print(key,NAME[arm],err or 'OK',flush=True)
  yield n,key,err
  if not err:return
 raise RuntimeError(key)
def batch(kind,plan,kv,js=None):
 trial8.reference();import formal,stages
 fixed()
 if any('G'in p for p in plan)and kind!='fresh':prime(TAG['G'])
 rec=[['輪','順序','版本','測次','有效','原因',*formal.columns()]]
 for r,order in enumerate(plan,1):
  for j,arm in enumerate(order,1):
   for n,key,err in one(kind,r,j,arm,kv,js if arm=='D'else None):
    formal.B=stages.B=X
    rec.append([r,j,NAME[arm],key,not err,err,*(formal.values(key)if not err else[None]*len(formal.columns()))])
 tsv(P/f'{kind}-逐趟.tsv',rec);arms=sorted(set(''.join(plan)))
 tab=[['毫秒（中位數）',*[NAME[a]for a in arms]]]
 for i,c in enumerate(formal.columns()):
  tab.append([c]+[statistics.median(x)if None not in x else None for x in([v[6+i]for v in rec[1:]if v[4]and v[2]==NAME[a]]for a in arms)])
 tsv(P/f'{kind}-中位數.tsv',tab);fixed()
 for t in tab:print(*t)
def table():
 """Every page text of every accepted C and G run must be identical."""
 rows=lines(P/'f16-逐趟.tsv');texts={}
 for v in rows[1:]:
  if v[4]!='True'or v[2]==NAME['D']:continue
  for p in read(X/f'runs/{v[3]}.json')['pages']:
   if 'rows'in p:
    for t in p['rows']:texts.setdefault((p['name'],str(t['k']),t['orig']),{}).setdefault(t['value'],[]).append(v[2][0]+v[0])
   else:texts.setdefault((p['name'],'',p['before']),{}).setdefault(p['html'],[]).append(v[2][0]+v[0])
 out=[['頁','位置','原文','譯文','出現在']]
 for k,m in texts.items():
  for t,w in m.items():out.append([*k,t,' '.join(w)])
 tsv(P/'譯文比對.tsv',out);bad=[k for k,m in texts.items()if len(m)>1];print('segments',len(texts),'different',len(bad),bad[:8])
if __name__=='__main__':
 op=sys.argv[1]
 if op=='seal':seal()
 elif op=='f16':batch('f16',F16,'f16')
 elif op=='q8':batch('q8',Q8,'q8')
 elif op=='fresh':batch('fresh',FRESH,'f16',cleanbase())
 else:table()
