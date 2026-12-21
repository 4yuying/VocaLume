"""Compare three isolated readers with the same local fixtures. No changes to application or frozen files."""
import json,os,hashlib,sys,subprocess,time,re,shutil
from pathlib import Path
D=Path(os.environ['D']);W=Path(os.environ['W'])
Q=D/'bench/quality';out=D/'validation/鄰段開發'
os.chdir(D)
assert W==Path('/Volumes/VLWeb471') and Path(os.environ['TMPDIR'])==W/'tmp'
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
assert sha(Q/'nearby-dev.json')==(out/'事前雜湊.txt').read_text().split()[0]
trial=W/'tmp/adjacent-study'
if sys.argv[1]=='setup':
 trial.mkdir()
 (trial/'quality').mkdir()
 for name in ('native-port.mjs','fixtures.mjs','quality/audit.mjs'):shutil.copyfile(D/'bench'/name,trial/name)
 r=(D/'bench/run.mjs').read_text().replace("suite==='blind3'","suite==='nearby'")
 r=r.replace("const functional=suite==='port'", "const functional=suite==='nearby'||suite==='port'")
 (trial/'run.mjs').write_text(r)
 audit=(trial/'quality/audit.mjs').read_text().replace('headingHash:m.pageHeading?', 'direction:m.direction,style:m.writingStyle,quality:m.quality,headingHash:m.pageHeading?')
 (trial/'quality/audit.mjs').write_text(audit)
 s=(D/'bench/suites.mjs').read_text()
 branch=""" if(suite==='nearby'){
  const cases=JSON.parse(fs.readFileSync(process.env.D+'/bench/quality/nearby-dev.json'))
  await doc('cold')
  for(const [i,book] of cases.entries()){
   if(/[<>&]/u.test(book.title)||book.items.some(([s])=>/[<>&]/u.test(s)))throw Error('unexpected markup')
   const markup='<main><article><h1 data-k="h1">'+book.title+'</h1>'+book.items.map(([s],j)=>'<p data-k="'+(j+1)+'" data-bench="prose">'+s+'</p>').join('')+'</article></main>'
   await doc('blind-nearby-'+(i+1),header('en')+markup)
  }
  return
 }
"""
 (trial/'suites.mjs').write_text(s.replace(" if(suite==='blind3'){\n  const {articlePages}",branch+" if(suite==='blind3'){\n  const {articlePages}"))
 assert "if(suite==='nearby')" in (trial/'suites.mjs').read_text()
 subprocess.run(['/bin/cp','-cR',str(W/'quality-dev/heading1/extension'),str(trial/'extension')],check=True)
 p=trial/'extension/reader/text-tools.js';s=p.read_text()
 a=s.index('  function articleHeading(');b=s.index('  function readerParts(',a)
 p.write_text(s[:a]+(Q/'nearby-case.mjs').read_text()+'\n'+s[b:])
 assert not (trial/'extension/manifest.json').is_symlink()
 (out/'獨立副本.json').write_text(json.dumps({name:sha(trial/name)for name in ['run.mjs','suites.mjs','fixtures.mjs','native-port.mjs','quality/audit.mjs','extension/reader/text-tools.js']},indent=1))
 sys.exit()
assert all(sha(trial/file)==v for file,v in json.loads((out/'獨立副本.json').read_text()).items())
rx=re.compile(r'/VocaLume$|plamo-(?:metal|page)$|/haas-ja/speech$|llama-(?:cli|server)$|worker-pairs|qemu|virtualmachine|Virtualization',re.I)
base=W/'web-candidate9/candidate';lab=W/'quality-dev/heading1'
for label in sys.argv[1:]:
 assert label in ('baseline','heading','previous')
 dest=out/(label+'.json')
 assert not dest.exists()
 where=base if label=='baseline'else lab
 extension=trial/'extension' if label=='previous'else where/'extension'
 for kind,name,digest in json.loads((D/'validation/三組候選凍結.json').read_text()):
  if kind==('vl' if label=='baseline'else'heading'):
   assert sha(where/name)==digest
   if name.startswith('extension/')and name!='extension/reader/text-tools.js':
    assert sha(extension.parent/name)==digest
 env=dict(os.environ,VL_NATIVE='1',VL_APP_BIN=str(where/'VocaLume.app/Contents/MacOS/VocaLume'),VL_EXTENSION=str(extension))
 for n in ['VL_PAGE_PAIR','SHOTS','VL_FUNCTIONAL','VL_GEOMETRY','VL_REAL_LAYOUT']:env.pop(n,None)
 ready=0
 while ready<3:
  rows=subprocess.check_output(['/bin/ps','-A','-o','pcpu=,comm='],text=True,errors='replace').splitlines()
  pressure=int(subprocess.check_output(['/usr/sbin/sysctl','-n','kern.memorystatus_vm_pressure_level']))
  cpu=sum(float(r.split(None,1)[0])for r in rows if r.strip())
  if pressure!=1 or cpu>700 or any(rx.search(r)for r in rows):ready=0
  else:ready+=1
  if ready<3:time.sleep(5)
 print(label,'ready',flush=True)
 with (trial/(label+'.log')).open('xb')as f:
  subprocess.run(['node',str(trial/'run.mjs'),str(dest),'vl','nearby'],cwd=W,env=env,check=True,stdout=f,stderr=f)
 data=json.loads(dest.read_text())
 assert not data.get('error')and not data['errors']and not data['requests']and len(data['pages'])==5
 assert set(data['network'])=={'https://example.invalid/fixture'}and 'org.jtl.companion' in data['native']['started']
 assert any('decoder=direct'in s and 'paired-capable'in s for _,s in data['phases'])
 print(label,[(p['metrics']['coverage'],p['metrics']['first'],p['metrics']['full'])for p in data['pages']],flush=True)
