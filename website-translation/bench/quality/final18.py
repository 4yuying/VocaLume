"""One-shot follow-up. Only anonymous text may go to stdout."""
import sys,os,secrets,subprocess,inspect,time,re,json,shutil,hashlib
from pathlib import Path
import three
from three import save,read,sha
D=three.D;W=three.W
Q=D/'bench/quality';V=D/'validation';os.umask(0o077)
assert __debug__ and W==Path('/Volumes/VLWeb471') and Path(os.environ['TMPDIR'])==W/'tmp'
source=Q/'final18.json';link=W/'blind-final18-last';bundle=V/'末次複驗凍結.json';public=V/'末次複驗匿名.tsv'
books=read(source)
assert [b['lang']for b in books]==['en','ja']and all(len(b['paras'])==9 for b in books)
base=W/'web-candidate9/candidate';local=W/'quality-dev/heading1';test=W/'tmp/adjacent-study/extension'
def inventory():
 r=list(three.freeze())
 assert r==read(V/'三組候選凍結.json')
 last=read(V/'鄰段開發/獨立副本.json')
 result=[]
 for kind,name,digest in r:
  if kind=='heading':
   if name.startswith('extension/'):
    actual=sha(test.parent/name)
    assert actual==(last[name] if name=='extension/reader/text-tools.js' else digest)
    digest=actual
   result.append(['previous',name,digest])
  else:result.append([kind,name,digest])
 assert len(result)==922
 assert len([f for f in test.rglob('*')if f.is_file() and not f.name.startswith('.')])==298
 return result
def provision(work):
 (work/'quality').mkdir()
 for n in ['fixtures.mjs','native-port.mjs','quality/audit.mjs','run.mjs']:shutil.copyfile(D/'bench'/n,work/n)
 s=(D/'bench/suites.mjs').read_text()
 a=s.index('  const diagnostic=JSON.parse(fs.readFileSync(process.env.DIAGNOSTIC_INPUT')
 b=s.index('  return',a)
 (work/'suites.mjs').write_text(s[:a]+"  for(const {name,html}of articlePages(articles))await doc(name,html)\n"+s[b:])
 s=(Q/'input.mjs').read_text().replace("'en,en,ja,ja'","'en,ja'").replace('diagnostic?8:6','diagnostic?8:9').replace("diagnostic?'<article>'+content+'</article>':content","'<article>'+content+'</article>'")
 assert "paras.length!==(diagnostic?8:9)" in s
 (work/'quality/input.mjs').write_text(s)
 (work/'input.json').write_bytes(source.read_bytes())
 for p in work.rglob('*.mjs'):subprocess.run(['node','--check',str(p)],check=True)
def makepacket(cols):
 code=inspect.getsource(three.packet).replace('(16 if diagnostic else 24)','18')
 g={'secrets':secrets}
 exec(code,g)
 return g['packet'](books,cols)
def idle():
 rx=re.compile(r'/VocaLume$|plamo-(?:metal|page)$|/haas-ja/speech$|llama-(?:cli|server)$|worker-pairs|qemu|virtualmachine|Virtualization|ollama_runner|MLX.*[Tt]ranslate',re.I)
 n=0
 while n<3:
  rows=subprocess.check_output(['/bin/ps','-A','-o','pcpu=,comm='],text=True,errors='replace').splitlines()
  cpu=sum(float(r.split(None,1)[0])for r in rows if r.strip())
  warn=int(subprocess.check_output(['/usr/sbin/sysctl','-n','kern.memorystatus_vm_pressure_level']))!=1
  n=0 if warn or cpu>650 or any(rx.search(r)for r in rows)else n+1
  if n<3:time.sleep(5)
def usage(report):
 digest=lambda t:hashlib.sha256(t.encode()).hexdigest()
 audit=report['headingAudit'];assert not audit['invalid']
 rows=[];pages=report['pages']
 for i,p in enumerate(pages):
  events=[e for e in audit['rows']if p['start']<=e['at']<(pages[i+1]['start'] if i==0 else float('inf'))]
  orig={digest(r['orig']):r['k']for r in p['rows']}
  for e in events:
   key=orig.get(e['textHash'])
   prior=orig.get(e['headingHash'])
   ok=bool(prior and key and key!='h1'and prior!='h1'and int(key)==int(prior)+1)
   rows.append(dict(page=i+1,id=key,at=e['at'],terms=e['terms'],group=e['group'],context=e['headingHash'],previous=prior,match=ok))
 return rows
