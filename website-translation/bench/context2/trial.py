"""No model output or engine order on stdout. Keep identity and hashes sealed until review."""
import sys,os,secrets,subprocess,inspect,time,re,shutil,hashlib,json
from pathlib import Path
D=Path(__file__).resolve().parents[2];Q=D/'bench/quality';C=D/'bench/context2'
sys.path.insert(0,str(Q))
import three
from three import save,read,sha
W=three.W;V=D/'validation';R=V/'語境二';os.umask(0o077)
assert __debug__ and W==Path('/Volumes/VLWeb471') and Path(os.environ['TMPDIR'])==W/'tmp'
base=W/'web-candidate9/candidate';lab=W/'study-context/study'
source=C/'articles.json';dev=Q/'final18.json';bundle=R/'凍結.json';public=R/'匿名.tsv'
link=W/'blind-context2-dir';speedlink=W/'timing-context2-dir'
checks=[C/'trial.py',C/'articles.json',R/'要點.tsv',R/'評分規則.md',Q/'three.py',dev,C/'reader.inc',C/'customize.py',C/'excerpt.test.mjs',C/'build.sh']
def inventory():
 r=list(three.freeze())
 assert r==read(V/'三組候選凍結.json')
 result=[]
 for kind,name,digest in r:
  if kind=='heading':
   actual=sha(lab/name)
   if name not in ['extension/reader/content.js','extension/reader/text-tools.js','extension/reader-background.mjs','VocaLume.app/Contents/Resources/app.asar']: assert actual==digest
   result.append(['candidate',name,actual])
  else:result.append([kind,name,digest])
 assert len(result)==922 and len([p for p in (lab/'extension').rglob('*') if p.is_file() and not p.name.startswith('.')])==298
 return result
def provision(work,phase):
 (work/'quality').mkdir()
 for n in ['fixtures.mjs','native-port.mjs','quality/audit.mjs','run.mjs']:shutil.copyfile(D/'bench'/n,work/n)
 p=work/'quality/audit.mjs'
 p.write_text(p.read_text().replace('headingHash:m.pageHeading?', 'direction:m.direction,style:m.writingStyle,quality:m.quality,headingHash:m.pageHeading?'))
 s=(D/'bench/suites.mjs').read_text()
 a=s.index('  const diagnostic=JSON.parse(fs.readFileSync(process.env.DIAGNOSTIC_INPUT')
 b=s.index('  return',a)
 code='  for(const {name,html} of articlePages(articles)) await doc(name,html)\n'
 if phase=='timing':
  code="  await doc('cold')\n"+code+"  await doc('long')\n  await doc('en',docs.en,1140,{cache:true})\n"
 (work/'suites.mjs').write_text(s[:a]+code+s[b:])
 s=(Q/'input.mjs').read_text().replace('diagnostic?8:6','diagnostic?8:9').replace("diagnostic?'<article>'+content+'</article>':content","'<article>'+content+'</article>'")
 if phase!='blind':s=s.replace("'en,en,ja,ja'","'en,ja'")
 assert "paras.length!==(diagnostic?8:9)" in s
 (work/'quality/input.mjs').write_text(s)
 (work/'input.json').write_bytes((source if phase=='blind' else dev).read_bytes())
 for p in work.rglob('*.mjs'):subprocess.run(['node','--check',str(p)],check=True)
def makepacket(books,cols):
 code=inspect.getsource(three.packet).replace('(16 if diagnostic else 24)','36')
 g={'secrets':secrets}
 exec(code,g)
 return g['packet'](books,cols)
def idle(timing=False):
 rx=re.compile(r'/VocaLume$|plamo-(?:metal|page)$|/haas-ja/speech$|llama-(?:cli|server)$|worker-pairs|qemu|virtualmachine|Virtualization|ollama_runner|MLX.*[Tt]ranslate',re.I)
 n=0
 while n<(5 if timing else 3):
  rows=subprocess.check_output(['/bin/ps','-A','-o','pcpu=,comm='],text=True,errors='replace').splitlines()
  cpu=sum(float(r.split(None,1)[0])for r in rows if r.strip())
  warn=int(subprocess.check_output(['/usr/sbin/sysctl','-n','kern.memorystatus_vm_pressure_level']))!=1
  ok=not warn and cpu<(430 if timing else 650) and not any(rx.search(r)for r in rows)and shutil.disk_usage(W).free>2*1024**3 and shutil.disk_usage('/').free>700*1024**2
  n=n+1 if ok else 0
  if n<(5 if timing else 3):time.sleep(5)
def usage(report):
 digest=lambda t:hashlib.sha256(t.encode()).hexdigest()
 audit=report['headingAudit'];assert not audit['invalid']
 rows=[];pages=report['pages']
 for i,p in enumerate(pages):
  events=[e for e in audit['rows']if p['start']<=e['at']<(pages[i+1]['start'] if i+1<len(pages) else float('inf'))]
  orig={digest(r['orig']):r['k']for r in p['rows']}
  for e in events:
   key=orig.get(e['textHash']);kind=None
   if e['headingHash'] and key and key.isdigit() and int(key)>1:
    prev=next((r['orig'] for r in p['rows']if r['k']==str(int(key)-1)),None)
    if prev:
     if digest(prev)==e['headingHash']:kind='whole'
     elif any(digest(prev[m.end():])==e['headingHash'] for m in re.finditer(r'[.?!。！？]\s*',prev)):kind='last'
   rows.append(dict(page=i+1,id=key,at=e['at'],terms=e['terms'],group=e['group'],context=e['headingHash'],direction=e['direction'],kind=kind))
 return rows
