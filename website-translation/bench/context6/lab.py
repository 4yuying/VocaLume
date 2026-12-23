from pathlib import Path
import datetime as dt, hashlib, json, os, subprocess as sp, sys, time, re, shutil, statistics as stats
C=Path(__file__).resolve().parent
D=C.parents[1]; W=Path('/Volumes/VLWeb471'); B=W/'study6'
R=D/'validation/語境六'; A=Path('VocaLume.app/Contents/Resources')
M=Path.home()/'Library/Application Support/live-translate/models/gguf/plamo-3-translate-0.8b-Q4_K_M.gguf'
helper=A/'bridge-scripts/bin/plamo-page'
lib=B/'base'/A/'app.asar.unpacked/node_modules/@node-llama-cpp/mac-arm64-metal/bins/mac-arm64-metal'
os.umask(0o077)
def sha(p):
 h=hashlib.sha256()
 with open(p,'rb') as f:
  for block in iter(lambda:f.read(2**20),b''):h.update(block)
 return h.hexdigest()
def read(p):return json.loads(Path(p).read_text())
def save(p,x):
 with Path(p).open('x') as f:json.dump(x,f,ensure_ascii=False,indent=1)
def env():
 return dict(PATH=os.environ['PATH'],HOME=str(Path.home()),LANG='en_US.UTF-8',W=str(W),TMPDIR=str(W/'tmp'),M=str(M),D=str(D),PYTHONDONTWRITEBYTECODE='1',VL_NATIVE='1',PLAYWRIGHT_BROWSERS_PATH=str(Path.home()/'Library/Caches/ms-playwright'))
def check():
 assert __debug__ and B.is_dir() and sha(M)=='70891ec70dc7ab4205745a38307867c2881b99239f20327927633abfe4bc9ec6'
 assert sha(W/'sak.zip')=='e6f6a093efc35aba6ee12eb6f4df0faa0dc508c83999f3a52581f46aeddc37ae'
 assert read(W/'sak/manifest.json')['version']=='1.15.2'
 assert sha(B/'base'/A/'app.asar')=='0c12704e49b231a743d767582a8460f3018885fcc187b2b9f7edbe216b5a84a2'
 assert sha(B/'base'/helper)=='36853acc5876e5fa92179c2bfd895bec8a88c9b5806bfcdf9383277445a08249'
 import zipfile
 with zipfile.ZipFile(W/'sak.zip')as z:
  for n in z.namelist():
   if not n.endswith('/'):assert z.read(n)==(W/'sak'/n).read_bytes(),n
def harness():
 out=B/'harness'
 if not out.exists():shutil.copytree(C/'harness',out)
 for p in (C/'harness').rglob('*'):
  if p.is_file():assert sha(p)==sha(out/p.relative_to(C/'harness')),p
 return out
rx=re.compile(r'/VocaLume$|plamo-(?:metal|page)$|/haas-ja/speech$|llama-(?:cli|server)$|worker-pairs|qemu|virtualmachine|Virtualization|ollama_runner|MLX.*[Tt]ranslate',re.I)
def sample(own=''):
 cpu=rss=other=0
 for row in sp.check_output(['/bin/ps','-A','-o','pcpu=,rss=,comm='],text=True,errors='replace').splitlines():
  if not row.strip():continue
  pct,kb,cmd=row.strip().split(None,2); cpu+=float(pct)
  if own and own in cmd:rss+=int(kb)
  elif rx.search(cmd):other+=1
 return [round(time.time()*1000),round(cpu),int(sp.check_output(['/usr/sbin/sysctl','-n','kern.memorystatus_vm_pressure_level'])),other,rss]