def main():
 assert sys.argv[1:] in (['freeze'],['run'])
 if sys.argv[1]=='freeze':
  assert not (bundle.exists()or link.exists()or public.exists())
  files=inventory()
  work=W/'tmp'/('anonymous-'+secrets.token_hex(8));work.mkdir()
  provision(work)
  manifest={'input':sha(source),'files':files,'tool':sha(Path(__file__)),'runner':{str(f.relative_to(work)):sha(f)for f in work.rglob('*')if f.is_file()}}
  save(bundle,manifest)
  save(work/'before.json',{'frozen':sha(bundle)})
  with link.open('x')as f:f.write(str(work))
  print('三套檔案及兩篇原文已凍結。')
  return
 assert not public.exists()
 work=Path(link.read_text())
 assert work.parent==W/'tmp'and work.name.startswith('anonymous-')
 freeze=read(bundle)
 assert freeze['input']==sha(source)==sha(work/'input.json')and read(work/'before.json')['frozen']==sha(bundle)
 assert freeze['tool']==sha(Path(__file__)) and freeze['files']==inventory()
 assert all(sha(work/f)==h for f,h in freeze['runner'].items())
 order=['vl','previous','sak']
 secrets.SystemRandom().shuffle(order)
 cols={}
 for label in order:
  dest=work/(label+'.json')
  if not dest.exists():
   assert not (work/(label+'.log')).exists()
   idle()
   where=local if label=='previous' else base
   env=dict(os.environ,VL_NATIVE='1',ARTICLE_INPUT=str(work/'input.json'),VL_APP_BIN=str(where/'VocaLume.app/Contents/MacOS/VocaLume'),VL_EXTENSION=str(test if label=='previous'else where/'extension'))
   for n in ['VL_PAGE_PAIR','SHOTS','VL_FUNCTIONAL','VL_GEOMETRY','VL_REAL_LAYOUT','NODE_OPTIONS','DEBUG','PWDEBUG']:env.pop(n,None)
   with (work/(label+'.log')).open('xb')as f:
    subprocess.run(['node',str(work/'run.mjs'),str(dest),'sak' if label=='sak'else'vl','blind3'],env=env,cwd=W,stdout=f,stderr=f,check=True)
  r=read(dest)
  assert len(r['pages'])==2 and not r.get('error')and not r['errors']and set(r['network'])=={'https://example.invalid/fixture'}
  if label=='sak':
   assert r['backend']['backend']=='webgpu'and not r['backend']['gpuFallback']
   assert r['settings'][:5]==['bilingual','zh-hant',True,'plamo-3-translate-0.8b-q4_k_m','in-browser']
  else:
   assert 'org.jtl.companion'in r['native']['started']and not r['requests']
   assert any('decoder=direct'in m and 'paired-capable'in m for t,m in r['phases'])
   stats=usage(r);use=work/(label+'-usage.json')
   if not use.exists():save(use,stats)
   assert read(use)==stats
  cols[label]=r
  print(len(cols),'組完成',flush=True)
 assert len({r['ua']for r in cols.values()})==1 and inventory()==freeze['files']
 assert sha(source)==sha(work/'input.json')
 rows,titles,key=makepacket(cols)
 assert len(rows)==19 and all(row[0]==i+1 for i,row in enumerate(rows[1:]))
 save(work/'titles.json',titles);save(work/'key.json',key)
 with public.open('x',encoding='utf8',newline='')as f:
  for row in rows[1:]:f.write('\t'.join(map(str,row))+'\n')
 save(work/'hashes.json',{p.name:sha(p)for p in [public,bundle]+sorted(work.glob('*.json'))})
 with (V/'末次複驗事前雜湊.txt').open('x')as f:
  for p in (source,bundle,Path(__file__),public):f.write(sha(p)+'  '+str(p.relative_to(D))+'\n')
if __name__=='__main__':
 try:main()
 except Exception as e:
  import traceback
  print(type(e).__name__,[t.lineno for t in traceback.extract_tb(e.__traceback__)])
  sys.exit(1)
