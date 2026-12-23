"""Direct decoder development. This does not replace the final extension benchmarks."""
from probe import *
from build7 import engine,runtime
from quality import choose
def create():
 for name,split,flat in [('split4',True,False),('flat4',False,True),('both4',True,True)]:
  src=engine((X/'source/desktop-app/scripts/plamo-page.mm').read_text(),n=4,flat=flat)
  if split:src=replace(src,'cp.kv_unified=true;','cp.kv_unified=false;')
  runtime(name,'four',choose('both'),src)
def tasks():
 items=[]
 for a in read(Q/'development.json'):
  lang=a['lang']
  for i,s in enumerate(a['paras']):
   excerpt=a['paras'][i-1]if i else ''
   if len(excerpt)>(56 if lang=='ja'else 111)or re.search('[0-9@#<>]|さん|郵便',excerpt+s)or i%3==2:excerpt=''
   items.append((lang,s,excerpt,direct.parts(s,lang,excerpt)))
 return items
def run(prefix,tags,n,flag='f16',lanes=4):
 assertlab();items=tasks()
 assert not (Y/'開發'/(prefix+'.tsv')).exists()
 # Reversed and cyclic order to avoid systematically favoring the last run.
 rows=[['趟','順序','版本','KV','語言','段','併行','耗時μs','首詞μs','tokens','重算','RSS KiB','原文','參考','結果']]
 series=[]
 for k in range(n):
  for j,tag in enumerate(tags[k%len(tags):]+tags[:k%len(tags)]):
   label=f'{prefix}-{k+1}-{tag}-{flag}'
   profile=[ready(2)[-1]]
   with Decoder(label,X/tag,lanes,flag) as model:
    for lang in ['en','ja']:
     chunk=[r for r in items if r[0]==lang]
     span=0
     for start in range(0,len(chunk),lanes):
      group=chunk[start:start+lanes]
      rs=model.batch([a[3] for a in group])
      assert len(rs)==len(group)and all(r['status']=='done'and r['value'].strip()and '\ufffd'not in r['value']for r in rs)
      span+=max(r['elapsed_us']for r in rs)
      rss=int(sp.check_output(['ps','-p',str(model.p.pid),'-o','rss=']))
      for idx,(r,(_,s,c,_)) in enumerate(zip(rs,group)):
       rows.append([k+1,j+1,tag,flag,lang,1+start+idx,len(group),r['elapsed_us'],r['first_us'],r['pieces'],r['metrics'][-2],rss,s,c,r['value']])
     profile.append(observe(str(X/tag)))
     print(label,lang,round(span/1000,1),rss,flush=True)
    # A canceled sequence must not leak, including when it is immediately reused.
    trial=[items[i][3] for i in [1,7,16,12][:lanes]]
    baseline=model.batch(trial)
    changed=model.batch(trial,cancel=(1,),after=4)
    assert changed[1]['status']=='cancelled'
    assert all(r['status']=='done' and r['value']==baseline[i]['value'] for i,r in enumerate(changed) if i!=1),label
    again=model.batch(trial[::-1])
    assert [r['value'] for r in again][::-1]==[r['value'] for r in baseline],label
    series.append({'label':label,'profile':profile,'cancel':'OK','reverse':'OK'})
   tsv(X/'runs'/(label+'.tsv'),rows[-len(items):])
 save(X/'runs'/(prefix+'-resource.json'),series)
 tsv(Y/'開發'/(prefix+'.tsv'),rows)
if __name__=='__main__':
 if sys.argv[1]=='create':create()
 else:run(sys.argv[1],sys.argv[2].split(','),int(sys.argv[3]),*sys.argv[4:])
