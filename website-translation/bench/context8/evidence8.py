"""Read-only comparison of all benchmark runs with reproducible, de-identified TSVs."""
from trial8 import *
from statistics import median
import collections
reference()
import formal,stages
stages.B=formal.B=X
NAMES={'v7':'第七輪 UI2 F16','f16':'移植桌面 UI2 F16','web':'移植瀏覽器 WebGPU','sak':'Sakutto 1.15.2'}
def med(values):
 return median(values) if values and None not in values else None
def delta(a,b):return a-b if None not in (a,b)else None
def history5():
 # Fifth study's low-load subset. Sixth study also reran the fifth separately.
 doc=(D/'validation/語境五結果.md').read_text()
 table=doc.split('下面只看**原第一、二輪加上低負載補測**',1)[1]
 out={}
 for label,lang in [('冷日文','冷頁'),('暖英文','英文'),('暖日文','日文'),('長頁','長頁')]:
  line=next(l for l in table.splitlines() if l.startswith('|'+label+'|'))
  a,b,c=map(int,line.split('|')[3].split('／'))
  out.update({lang+'首段':a,lang+'後續':b,lang+'全文':c})
 assert out['英文首段']==289 and out['日文後續']==1173 and out['長頁全文']==7805
 return out
def loadrow(key):
 d=read(X/'runs'/(key+'-load.json'))
 a=d['during'];b=d['before'][-5:]
 return [len(b),max(x[1] for x in b),min(x[9]for x in b),len(a),med([x[1]for x in a]),max(x[1]for x in a),max(x[2]for x in a),max(x[3]for x in a),max(x[4]for x in a)/1024 if d['arm']!='sak'else None,a[-1][-1]-b[-1][-1],min(x[5]for x in a)]
def benchmark(st):
 roles=list(NAMES);chosen=st.fixed()['primary']
 cols=formal.columns()
 trials=[['輪','順序','版本','測次']+cols]
 periods=[['輪','版本','測次','頁','完成','總數','保留原文','單獨譯行','未顯示','裁切','重複','還原差異','水平溢出','最慢位置','耗時']]
 traces=[['測次','頁','位置','原文','最後譯文','時間 ms','原文保留','譯行數','裁切數','曾暫譯','與 DOM 一致','上下間隙','譯文範圍','原文初始範圍']]
 idle=[['測次','任務','耗時 ms','選前','完成','結束','回復原狀']]
 machine=[['測次','版本','起跑取樣數','起跑 CPU 峰值%','起跑最低可用%','執行取樣數','CPU 中位數%','CPU 峰值%','壓力峰值','競爭程序','桌面程序群組 RSS 峰值 MiB','換出增加 MiB','內碟最低可用 MiB','開始供電','結束供電']]
 slow=[['測次','頁','位置','上個位置完成 ms','本段完成 ms','間隔 ms','原文','譯文']]
 times={r:[]for r in roles};rss=collections.defaultdict(list);cold={};util=[];bykey={};texts={}
 for rec,r in st.outputs('speed'):
  who,key=rec['role'],rec['label'];alias=NAMES[who]
  fixture_check(r,'speed')
  assert not valid_load(read(X/'runs'/(key+'-load.json')))
  values=formal.values(key)
  times[who].append(values)
  trials.append([rec['slot'],rec['seq'],alias,key]+values)
  info=loadrow(key);machine.append([key,alias]+info+read(X/'runs'/(key+'-load.json'))['power']);rss[who].append(info[8])
  cold[key]=stages.stages(key)
  if who not in ('sak','web'):util.extend(stages.timeline(key))
  if who=='web':
   b=r['pilot'];cold[key]['瀏覽器引擎首次載入']=b['ready']-b['started']
  bykey[key]=who;texts[key]={}
  for p in r['pages'][:6]:
   m=p['metrics'];rr=p['rows']
   periods.append([rec['slot'],alias,key,p['name'],m['coverage'],m['total'],sum(x['source']==x['orig'] for x in rr),sum(x['lines']==1 for x in rr),sum(not x['value'] for x in rr),sum(bool(x['clipped'])for x in rr),sum(x['lines']>1 for x in rr),len(p['diff']),p['overflow'][0]-p['overflow'][1],max(rr,key=lambda x:x['ms'])['k'],m['full']])
   for x in rr:
    slot=(p['name'],str(x['k']),x['orig'])
    assert slot not in texts[key]
    texts[key][slot]=x['value']
    traces.append([key,*slot,x['value'],x['ms'],x['orig']==x['source'],x['lines'],len(x['clipped']),any(v.endswith('…')for t,v in x['trace']),x['verbatim'].strip()==x['value'].strip(),x['gap'],x['line'],x['initial']])
   order=sorted(rr,key=lambda x:x['ms'])
   if len(order)>1:
    gap,j=max((order[j]['ms']-order[j-1]['ms'],j)for j in range(1,len(order)))
    x=order[j]
    slow.append([key,p['name'],x['k'],order[j-1]['ms'],x['ms'],gap,x['orig'],x['value']])
  for p in r['pages'][6:]:idle.append([key,p['name'],p['ms'],p['before'],p['html'],p.get('restored'),p['before']==p.get('restored')])
 assert all(len(values)==4 for values in times.values())
 historical={row[0]:[float(v)if v else None for v in row[1:3]]for row in lines(R/'正式中位數.tsv')[1:]}
 first=history5()
 table=[['毫秒','第五輪低負載三輪','第六輪時重跑的第五輪','原第六輪']+[NAMES[k]for k in roles]+['主測減同機第七輪','主測減 Sakutto','主測減第五輪低負載','主測減第六輪時重跑的第五輪','主測減原第六輪','主測最慢','主測最快']]
 for j,col in enumerate(cols):
  a={k:med([v[j]for v in data])for k,data in times.items()}
  same=a['v7'];sak=a['sak'];x=a[chosen]
  table.append([col,first.get(col),*historical[col],*a.values(),delta(x,same),delta(x,sak),delta(x,first.get(col)),*[delta(x,y)for y in historical[col]],max(v[j]for v in times[chosen]),min(v[j]for v in times[chosen])])
 slots=list(next(iter(texts.values())))
 assert all(set(t)==set(slots)for t in texts.values())
 stable=[['頁','位置','原文',*texts.keys(),*[NAMES[k]+'不同輸出數'for k in roles],'桌面和瀏覽器同輪差異次數']]
 different=collections.Counter()
 mismatches=0
 for slot in slots:
  groups={k:[t[slot]for key,t in texts.items()if bykey[key]==k]for k in roles}
  diff=[len(set(g))for g in groups.values()]
  count=sum(a!=b for a,b in zip(groups['f16'],groups['web']))
  for k,i in zip(roles,diff):different[k]+=i>1
  mismatches+=count
  stable.append([*slot,*[v[slot]for v in texts.values()],*diff,count])
 footprint=[['版本','四輪取樣 RSS 峰值中位數 MiB','最低','最高','各輪有差異位置數','位置總數']]
 for who in roles:
  footprint.append([NAMES[who],med(rss[who]),min(rss[who])if who!='sak'else None,max(rss[who])if who!='sak'else None,different[who],len(slots)])
 cc=list(dict.fromkeys(k for row in cold.values()for k in row))
 stages_raw=[['版本','測次']+cc]+[[NAMES[bykey[key]],key]+[v.get(c)for c in cc]for key,v in cold.items()]
 stages_med=[['階段 ms']+[NAMES[k]for k in roles]]+[[c,*[med([v.get(c)for key,v in cold.items()if bykey[key]==k])for k in roles]]for c in cc]
 pairs=[['測次','頁','整頁','首段','後續','標題尾段','原生請求','群組請求','帶前文','完成數','解碼步數','多路步數','多路占比%','獨立核對','解碼時間聯集','其餘時間']]+util
 out=st.P/'測速'
 for file,data in [('逐趟',trials),('中位數',table),('逐段時間',traces),('長頁與覆蓋',periods),('選取',idle),('負載',machine),('慢例',slow),('穩定度',stable),('記憶體',footprint),('冷啟動',stages_raw),('冷啟動中位數',stages_med),('解碼與前文',pairs)]:
  tsv(out/(file+'.tsv'),data)
 save(out/'封存順序.json',read(st.S/'speed.json'))
 print('Desktop vs browser output differences',mismatches,'of',4*len(slots),flush=True)
