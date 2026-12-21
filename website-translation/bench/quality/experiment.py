"""One isolated helper, no browser and no product changes. Compare prompt forms and KV."""
import json,os,time,base64,subprocess,sys,select
from pathlib import Path
W,D,M=[Path(os.environ[k])for k in ['W','D','M']]
app=W/'web-candidate9/candidate/VocaLume.app/Contents/Resources'
lib=app/'app.asar.unpacked/node_modules/@node-llama-cpp/mac-arm64-metal/bins/mac-arm64-metal'
exe=app/'bridge-scripts/bin/plamo-page'
tag=os.environ.get('SET','dev')
jobs=json.loads((W/'quality-dev'/('prompts.json' if tag=='dev' else tag+'.json')).read_text())
for kv in sys.argv[1:]:
 assert kv in ('q8','f16')
 out=D/'validation'/('context-'+tag+'-'+kv+'.json')
 assert not out.exists()
 err=W/'tmp'/('context-'+tag+'-'+kv+'.log')
 with err.open('wb')as log,subprocess.Popen([exe,M,lib,kv],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=log)as p:
  assert p.stdout.readline().strip()==b'ready'
  result=[]
  try:
   for j in jobs:
    if kv=='f16' and j['name']!='base':continue
    start=time.monotonic()
    p.stdin.write(json.dumps({k:j[k]for k in ('id','limit','parts')},ensure_ascii=False).encode()+b'\n')
    p.stdin.flush()
    data=bytearray()
    while True:
     idx,t,*meta=p.stdout.readline().decode().strip().split()
     assert int(idx)==j['id']
     if t.startswith('t'):
      data+=base64.b64decode(t[1:])
      continue
     result.append(dict(n=j['n'],name=j['name'],status=t,value=data.decode(),ms=round(1000*(time.monotonic()-start))))
     break
   assert all(r['status']=='done'for r in result)
  finally:
   p.stdin.close()
   p.wait(timeout=30)
   out.write_text(json.dumps(result,ensure_ascii=False,indent=1))
 assert 'offloaded 17/17 layers to GPU'in err.read_text()
 print(kv,len(result),flush=True)
