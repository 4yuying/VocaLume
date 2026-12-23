"""Stream new prompts into vacant, independent sequences. Development only.
One change at a time, single versus mixed calls, with the same verifier.
Results are never treated as browser timing or as independent quality scores.
"""
from experiment import *
from prompt_audit import traced
from prepare import native
from collections import deque
import base64

BASE=Y/'maple/原始碼/candidate'
SCRIPT=Path('desktop-app/scripts/plamo-page.mm')
def change(text):
 text=replace(text,'        bool prefill=false;\n','')
 text=replace(text,'            if(!q.feed)prefill=true;\n','')
 text=replace(text,"""            // Only combine ready inputs. Each token still has one sequence ID.
            // With a verifier in flight, a fresh prompt must wait for that lane.
            if(q.id<0 || batch.n_tokens>=512 ||
               (check>=0 ? s!=check : prefill && q.feed))continue;""","""            // A new prompt and a token from another ready sequence can
            // share a GPU call. Never share a verifier, including its final step.
            if(q.id<0 || batch.n_tokens>=512 || (check>=0 && s!=check))continue;""")
 return text

def six(text):
 text=replace(text,'    Lane stream[4];','    Lane stream[6];')
 return replace(text,'        const int lanes=requested && std::string(requested)=="4" ? 4 :',
    '        const int lanes=requested && std::string(requested)=="6" ? 6 :\n'+
    '                        requested && std::string(requested)=="4" ? 4 :')

def pilot(tag='mix',code=None):
 assertlab()
 assert re.fullmatch('[a-z0-9-]+',tag)
 if code is None:code=change((BASE/SCRIPT).read_text())
 target=X/'native8'/tag
 exe=native('e8-'+tag,traced(code))
 if not target.exists():
  target.mkdir(parents=True)
  (target/binfile).parent.mkdir(parents=True)
  (target/libs).parent.mkdir(parents=True)
  (target/libs).symlink_to((ROOT/libs).resolve())
  shutil.copyfile(exe,target/binfile)
  write(target/'.ready',sha(exe))
 assert (target/libs).resolve()==(ROOT/libs).resolve()
 assert sha(target/binfile)==sha(exe)==(target/'.ready').read_text()
 return target

def timeline(model,records,concurrency=4,cancel=()):
 assert 1<=concurrency<=6 and len({r[0]for r in records})==len(records)
 active={};results={};began=time.monotonic_ns()
 queue=deque(records)
 def micros():return (time.monotonic_ns()-began)//1000
 def fill():
  while queue and len(active)<concurrency:
   name,pr=queue.popleft()
   model.seq+=1
   active[model.seq]=name
   results[name]=dict(id=model.seq,start=micros(),pieces=0,data=b'',cancel=-1)
   model.send({'id':model.seq,'parts':pr,'limit':240})
  model.p.stdin.flush()
 fill()
 while active:
  s=model.p.stdout.readline()
  assert s,(model.label,model.p.poll())
  parts=s.decode().strip().split()
  seq=int(parts[0]);action=parts[1];who=active[seq]
  row=results[who];assert row['id']==seq
  if action.startswith('t'):
   row.setdefault('first',micros())
   row['pieces']+=1
   row['data']+=base64.b64decode(action[1:],validate=True)
   if who in cancel and row['pieces']==2:
    model.send({'id':seq,'cancel':True});model.p.stdin.flush();row['cancel']=micros()
  else:
   assert action==('cancelled'if who in cancel else'done'),(who,s[:140])
   row.update(status=action,end=micros(),steps=int(parts[2]),shared=int(parts[3]),slot=int(parts[4]),checks=int(parts[9]),changed=int(parts[10]))
   data=row.pop('data')
   row['value']=data.decode()if action=='done'else''
   assert action!='done'or(row['value'].strip()and row['cancel']==-1)
   assert action!='cancelled'or row['cancel']>=0
   del active[seq]
   fill()
 assert len(results)==len(records)
 return results

def workload():
 pairs=[]
 for k,a,i,_,p,q in examples():
  s=a['paras'][i];lang=a['lang']
  prev=a['paras'][i-1]if i and i%3 else''
  if len(prev)>(56 if lang=='ja'else 111):prev=''
  pairs.append((k,direct.parts(s,lang,prev)))
 return pairs