def attempts(st):
 rows=[['測次','版本','有效','干擾或原因','起跑CPU峰值%','執行CPU峰值%','執行壓力','其他推論','長頁完成','長頁總數','長頁時間','紀錄 SHA256']]
 for f in sorted(st.S.glob('*-*-*-*.json')):
  rec=read(f);k=rec['label']
  info=read(X/'runs'/(k+'-load.json'));p=info['before'][-5:];a=info['during']
  out=X/'runs'/(k+'.json');r=read(out)if out.exists()else{}
  m=next((v.get('metrics',{})for v in r.get('pages',[])if v['name']=='long'),{})
  rows.append([k,NAMES[rec['role']],rec['accepted'],rec['reason'],max(v[1]for v in p),*[max((v[j]for v in a),default=None)for j in (1,2,3)],m.get('coverage'),m.get('total'),m.get('full'),rec['sha']])
 tsv(st.P/'全部測次.tsv',rows)
def context(st):
 assert (st.P/'解盲.json').exists()
 from prompt_audit import verify
 rows=[['版本','段','來源','傳入原生端','對應先前段號','是否同組','是否含詞庫','完稿 ms','譯行','間隙','原文保留','譯文範圍','解碼端確認前文','實際通道','解碼端詞條數','輸入詞元數','實際參照片段 SHA256']]
 for rec,r in st.outputs('blind'):
  messages=r.get('headingAudit',{}).get('rows',[])
  active=verify(rec['label']) if rec['role'] not in ('web','sak')else []
  for p in r['pages']:
   previous={}
   for x in p['rows'][1:]:
    hits=[v for v in messages if v['textHash']==digest(x['orig'])]
    hint=next((v['headingHash']for v in hits if v['headingHash']),None)
    encoded=[q for q in active if q['source']==digest(x['orig'])]
    audited=next((q for q in encoded if q['context']),encoded[0] if encoded else None)
    assert not audited or not audited['context']or audited['context']==hint
    rows.append([NAMES[rec['role']],x['k'],x['orig'],bool(hint)if hits else '',previous.get(hint,'節錄或主題' if hint else ''),any(v['group']for v in hits)if hits else '',any(v['terms']for v in hits)if hits else '',x['ms'],x['lines'],x['gap'],x['source']==x['orig'],x['line']])
    rows[-1].extend([bool(audited['context']),audited['lane'],audited['terms'],audited['tokens'],audited['context']] if audited else ['未對應'if active else '',None,None,None,None])
    previous[digest(x['orig'])]=x['k']
 tsv(st.P/'逐段前文與位置.tsv',rows)
if __name__=='__main__':
 st=Study(sys.argv[1])
 for cmd in sys.argv[2:]:{'speed':benchmark,'attempts':attempts,'context':context}[cmd](st)
