"""Local PFML3 diagnostics. Synthetic development content only, not browser timing."""
from lab import *
from measure import tsv
import base64
TAG='<|plamo:tag|>';MSG='<|plamo:msg|>';LANG='<|plamo:key|>lang<|plamo:val|>'
def parts(src,lang,context='',attr=True,target='zh-hant'):
 # Same partition between special and literal data as buildPlamo3Parts.
 p=[[TAG+'dataset'+MSG+'translation',True]]
 if context:p.extend([[TAG+'context'+MSG,True],[context,False]])
 p.extend([[TAG+'input'+(LANG+lang if attr else '')+MSG,True],[src,False],[TAG+'output'+LANG,True],[target,False],[MSG,True]])
 return p
class Model:
 def __init__(self,arm,label):
  self.name=arm;self.label=label
  which=arm.split('-')[0]
  self.flag='q8' if arm.endswith('-q8') else 'f16'
  self.log=(B/'logs'/(label+'.log')).open('xb')
  self.p=sp.Popen([str(B/which/helper),str(M),str(lib),self.flag],stdin=sp.PIPE,stdout=sp.PIPE,stderr=self.log,env=dict(env(),HOME=str(B/'home'),CFFIXED_USER_HOME=str(B/'home'),VL_SIX_TIMING_LABEL=label))
  self.seq=0
  assert self.p.stdout.readline().strip()==b'ready',label
 def send(self,x):
  self.p.stdin.write(json.dumps(x,ensure_ascii=False).encode()+b'\n')
 def batch(self,sets,cancel=(),after=9,limit=240):
  assert 1<=len(sets)<=(4 if self.name.startswith('nfour') else 3 if self.name.startswith('nthree') else 2)
  now=time.monotonic_ns()
  active={};results={}
  for ix,pr in enumerate(sets):
   self.seq+=1;active[self.seq]=ix
   self.send(dict(id=self.seq,parts=pr,limit=limit));results[ix]=dict(id=self.seq,data=b'',pieces=0)
  self.p.stdin.flush()
  tossed=[];clocks=[]
  while active:
   line=self.p.stdout.readline()
   assert line,(self.label,self.p.poll())
   cols=line.decode().strip().split()
   idx=int(cols[0]);ix=active[idx];d=results[ix];msg=cols[1]
   if msg.startswith('t'):
    d['data']+=base64.b64decode(msg[1:]);d['pieces']+=1
    if d['pieces']==1:d['first_us']=round((time.monotonic_ns()-now)/1000)
    if cancel and not tossed and sum(j['pieces']for j in results.values())>=after:
     for v in list(active):
      if active[v]in cancel:self.send(dict(id=v,cancel=True));tossed.append(active[v])
     self.p.stdin.flush()
   else:
    assert msg in ('done','cancelled','standard','limit')
    d.update(status=msg,elapsed_us=round((time.monotonic_ns()-now)/1000),value=d.pop('data').decode(errors='replace'),metrics=cols[2:])
    del active[idx]
  return list(results.values())
 def close(self):
  self.p.stdin.close();assert self.p.wait(timeout=10)==0;self.log.close()
 def __enter__(self):return self
 def __exit__(self,*_):self.close()
def article_set():
 return [a for n in ['development.json','development-b.json']for a in read(C/n)]
def japanese():
 out=[]
 for i,a in enumerate(article_set()):
  if a['lang']!='ja':continue
  strings=a['paras']
  for j,src in enumerate(strings):
   key=str(i+1)+'-'+str(j+1)
   prev=strings[j-1]if j else ''
   combined=''.join(strings[max(0,j-2):j])
   lead=strings[0] if j else ''
   heading=a['title']+'。' if j else ''
   opts={'solo':'','auto':'','prev':prev,'auto-prev':prev,'two':combined if len(combined)<=56 else prev,'lead':lead,'heading':heading,'topic':(lead+prev if j>=2 and len(lead+prev)<=56 else lead),'titlePrev':(heading+prev if len(heading+prev)<=56 else prev)}
   for name,ref in opts.items():out.append((key,src,name,ref,parts(src,'ja',ref,not name.startswith('auto'))))
 return out
def probe(label):
 rows=[];memo={}
 with Model('ntiming',label)as model:
  for key,src,name,ref,pr in japanese():
   tok=str(pr)
   if tok not in memo:
    memo[tok]=model.batch([pr])[0]
   ans=memo[tok]
   assert ans['status']=='done'
   rows.append([key,src,name,ref,ans['value'],ans['elapsed_us'],ans['id']])
 tsv(R/(label+'.tsv'),[['段','原文','策略','前文','模型原始輸出','本機推論 μs','請求']]+rows)
 print('contexts',len(rows),len(memo),flush=True)
def cases():
 return [parts(t,a['lang']) for a in article_set() for t in a['paras']]
def verify(name,label):
 arr=cases()
 # Deterministic serial controls and independently addressed cancellations in both directions.
 with Model(name,label) as model:
  rows=[]
  for i in range(0,len(arr),2):
   pair=arr[i:i+2]
   solo=[model.batch([x])[0]for x in pair]
   full=model.batch(pair)
   assert all(d['status']=='done' for d in solo+full)
   rows.append(dict(indices=[i,i+1],serial=solo,paired=full))
  resets=[]
  for i,skip in enumerate(([0],[1],[0,1],[],[1],[0],[0,1],[])):
   values=model.batch(arr[0:2],cancel=skip)
   for n,z in enumerate(values):
    assert z['status']==('cancelled' if n in skip else 'done')
    if n not in skip:assert z['value']in [rows[0][mode][n]['value']for mode in ('serial','paired')],z
   again=model.batch(arr[0:2])
   for n,z in enumerate(again):
    assert z['status']=='done' and z['value']==rows[0]['paired'][n]['value']
   resets.append(dict(cancel=skip,answers=values,following=again))
  overflow=model.batch([parts('This is a long test. '*600,'en')])[0]
  assert overflow['status']=='standard'
  recovered=model.batch([arr[0]])[0];assert recovered['value']==rows[0]['serial'][0]['value']
  save(B/'runs'/(label+'.json'),dict(arm=name,pairs=rows,resets=resets,overflow=overflow))
  print(name,'pair differences',sum(x['value']!=y['value']for r in rows for x,y in zip(r['serial'],r['paired'])),flush=True)
if __name__=='__main__':
 check()
 for a in sys.argv[1:]:
  if a.startswith('contexts'):probe(a)
  else:verify(a,'verify-'+a)
