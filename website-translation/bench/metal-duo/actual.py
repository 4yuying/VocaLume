"""Exact real browser request order. No terms or text visible to the scheduling algorithm."""
import subprocess,os,json,sys,time,base64,hashlib,select,statistics
from pathlib import Path
W,D,M=map(lambda k:Path(os.environ[k]),('W','D','M'))
target,label=sys.argv[1:3]
app=W/'web-candidate9'/target/'VocaLume.app/Contents/Resources'
lib=app/'app.asar.unpacked/node_modules/@node-llama-cpp/mac-arm64-metal/bins/mac-arm64-metal'
out=D/'validation'/(label+'.json')
assert not out.exists()
sets={s['name']:s['jobs']for s in json.loads((W/'metal-duo/inputs.json').read_text())}
src=json.loads((D/'validation/trial-duo1.json').read_text())
actual=[r for r in src['requests']if r['at']>=src['pages'][7]['start']-src['clock']]
assert len(actual)==42
bytext={r['text']:r for r in sets['all']}
assert set(bytext)=={r['text']for r in actual}
jobs=[{**bytext[r['text']],'id':r['id'],'paired':bool(r.get('pageRun'))}for r in actual]
def now():return time.monotonic_ns()/1e6
results={}
for mode in sys.argv[3:] or ['standard','one','pair']:
 old=mode=='standard'
 exe=app/'bridge-scripts/bin'/('plamo-metal' if old else 'plamo-page')
 err=W/'tmp'/(label+'-'+mode+'.log')
 start=now()
 with err.open('wb') as log:p=subprocess.Popen([exe,M,lib,'q8'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=log)
 def send(r):p.stdin.write(json.dumps(r,ensure_ascii=False).encode()+b'\n');p.stdin.flush()
 def recv():
  b=p.stdout.readline()
  assert b,(mode,err)
  return b.decode().strip()
 assert recv()=='ready'
 info=results[mode]=dict(load=round(now()-start),sha256=hashlib.sha256(exe.read_bytes()).hexdigest())
 assert not select.select([p.stdout],[],[],.18)[0]
 def execute(a,pair=True):
  t0=now()
  waiting=list(a);pending={};done={};data={}
  while pending or waiting:
   while waiting and (not pending or (not old and pair and len(pending)<2 and waiting[0].get('paired',True) and all(j.get('paired',True) for j in pending.values()))):
    j=waiting.pop(0);i=j['id'];pending[i]=j
    data[i]=bytearray()
    done[i]={'start':round(now()-t0,2),'count':0}
    send({k:j[k] for k in ('id','limit','parts')})
   line=recv()
   if old:i=next(iter(pending));token=line;meta=[]
   else:
    idx,token,*meta=line.split()
    i=int(idx)
   assert i in pending
   if token.startswith('t'):
    data[i]+=base64.b64decode(token[1:])
    done[i]['count']+=1
    if pending[i].get('cancelAfter')==done[i]['count']:send({'id':i,'cancel':True})
    continue
   done[i].update(status=token,end=round(now()-t0,2),text=data[i].decode() if token=='done' else '')
   if meta:done[i].update(steps=int(meta[0]),shared=int(meta[1]),lane=int(meta[2]),elapsedUs=int(meta[3]),maxStepUs=int(meta[4]),margin=float(meta[5]) if meta[5]!='inf' else None,at=int(meta[6]),checks=int(meta[7]) if len(meta)>7 else 0,changed=int(meta[8]) if len(meta)>8 else 0)
   del pending[i]
  return dict(ms=round(now()-t0,2),rows=done)
 info['warm']=execute([{**sets['warm'][0],'id':1}])
 info['full']=execute(jobs,mode=='pair')
 assert all(r['status']=='done' for r in info['full']['rows'].values())
 if mode=="pair":
  for key in ['shared','mixed','glossary','cancel','reuse','both','reuseBoth']:
   info[key]=execute(sets[key])
  values=lambda k:[r['text']for r in info[k]['rows'].values()]
  assert values('cancel')==['',values('shared')[1]] and values('both')==['','']
  assert values('reuse')==values('shared') and values('reuseBoth')==values('mixed')
  assert '星河' in values('glossary')[0] and '光谷' not in values('glossary')[0] and '光谷' in values('glossary')[1] and '星河' not in values('glossary')[1]
  a,b=sets['shared']
  info['over']=execute([{**a,'parts':[['word '*3000,False]]},b])
  assert info['over']['rows'][501]['status']=='standard' and values('over')[1]==values('shared')[1]
  info['limit']=execute([{**a,'limit':1},b])
  assert info['limit']['rows'][501]['status']=='limit' and values('limit')[1]==values('shared')[1]
  info['recovery']=execute(sets['shared'])
  assert values('recovery')==values('shared')
 p.stdin.close();assert p.wait(timeout=30)==0
 assert 'offloaded 17/17 layers to GPU' in err.read_text()
 reference=next(iter(results.values()))['full']['rows']
 diff=[i for i,v in info['full']['rows'].items()if v['text']!=reference[i]['text']]
 print(mode,info['load'],info['full']['ms'],diff,flush=True)
 out.write_text(json.dumps(results,ensure_ascii=False,indent=2))
