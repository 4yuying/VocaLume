"""Evaluate development sets only. VocaLume UI2 and stock Sakutto on intercepted articles."""
from trial8 import *
from experiment import examples
from prompt_audit import verify
from collections import Counter

def check_run(label,tag,source):
 load=read(X/f'runs/{label}-load.json')
 assert not load['formal']and load['arm']==tag and load['input']==sha(source)
 assert load['status']==0 and load['during']
 r=check(read(X/f'runs/{label}.json'),tag=='sak','blind')
 fixture_check(r,'blind')
 if tag=='sak':assert r['settings'][-1]is False
 else:verify(label)
 assert len({row['k'] for p in r['pages']for row in p['rows'][1:]})==36
 assert [v for a in read(source) for v in a['paras']]==[row['orig'] for p in r['pages']for row in p['rows'][1:]]
 return r,load

def dev(which,tags):
 assertlab()
 assert set(which)<=set('de')and len(set(which))==len(which)
 assert len(tags)==len(set(tags))and all(t.startswith('ui-')or t=='sak'for t in tags)
 for num,code in enumerate(which):
  source=N/f'development-{code}.json'
  for tag in tags[::1 if num%2==0 else -1]:
   for attempt in range(1,4):
    label=f'text8-{code}-{tag}-{attempt}'
    result=X/f'runs/{label}-load.json'
    if not result.exists():
     try:launch(label,tag,'blind',source=source)
     except Exception as ex:
      print('Attempt stopped',label,type(ex).__name__,flush=True)
      if not result.exists():raise
    if not read(result)['status']:
     try:check_run(label,tag,source)
     except (AssertionError,ValueError,KeyError)as ex:
      print('Incomplete development run',label,type(ex).__name__,flush=True)
      continue
     break
   else:raise RuntimeError('Three startup failures on '+tag)

def collect(prefix,tags):
 assert re.fullmatch('[a-z0-9-]+',prefix)and len(tags)==len(set(tags))
 cases={k:(a['lang'],a['paras'][i],cat,p,q)for k,a,i,cat,p,q in examples()}
 table=[['題','語言','類別','原文',*tags]]
 hits=[['題','語言','版本','類別','原文','譯文','線索一','線索二','前文題號','實際通道','詞庫數','完稿 ms','DOM 位置','間距','來源完整']]
 snapshots=[['測次','狀態','記憶體壓力','競爭程序','處理器峰值','設定檔','擴充','App','原始量測 SHA256','負載 SHA256','題目 SHA256']]
 results={}
 for code in 'de':
  source=N/f'development-{code}.json'
  for tag in tags:
   for attempt in range(1,4):
    label=f'text8-{code}-{tag}-{attempt}'
    log=X/f'runs/{label}-load.json';report=X/f'runs/{label}.json'
    d=read(log);a=d['during']
    stamp=sha(report)if report.exists()else''
    snapshots.append([label,d['status'],max((x[2]for x in a),default=''),max((x[3]for x in a),default=''),max((x[1]for x in a),default=''),'獨立','1.15.2'if tag=='sak'else'UI2',''if tag=='sak'else'4.7.2',stamp,sha(log),sha(source)])
    if not d['status']:
     try:check_run(label,tag,source)
     except (AssertionError,ValueError,KeyError):
      snapshots[-1][1]='輸出不完整'
      continue
     break
   r,load=check_run(label,tag,source)
   audits=verify(label)if tag!='sak'else[]
   data=results.setdefault(tag,{})
   for page in r['pages']:
    previous={}
    for v in page['rows'][1:]:
     k=code.upper()+str(v['k']).zfill(2)
     assert k not in data
     lang,s,cat,p,q=cases[k]
     assert s==v['orig']
     value=v['value']
     match=[t for t in audits if t['source']==digest(s)]
     meta=next((t for t in match if t['context']),match[0]if match else{})
     ctx=meta.get('context','')
     assert not ctx or ctx in previous, (label,k,'context not from earlier paragraph in this article')
     hits.append([k,lang,tag,cat,s,value,int(bool(p.search(value))),int(bool(q.search(value))),
       previous.get(ctx,''),meta.get('lane',''),meta.get('terms',''),v['ms'],v['line'],v['gap'],s==v['source']])
     data[k]=value
     previous[digest(s)]=k
 for k,(lang,s,cat,p,q)in cases.items():table.append([k,lang,cat,s,*[results[t][k]for t in tags]])
 overview=[['版本','語言','段數','詞形命中','同時命中','實際送達前文','與首組不同','新增詞形','消失詞形']]
 for t in tags:
  for lang in ['en','ja']:
   l=[v for v in hits[1:]if v[2]==t and v[1]==lang]
   assert len(l)==36
   delta=[]
   for v in l:
    key=v[0]
    for expr in cases[key][3:]:
     delta.append(int(bool(expr.search(v[5])))-int(bool(expr.search(results[tags[0]][key]))))
   overview.append([t,lang,len(l),sum(sum(v[6:8])for v in l),sum(all(v[6:8])for v in l),sum(bool(v[8])for v in l),
                    sum(v[5]!=results[tags[0]][v[0]]for v in l),delta.count(1),delta.count(-1)])
 root=Z/'開發'
 for name,rows in [('同機開發對照',table),('實機分項',hits),('操作記錄',snapshots),('實機線索',overview)]:
  tsv(root/(prefix+'-'+name+'.tsv'),rows)
 for row in overview:print(*row)
if __name__=='__main__':
 action,arg,tags=sys.argv[1:]
 assert action in ('dev','collect')
 (dev if action=='dev'else collect)(arg,tags.split(','))