def budget(native=False):
 # The OS can reclaim file-backed pages without adding swap. When internal
 # capacity is low, require free plus reclaimable memory and spare swap too.
 v=sp.check_output(['/usr/bin/vm_stat'],text=True)
 unit=int(re.search(r'page size of (\d+)',v)[1])
 def mb(k):return int(re.search(re.escape(k)+r':\s+(\d+)',v)[1])*unit//(1024*1024)
 swap=sp.check_output(['/usr/sbin/sysctl','-n','vm.swapusage'],text=True)
 spare=float(re.search(r'free = (\d+(?:\.\d+)?)M',swap)[1])
 percent=int(re.search(r'percentage: (\d+)%',sp.check_output(['/usr/bin/memory_pressure','-Q'],text=True))[1])
 return [shutil.disk_usage('/').free//(1024*1024),mb('Pages free'),mb('File-backed pages'),round(spare),percent,mb('Swapouts')]
def idle(n=5,native=False,reuse=False):
 obs=[];seq=0
 while seq<n:
  s=sample()+budget(native);obs.append(s)
  assert shutil.disk_usage(W).free>1.8*1024**3
  headroom,free,filemem,spare,available,swapped=s[5:]
  roomy=headroom>=(700 if n>=5 else 512)
  # On repeat launches the executables are already verified by the OS.
  # Use those same paths only in tight conditions. Log every startup sample.
  # Use the OS memory pressure estimate instead of equating the file cache
  # alone with available RAM. Do not start during active swap-out.
  limited=(reuse and headroom>=256 and spare>=640 and available>=45 and
           (len(obs)<2 or obs[-2][-1]==swapped))
  enough=roomy or limited or (headroom>=352 and spare>=320 and free+filemem>=(2850 if native else 4100))
  if not enough and len(obs)>11:raise RuntimeError('System storage and RAM before launch (MiB): '+str(s[5:]))
  seq=seq+1 if s[1]<430 and s[2]==1 and s[3]==0 and enough else 0
  if len(obs)%24==0:print('waiting for quiet CPU, pressure, other',s[1:4],flush=True)
  if seq<n:time.sleep(5)
 return obs
def run(label,arm,phase='speed',dest=None,inputs=None,strict=True,app=None,extra=None,runner=None):
 folder=dest or B/'runs'
 js=runner or harness();flag='q8' if arm.endswith('-q8') else 'f16'
 product=B/arm.split('-')[0]
 sak=arm=='sak'
 if sak:product=B/'base'
 runtime=B/app if app else product
 runtime=(runtime/'VocaLume.app').resolve().parent
 assert runtime.is_relative_to(B)
 out=folder/(label+'.json')
 log=folder/(label+'.log')
 assert not out.exists() and not log.exists()
 opt=dict(env(),VL_SIX_TIMING_LABEL=label,VL_STUDY_WEB_KV=flag,VL_EXTENSION=str(product/'extension'),VL_APP_BIN=str(runtime/'VocaLume.app/Contents/MacOS/VocaLume'),ARTICLE_INPUT=str(inputs or js/'input.json'),STUDY_SIX=phase)
 if extra:opt.update(extra)
 pre=idle(5 if strict else 2,reuse=sak or runtime.name in ['base','tsense','tjoint','window3'])
 own='/Chromium.app/' if sak else str(runtime/'VocaLume.app/')
 readings=[]
 with log.open('xb') as fp:
  p=sp.Popen(['node',str(js/'run.mjs'),str(out),'sak' if sak else 'vl','blind3'],env=opt,cwd=W,stdout=fp,stderr=fp)
  while p.poll() is None:
   readings.append(sample(own))
   try:p.wait(timeout=2)
   except sp.TimeoutExpired:pass
 save(folder/(label+'-load.json'),dict(before=pre,during=readings))
 if p.returncode:raise RuntimeError('check isolated job log '+label)
 r=read(out)
 assert not r.get('error') and not r['errors'] and set(r['network'])=={'https://example.invalid/fixture'}
 assert 'Chrome/145.' in r['ua']
 if sak:
  assert r['backend']['backend']=='webgpu' and not r['backend']['gpuFallback']
  assert r['settings'][:5]==['bilingual','zh-hant',True,'plamo-3-translate-0.8b-q4_k_m','in-browser']
 else:
  assert 'org.jtl.companion' in r['native']['started'] and not r['requests'] and not r['headingAudit']['invalid']
  if opt.get('VL_PAGE_PAIR')=='0':
   assert any('decoder=direct' in x and 'paired-capable' not in x for t,x in r['phases'])
   assert not any('Model phase page-batch' in x for t,x in r['phases'])
  else:
   assert any('decoder=direct' in x and 'paired-capable' in x for t,x in r['phases'])
   assert any('Model phase page-cache '+flag in x for t,x in r['phases'])
 if phase in ['speed','dev','blind']:
  for page in r['pages']:
   if 'metrics' not in page:continue
   m=page['metrics']
   assert m['total']==m['coverage'] and not page['diff'] and m['full'] is not None,(label,page['name'],m)
   if page['name']=='long':assert m['total']==44
   assert all(v['lines']<=1 and not v['clipped'] and v['value'] and v['ms']!=None for v in page['rows'])
  if phase=='speed':assert len(r['pages'])==8
  if phase=='blind':assert len(r['pages'])==4
 return r
if __name__=='__main__':
 check()
 print('baseline verified',sample(),flush=True)
 for par in sys.argv[1:]:
  label,arm,mode=par.split(':')
  r=run(label,arm,mode,strict=False)
  print(label,[(z['name'],z.get('metrics',{}).get('full',z.get('ms')))for z in r['pages']],flush=True)
