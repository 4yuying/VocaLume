from direct import *
from native import install
# Same model, same text. Only developer paragraphs are used. No requests are preloaded.
def workload():
 tasks=[]
 for a in article_set():
  for i,s in enumerate(a['paras']):
   context=a['paras'][i-1] if i and a['lang']=='ja' else ''
   tasks.append(parts(s,a['lang'],context))
 return tasks
def bench(model,items,width):
 out=[]
 t=time.monotonic_ns()
 for i in range(0,len(items),width):
  out.extend(model.batch(items[i:i+width]))
 total=(time.monotonic_ns()-t)/1e6
 assert all(x['status']=='done' for x in out)
 return {'total_ms':total,'outputs':out,'width':width}
def matrix(arm,num):
 path=B/'runs'/('core-'+arm+'-'+str(num)+'.json')
 if path.exists():return
 observations=idle(3,native=True,reuse=num>0)
 label='core-'+arm+'-'+str(num)
 width=3 if arm.startswith('nthree')else 4 if arm.startswith('nfour')else 2
 records=[]
 with Model(arm,label)as model:
  init=model.batch([parts('こんばんは。','ja',target='ko')])
  # The first 18 passages are English. Keep Japanese work at two lanes, including controls.
  s=workload()
  eng=s[:9]+s[18:27];jpn=s[9:18]+s[27:]
  for group in ([eng,jpn]if num%2==0 else [jpn,eng]):
   kind='en' if group is eng else 'ja'
   current=bench(model,group,width if kind=='en' else 2)
   current.update(lang=kind);records.append(current)
  stress=[]
  if width>2 and not num:
   for mask in ([0],[1],[width-1],[0,width-1],list(range(width))):
    result=model.batch(eng[:width],cancel=mask,after=6)
    assert all(x['status']==('cancelled' if i in mask else 'done')for i,x in enumerate(result)),mask
    fresh=model.batch(eng[:width])
    control=next(r for r in records if r['lang']=='en')['outputs']
    assert [z['value']for z in fresh]==[z['value']for z in control[:width]]
    stress.append({'cancel':mask,'status':[x['status']for x in result],'fresh':True})
 save(path,dict(arm=arm,records=records,cancellation=stress,before=observations,after=budget(True)))
 print(label,[(r['lang'],int(r['total_ms']))for r in records],flush=True)
def report(arms,rounds):
 columns=['測次','引擎','語言','路數','整批 ms','平均句長（片段）','核對次數','相對雙路有差異']
 lines=[columns];diffs=[['測次','引擎','語言','段','雙路','候選']]
 for n in range(rounds):
  ref=B/'runs'/f'core-ntiming-{n}.json'
  if not ref.exists():continue
  control=read(ref)
  for arm in arms:
   path=B/'runs'/f'core-{arm}-{n}.json'
   if not path.exists():continue
   now=read(path)
   for full,cand in zip(control['records'],now['records']):
    lang=cand['lang'];assert full['lang']==lang
    diff=0
    for i,(x,y) in enumerate(zip(full['outputs'],cand['outputs'])):
     if x['value']!=y['value']:diff+=1;diffs.append([n,arm,lang,i+1,x['value'],y['value']])
    lines.append([n,arm,lang,cand['width'],round(cand['total_ms'],2),round(stats.mean(y['pieces'] for y in cand['outputs']),2),sum(int(y['metrics'][-2])for y in cand['outputs']),diff])
 tsv(R/'解碼器單項.tsv',lines);tsv(R/'解碼器差異.tsv',diffs)
if __name__=='__main__':
 check()
 arms=['ntiming','nflat','nasync','nbatch128','nbatch256','npacked','nsplitkv','nthree','nfour']
 for a in ['nthree','nfour']:install(a,a[1:])
 for n in range(3):
  order=arms if n==0 else arms[::-1] if n==1 else arms[4:]+arms[:4]
  for a in order:
   try:matrix(a,n)
   except Exception as e:print(a,n,'failure',repr(e)[:180],flush=True)
  report(arms,3)
