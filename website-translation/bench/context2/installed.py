"""Bounded verification with a read-only source App, fresh external profiles and an independently extracted zip."""
from trial import *
import trial as t,zipfile
from datetime import datetime
delivery=D.parent/'介面設計/交付/建置10'
app=delivery/'VocaLume.app'
archive=delivery/'VocaLume-Extension-4.7.1.zip'
resources=app/'Contents/Resources'
installed=V/'交付版核對'
pointer=W/'context2-installed-dir'
def shaStream(p):
 h=hashlib.sha256()
 with p.open('rb')as stream:
  for chunk in iter(lambda:stream.read(1024*1024),b''):h.update(chunk)
 return h.hexdigest()
def identity():
 files={'zip':shaStream(archive),'asar':shaStream(resources/'app.asar'),'plamo-page':shaStream(resources/'bridge-scripts/bin/plamo-page'),'executable':shaStream(app/'Contents/MacOS/VocaLume')}
 assert files['zip']=='915381ecad4c326f49cf92e73952f1ef172625186d369b9a0b30683c9049cf0b'
 assert files['asar']=='d44ac628283f0e147369a73782f06ed39538a5463caeca4e7eae4829dddf691a'
 assert files['plamo-page']=='5023860302cef93deac822c0ff2026fc6f2bb0996e7a72830c71c62c90cd6262'
 return files
def attributes():
 h=hashlib.sha256()
 for p in sorted(app.rglob('*')):
  s=p.lstat()
  h.update(str((str(p.relative_to(app)),s.st_mtime_ns,s.st_size,s.st_mode)).encode('utf8'))
 return h.hexdigest()
def sakfiles():
 r=[(n,h)for a,n,h in read(bundle)['files']if a=='sak']
 assert all(shaStream(W/'sak'/p)==h for p,h in r)
 return r
def start():
 assert W==Path('/Volumes/VLWeb471') and not installed.exists() and not pointer.exists()
 assert shutil.disk_usage(W).free>3*1024**3 and shutil.disk_usage('/').free>800*1024**2
 assert int(subprocess.check_output(['/usr/sbin/sysctl','-n','kern.memorystatus_vm_pressure_level']))==1
 ids=identity();ins=attributes()
 model=shaStream(Path(os.environ['M']))
 assert model=='70891ec70dc7ab4205745a38307867c2881b99239f20327927633abfe4bc9ec6'
 work=folder(pointer);installed.mkdir()
 ext=work/'extension';ext.mkdir()
 with zipfile.ZipFile(archive)as z:
  files=[p for p in z.namelist()if not p.endswith('/')]
  assert len(files)==len(set(files))==298
  assert all(not Path(p).is_absolute()and '..'not in Path(p).parts and not p.endswith('gguf')for p in files)
  z.extractall(ext)
  for p in files:assert (ext/p).read_bytes()==z.read(p)
 assert read(ext/'manifest.json')['version']=='4.7.1'
 measure=Path(speedlink.read_text())/'observer'
 replay=Path(link.read_text())
 assert read(R/'交錯觀測修正.json')['fixture']==sha(W/'upstream/bench/pages/long-article.html')
 runners={}
 for mode,folder0,expected in [('timing',measure,read(R/'交錯觀測修正.json')['after']),('blind',replay,read(bundle)['blind'])]:
  dst=work/mode;dst.mkdir();(dst/'quality').mkdir()
  for k,v in expected.items():
   assert sha(folder0/k)==v
   shutil.copyfile(folder0/k,dst/k);assert sha(dst/k)==v
  runners[mode]=expected
 data={'version':'4.7.1','at':datetime.now().isoformat(),'identity':ids,'attrs':ins,'model':model,'sak':sakfiles(),'runners':runners,'script':sha(Path(__file__)),'trial':sha(C/'trial.py'),'schedule':['vl','sak','sak','vl','vl','sak'],'replayOnce':True,'extension':{p:sha(ext/p)for p in files}}
 save(installed/'事前清單.json',data)
 save(work/'sealed.json',{'hash':sha(installed/'事前清單.json')})
 print('App、引擎、298 份擴充、模型與量測程式已核對。',flush=True)
def evaluate():
 work=Path(pointer.read_text());assert work.parent==W/'tmp'
 sealed=installed/'事前清單.json';info=read(sealed)
 assert read(work/'sealed.json')['hash']==sha(sealed)and info['script']==sha(Path(__file__))and info['trial']==sha(C/'trial.py')
 assert info['identity']==identity() and info['attrs']==attributes()
 assert read(bundle)['checks']['bench/context2/trial.py']==sha(C/'trial.py')
 assert [tuple(x)for x in info['sak']]==sakfiles()
 for mode,contents in info['runners'].items():
  assert all(sha(work/mode/k)==v for k,v in contents.items())
 assert all(sha(work/'extension'/p)==v for p,v in info['extension'].items())
 assert not (installed/'核對完畢.json').exists()
 t.base=delivery
 code=inspect.getsource(t.run)
 assert code.count("str(where/'extension')")==1
 # Source App is unchanged. Only the extension root comes from our fresh external unzip.
 exec(code.replace("str(where/'extension')","str(work.parent/'extension')"),t.__dict__)
 for i,k in enumerate(info['schedule']):
  n=str(1+i//2)+'-'+k
  r=t.run(work/'timing',n,k,'timing')
  assert len(r['pages'])==6
  print(i+1,n,[p['metrics']['coverage']for p in r['pages']],sum(bool(x[2])for x in r['activity']),flush=True)
 print('交錯六次完成。',flush=True)
 r=t.run(work/'blind','replay','vl','blind')
 assert len(r['pages'])==4
 assert info['identity']==identity() and info['attrs']==attributes()
 assert all(sha(work/'extension'/p)==v for p,v in info['extension'].items())
 assert [tuple(x)for x in info['sak']]==sakfiles()
 save(installed/'核對完畢.json',{'at':datetime.now().isoformat(),'identity':info['identity'],'attrs':attributes(),'zipFiles':298,'sourceCheck':sha(sealed),'results':{str(p.relative_to(work)):sha(p)for p in work.rglob('*.json')if p.parent in [work/'timing',work/'blind']}})
 print('36 段單次重播完成，前後版本雜湊與 App 檔案屬性一致。')
if __name__=='__main__':
 if sys.argv[1:]==['start']:start()
 else:assert sys.argv[1:]==['resume']
 evaluate()
