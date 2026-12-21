"""Isolated, one process per run. CPU/VM guard never signals another application."""
from pathlib import Path
import time,subprocess,json,os,sys,base64,shutil,re,statistics,hashlib
from tempfile import mkdtemp
assert Path.cwd().parent==Path(os.environ['W'])
out=Path(mkdtemp(prefix='duo-',dir='.')).resolve()
print(out,flush=True)
Path('last').write_text(str(out))
def check():
 ps=subprocess.check_output(['ps','-A','-o','pcpu=,comm='],text=True)
 names=[s.split(None,1)[1] for s in ps.splitlines() if len(s.split(None,1))==2]
 busy=[os.path.basename(s) for s in names if re.search(r'(?:/VocaLume$|plamo-metal$|haas-ja|speech$|llama-cli$|llama-server$|worker-pairs|qemu|virtualmachine|Virtualization|ollama_runner|MLX.*[Tt]ranslate)',s,re.I)]
 cpu=round(sum(float(s.split()[0]) for s in ps.splitlines() if s.strip()))
 mem=int(re.search(r'(\d+)%',subprocess.check_output(['memory_pressure','-Q'],text=True)).group(1))
 record=dict(t=time.time(),cpu=cpu,load=round(os.getloadavg()[0],2),mem=mem,busy=busy,free=shutil.disk_usage('/').free//2**20,ext=shutil.disk_usage('.').free//2**20)
 with open(out/'pressure.jsonl','a') as f:f.write(json.dumps(record)+'\n')
 return record
def quiet():
 start=None
 for i in range(145):
  r=check()
  if not i%6:print('check',r,flush=True)
  if not r['busy'] and r['free']>1600 and r['ext']>2000:
   if start is None:start=time.monotonic()
   if time.monotonic()-start>=25 and r['mem']>23:return
  else:start=None
  time.sleep(2.5)
 raise SystemExit('Resource guard')
model=Path(os.environ['M'])
assert hashlib.sha256(model.read_bytes()).hexdigest()=='70891ec70dc7ab4205745a38307867c2881b99239f20327927633abfe4bc9ec6'
jobs=json.loads(Path('inputs.json').read_text())
payload=''.join(json.dumps(j,ensure_ascii=False)+'\n' for j in jobs)
previous=Path(os.environ.get('PREFLIGHT','preflight.jsonl'))
recent=[json.loads(s) for s in previous.read_text().splitlines()] if previous.is_file() else []
if recent and time.time()-recent[-1]['t']<5 and len(recent)>=12 and recent[-1]['t']-recent[-12]['t']>=25 and all(not x['busy'] for x in recent[-12:]):
 (out/'pressure.jsonl').write_bytes(previous.read_bytes())
else:quiet()
for index,lane in enumerate([1,2,2,1]):
 label=str(index+1)+'x'+str(lane)
 r=check()
 if r['busy'] or r['mem']<23 or r['free']<1600:quiet()
 print('start',label,time.ctime(),flush=True)
 with (out/(label+'.log')).open('w') as err,(out/(label+'.out')).open('w') as outFile:
  proc=subprocess.Popen(['/usr/bin/time','-l','./duo-probe',str(model),str(Path('lib').resolve()),str(lane)],text=True,stdin=subprocess.PIPE,stdout=outFile,stderr=err)
  proc.stdin.write(payload);proc.stdin.close()
  while proc.poll() is None:
   check()
   try:proc.wait(timeout=1.5)
   except subprocess.TimeoutExpired:pass
  assert proc.returncode==0, (label,proc.returncode)
 results=[json.loads(s) for s in (out/(label+'.out')).read_text().splitlines()]
 assert len(jobs)==len(results)
 for data,result in zip(jobs,results):
  result['name']=data['name']
  assert len(result['rows'])==len(data['jobs'])
  keys={j['id']:j for j in data['jobs']}
  assert set(keys)=={r['id'] for r in result['rows']}
  for row in result['rows']:
   row['text']=base64.b64decode(row.pop('data')).decode('utf-8',errors='replace')
   assert row['status']==('cancel' if keys[row['id']].get('cancelAfter') else 'done')
   assert bool(row['text'])==(row['status']=='done')
  if data['name']=='all':
   print(label,'len',len(result['rows']),'first',round(result['rows'][0]['end']),'full',round(result['ms']),'simultaneous',result['dual'],'calls',result['calls'],flush=True)
   assert (result['dual']>0)==(lane==2)
   assert all(x['start']>=result['rows'][0]['end'] for x in result['rows'][1:])
 (out/(label+'.json')).write_text(json.dumps(results,ensure_ascii=False,indent=1))
 time.sleep(1)
print('finished',time.ctime())