def run(work,name,label,phase):
 dest=work/(name+'.json')
 if not dest.exists():
  log=work/(name+'.log')
  if log.exists():raise FileExistsError('inspect prior attempt before proceeding')
  idle(phase=='timing')
  where=lab if label=='candidate' else base
  env=dict(os.environ,VL_NATIVE='1',ARTICLE_INPUT=str(work/'input.json'),VL_APP_BIN=str(where/'VocaLume.app/Contents/MacOS/VocaLume'),VL_EXTENSION=str(where/'extension'))
  for n in ['VL_PAGE_PAIR','SHOTS','VL_FUNCTIONAL','VL_GEOMETRY','VL_REAL_LAYOUT','NODE_OPTIONS','DEBUG','PWDEBUG']:env.pop(n,None)
  with log.open('xb')as f:
   subprocess.run(['node',str(work/'run.mjs'),str(dest),'sak' if label=='sak'else'vl','blind3'],env=env,cwd=W,stdout=f,stderr=f,check=True)
 r=read(dest)
 assert len(r['pages'])=={'blind':4,'dev':2,'timing':6}[phase] and not r.get('error')and not r['errors']and set(r['network'])=={'https://example.invalid/fixture'}
 if label=='sak':
  assert r['backend']['backend']=='webgpu'and not r['backend']['gpuFallback']
  assert r['settings'][:5]==['bilingual','zh-hant',True,'plamo-3-translate-0.8b-q4_k_m','in-browser']
 else:
  assert 'org.jtl.companion'in r['native']['started']and not r['requests']
  assert any('decoder=direct'in m and 'paired-capable'in m for t,m in r['phases'])
  stats=usage(r);use=work/(name+'-usage.json')
  if not use.exists():save(use,stats)
  assert read(use)==stats
 return r
def folder(path):
 work=W/'tmp'/('anon-'+secrets.token_hex(10));work.mkdir()
 with path.open('x')as f:f.write(str(work))
 return work
def main(phase):
 if phase=='dev':
  work=W/'study-context/precheck';work.mkdir();provision(work,phase)
  report=run(work,'local','candidate',phase)
  print('舊題驗證',[(p['metrics']['coverage'],p['metrics']['total'])for p in report['pages']],sum(bool(r['kind'])for r in usage(report)))
  return
 books=read(source)
 assert [b['lang']for b in books]==['en','en','ja','ja']and all(len(b['paras'])==9 for b in books)
 assert len((R/'要點.tsv').read_text().splitlines())==36
 if phase=='freeze':
  assert not (bundle.exists()or link.exists()or speedlink.exists()or public.exists())
  assert sha(Path(os.environ['M']))=='70891ec70dc7ab4205745a38307867c2881b99239f20327927633abfe4bc9ec6'
  manifest={'files':inventory(),'checks':{str(p.relative_to(D)):sha(p) for p in checks}}
  boxes=[]
  for f,tag in [(link,'blind'),(speedlink,'timing')]:
   work=folder(f);boxes.append(work);provision(work,tag)
   manifest[tag]={str(p.relative_to(work)):sha(p)for p in work.rglob('*')if p.is_file()}
  save(bundle,manifest)
  for work in boxes:save(work/'before.json',{'frozen':sha(bundle)})
  print('原文、要點、評分、三套與量測程式已凍結。')
  return
 assert phase in ('timing','blind')
 work=Path((speedlink if phase=='timing' else link).read_text())
 assert work.parent==W/'tmp'and work.name.startswith('anon-')
 freeze=read(bundle)
 assert read(work/'before.json')['frozen']==sha(bundle)and freeze['files']==inventory()
 assert all(sha(work/f)==h for f,h in freeze[phase].items()) and all(sha(D/f)==h for f,h in freeze['checks'].items())
 order=['vl','candidate','sak']
 seq=work/'order.json'
 if not seq.exists():secrets.SystemRandom().shuffle(order);save(seq,order)
 order=read(seq)
 if phase=='timing':
  assert public.exists()
  for i in range(3):
   for j,label in enumerate(order[i:]+order[:i]):
    run(work,str(i+1)+'-'+label,label,phase)
    print(i*3+j+1,'次驗證完成',flush=True)
  return
 assert not public.exists()
 cols={}
 for label in order:
  cols[label]=run(work,label,label,phase)
  print(len(cols),'組完成',flush=True)
 assert len({r['ua']for r in cols.values()})==1 and inventory()==freeze['files']
 assert sha(source)==sha(work/'input.json')
 rows,titles,key=makepacket(books,cols)
 assert len(rows)==37 and all(row[0]==i+1 for i,row in enumerate(rows[1:]))
 save(work/'titles.json',titles);save(work/'key.json',key)
 with public.open('x',encoding='utf8',newline='')as f:
  for row in rows[1:]:f.write('\t'.join(map(str,row))+'\n')
 save(work/'hashes.json',{p.name:sha(p)for p in [public,bundle]+sorted(work.glob('*.json'))})
 with (R/'事前雜湊.txt').open('x')as f:
  for p in (*checks,bundle,public):f.write(sha(p)+'  '+str(p.relative_to(D))+'\n')
if __name__=='__main__':
 try:main(sys.argv[1])
 except Exception as e:
  import traceback
  print(type(e).__name__,[t.lineno for t in traceback.extract_tb(e.__traceback__)])
  sys.exit(1)
