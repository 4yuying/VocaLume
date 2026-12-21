import os,sys,json,time,subprocess,base64,statistics,hashlib
from pathlib import Path
D,W,M=[Path(os.environ[k])for k in ('D','W','M')]
q=W/'study4';C=D/'bench/context4';R=D/'validation/語境四'
sys.path.insert(0,str(D/'bench/context2'))
from trial import read,save,idle,sha
app=q/'product/VocaLume.app/Contents/Resources';lib=app/'app.asar.unpacked/node_modules/@node-llama-cpp/mac-arm64-metal/bins/mac-arm64-metal'
base=app/'bridge-scripts/bin/plamo-page';headers=W/'metal-duo/headers'
def compilebin(s,tag):
 assert subprocess.check_output(['git','-C',headers,'rev-parse','HEAD'],text=True).strip()=='eaced9a156dcfc8133231a0a292cda094b9fdc78'
 file=q/(tag+'.mm')
 if file.exists():assert file.read_text()==s
 else:file.write_text(s)
 if (q/tag).exists():return q/tag
 subprocess.run(['xcrun','clang++','-O3','-std=c++17','-fobjc-arc','-target','arm64-apple-macos14.0','-framework','Accelerate','-framework','Foundation','-I'+str(q/'desktop-app/scripts'),'-I'+str(headers/'include'),'-I'+str(headers/'ggml/include'),'-L'+str(lib),'-lllama.metal.v0.9.0','-lggml-base','-lggml.metal.v0.9.0','-Wl,-rpath,'+str(lib),str(file),'-o',str(q/tag)],check=True,env=dict(os.environ,HOME=str(q/'home'),CLANG_MODULE_CACHE_PATH=str(q/'cache')))
 return q/tag
def kernel():return (q/'desktop-app/scripts/plamo-page.mm').read_text()
data={s['name']:s['jobs'] for s in read(W/'metal-duo/inputs.json')}
pool={z['id']:z for z in data['all']}
def run(binary,name,plan,quant='q8'):
 dest=R/(name+'.json');assert not dest.exists()
 idle()
 jobs=[];clock=time.monotonic
 with (q/'logs'/(name+'.log')).open('xb')as log:
  start=clock()
  p=subprocess.Popen([binary,M,lib,quant],stdout=subprocess.PIPE,stdin=subprocess.PIPE,stderr=log,env=dict(os.environ,HOME=str(q/'home'),CFFIXED_USER_HOME=str(q/'home')))
  try:
   assert p.stdout.readline().strip()==b'ready'
   load=round((clock()-start)*1000)
   def single(ix,lst,delay):
    origin=clock();raw={};times={};results={};ordered=list(lst);offset=0
    def send():
     job=ordered.pop(0);i=job['id'];raw[i]=bytearray()
     times[i]=round(1000*(clock()-origin))
     p.stdin.write(json.dumps({k:job[k]for k in ['id','limit','parts']},ensure_ascii=False).encode()+b'\n');p.stdin.flush()
    send()
    if ordered and delay==0:send()
    while raw or ordered:
     msg=p.stdout.readline().decode().strip().split()
     assert len(msg)>=2,(binary,name,msg)
     id=int(msg[0]);token=msg[1]
     assert id in raw
     if token.startswith('t'):
      raw[id]+=base64.b64decode(token[1:])
      offset+=1
     else:
      assert token=='done'
      results[id]=dict(at=times[id],end=round((clock()-origin)*1000),output=raw.pop(id).decode(),stats=msg[2:])
     if ordered and (offset>=delay or not raw):send()
    return dict(label=ix,order=[j['id']for j in lst],delay=delay,ms=round(1000*(clock()-origin)),results=results)
   single('warm',[dict(data['warm'][0],id=1)],0)
   for tag,group,delay in plan:jobs.append(single(tag,group,delay))
  finally:
   p.stdin.close()
   p.wait(timeout=15)
  assert p.returncode==0
 save(dest,dict(sha256=sha(binary),quant=quant,load=load,jobs=jobs))
 return jobs
def plan():
 for n,(i,j) in enumerate([(51,58),(58,51),(50,51),(51,52),(51,58),(58,51),(51,50),(52,51)]):
  yield n,[pool[i],pool[j]],(0,0,4,6,12,16,0,10)[n]
 for k in (51,58,51,58):yield 'solo',[pool[k]],0
def summarize(b):
 print(b,flush=True)
 r=read(R/(b+'.json'))['jobs']
 for k in (51,58):
  a=[j['results'][str(k)] for j in r if str(k)in j['results']]
  print(k,len(set(z['output'] for z in a)),[hashlib.sha256(z['output'].encode()).hexdigest()[:4] for z in a],flush=True)
 print('pair',statistics.median(j['ms']for j in r[:8]),'solo',statistics.median(j['ms']for j in r[8:]),flush=True)
if __name__=='__main__':
 assert sha(M)=='70891ec70dc7ab4205745a38307867c2881b99239f20327927633abfe4bc9ec6'
 split=compilebin(kernel().replace('cp.kv_unified=true','cp.kv_unified=false'),'split')
 for name,binary,kv in [('prior',base,'q8'),('separate',split,'q8'),('float',base,'f16')]:
  if not (R/(name+'.json')).exists():run(binary,name,plan(),kv)
  summarize(name)