def profile(prefix,repeats=4,variant='mix'):
 assertlab()
 assert re.fullmatch(r'[a-z0-9-]+',prefix)and repeats>=2 and repeats%2==0
 source=workload();assert len(source)==72 and sha(M)==modelsha
 folder=Z/'開發';assert not(folder/(prefix+'.tsv')).exists()
 assert variant in ('mix','six')
 base_name='分步'if variant=='mix'else'四路'
 arms=[(base_name,ROOT,4),('合併',pilot(),4)if variant=='mix'else('六路',pilot('six',six((BASE/SCRIPT).read_text())),6)]
 assert sha(ROOT/binfile)==(ROOT/'.ready').read_text()
 summary=[['KV','趟','順序','條件','語言','段數','整組 ms','首詞均時 ms','重算','重算改變','和首趟分步不同','解碼步數','共用步數','RSS MiB','壓力前','壓力後']]
 detail=[['KV','趟','順序','條件','語言','段','輸入μs','首詞μs','完稿μs','通道','件數','重算','變更','譯文','與首趟分步不同']]
 base={}; canceltest=[]
 for kv in ('f16','q8'):
  for it in range(repeats):
   for j,(name,root,lanes) in enumerate(arms[::1 if it%2==0 else -1],1):
    label=f'{prefix}-{kv}-{it+1}-{j}'
    before=ready(2)[-1]
    with Decoder(label,root=root,lanes=lanes,flag=kv)as model:
     smoke=model.batch([direct.parts('はい。','ja')])[0]
     assert smoke['status']=='done'
     past=[int(v)for v in smoke['metrics'][:2]]
     for lang in ['en','ja']:
      sample=[r for r in source if (int(r[0][1:])<=18)==(lang=='en')]
      measured=timeline(model,sample,lanes)
      after=observe()
      for key,v in measured.items():
       if not it and name==base_name:base[(kv,key)]=v['value']
       detail.append([kv,it+1,j,name,lang,key,v['start'],v['first'],v['end'],v['slot'],v['pieces'],v['checks'],v['changed'],v['value'],int(v['value']!=base[(kv,key)])])
      peak=sp.check_output(['ps','-p',str(model.p.pid),'-o','rss='],text=True).strip()
      vs=list(measured.values());assert len(vs)==36
      total=lambda key:sum(r[key]for r in vs)
      last=[max(r[key]for r in vs)for key in ('steps','shared')]
      record=[kv,it+1,j,name,lang,len(vs),round(max(v['end']for v in vs)/1000,2),
        round(statistics.mean(v['first']-v['start']for v in vs)/1000,2),total('checks'),total('changed'),
        sum(int(row[-1])for row in detail[-36:]),last[0]-past[0],last[1]-past[1],round(int(peak)/1024,1),before[2],after[2]]
      summary.append(record);print(*record,flush=True)
      past=last;before=after
     if it==0:
      segment=source[:9]+source[18:27]
      for idx in range(lanes):
       drop={segment[idx][0],segment[idx+7][0]}
       test=timeline(model,segment,lanes,cancel=drop)
       for key,v in test.items():
        canceltest.append([kv,name,idx,key,v['slot'],v['status'],v['end']-v['cancel']if key in drop else'',v['value'],
          int(key not in drop and v['value']!=base[(kv,key)])])
       assert {k for k,v in test.items()if v['status']=='cancelled'}==drop
 tsv(folder/(prefix+'.tsv'),summary)
 tsv(folder/(prefix+'-逐段.tsv'),detail)
 tsv(folder/(prefix+'-取消.tsv'),[['KV','條件','取消位置','段','通道','狀態','取消延遲μs','譯文','與首趟分步不同']]+canceltest)
 print('cancellations',sum(r[5]=='cancelled'for r in canceltest),'changed',sum(r[-1]for r in canceltest))
if __name__=='__main__':profile(sys.argv[1],int(sys.argv[2])if len(sys.argv)>2 else 4,sys.argv[3]if len(sys.argv)>3 else 'mix')
