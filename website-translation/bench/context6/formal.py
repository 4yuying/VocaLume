"""Aggregate all speed attempts and verify final DOM against each original position."""
from stages import *
from trial import ROLE,mapping,S,check_questions,check_frozen
import collections

def checks(r,key):
 pages=r['pages'];assert len(pages)==8
 for p in pages[:6]:
  m=p['metrics'];assert m['coverage']==m['total']==len(p['rows'])
  assert not p['diff'] and m['first']<=m['full']
  for row in p['rows']:
   assert row['orig'] and row['value'].strip() and not row['clipped'] and row['lines']<=1 and row['ms'] is not None,(key,row['k'])
   assert not row['value'].strip().endswith('…'),(key,row['k'])
   if r['kind']=='vl':
    assert row['orig']==row['source'],(key,row['k'],row['orig'],row['source'])
  if p['name']=='long':
   assert len(p['rows'])==44 and len(set(str(x['k'])for x in p['rows']))==44
 for p in pages[6:]:
  assert p['ms'] is not None and (r['kind']!='vl' or (p['html']!=p['before'] and p['html']!=p['restored']))
 return True
def columns():
 return ['設定檔準備','App啟動','瀏覽器啟動','啟動至首段完稿','冷頁首段','冷頁首屏','冷頁全文']+[
    lng+item for lng in ['英文','日文','長頁']for item in ['首段','首屏','後續','正文','全文']]+['暖頁全文','快取','選取','忙碌選取']
def values(tag):
 r=read(B/'runs'/(tag+'.json'));p=r['pages'];s=stages(tag)
 vals=[s['設定檔驗證'],s['App啟動'],s['瀏覽器啟動'],s['程序開始到首段'],p[0]['metrics']['first'],p[0]['metrics']['screen'],p[0]['metrics']['full']]
 for a in p[1:4]:
  m=a['metrics']
  vals.extend([m['first'],m['screen'],m['full']-m['first'],m['body'],m['full']])
 vals.extend([p[4]['metrics']['full'],p[5]['metrics']['full'],p[6]['ms'],p[7]['ms']])
 assert len(columns())==len(vals)
 return vals
def summary(plan,label='正式'):
 cols=columns()
 detail=[['輪','順序','對照','測次']+cols]
 cov=[['輪','測次','頁','完成','總數','原文仍在','單獨譯行','未顯示','裁切','多重譯行','還原差異','指令後至最後譯文 ms','最慢位置']]
 pageout=[['測次','頁','位置','原文','最終文字','顯示 ms','原文保留','譯行數','裁切數','曾暫譯','完稿與 DOM 一致']]
 interactive=[['測次','工作','時間 ms','選前','完成','點擊之後','原樣還原']]
 memory=[['測次','啟動前樣本','起跑五次CPU峰值%','執行樣本','執行CPU中位數%','執行CPU峰值%','壓力峰值','競爭程序峰值','App行程群組RSS峰值 MiB','內碟起跑 MiB','起跑可用交換 MiB']]
 slow=[['測次','頁','位置','最先到齊 ms','此位置完成 ms','與前一完成間隔 ms','原文','譯文']]
 allval={n:[]for n in ROLE};idx_by_key={};byengine={}
 for i,(num,arm,key) in enumerate(plan):
  r=read(B/'runs'/(key+'.json'));checks(r,key)
  obs=values(key);allval[arm].append(obs);detail.append([num,1+i%3,mapping[arm],key]+obs)
  b=read(B/'runs'/(key+'-load.json'));v=b['before'];a=b['during']
  start=v[-5:];assert len(start)==5 and all(x[1]<430 and x[2]==1 and x[3]==0 for x in start)
  assert all(x[2]==1 and x[3]==0 for x in a)
  memory.append([key,len(v),max(x[1] for x in start),len(a),stats.median(x[1]for x in a),max(x[1]for x in a),max(x[2]for x in a),max(x[3]for x in a),round(max(x[4]for x in a)/1024,1) if arm!='sak'else '',start[-1][5],start[-1][8]])
  byengine[key]=arm
  idx_by_key[key]={}
  for p in r['pages'][:6]:
   m=p['metrics'];rr=p['rows']
   cov.append([num,key,p['name'],m['coverage'],m['total'],sum(x['source']==x['orig'] for x in rr),sum(x['lines']==1 for x in rr),sum(not x['value'] for x in rr),sum(bool(x['clipped']) for x in rr),sum(x['lines']>1 for x in rr),len(p['diff']),m['full'],max(rr,key=lambda x:x['ms'])['k']])
   for x in rr:
    slot=(p['name'],str(x['k']),x['orig'])
    assert slot not in idx_by_key[key]
    idx_by_key[key][slot]=x['value']
    pageout.append([key,*slot,x['value'],x['ms'],x['orig']==x['source'],x['lines'],len(x['clipped']),any(v.endswith('…') for t,v in x['trace']),x['verbatim'].strip()==x['value'].strip()])
   ordered=sorted(rr,key=lambda x:x['ms'])
   if len(ordered)>1:
    gap,j=max((ordered[j]['ms']-ordered[j-1]['ms'],j)for j in range(1,len(ordered)))
    v=ordered[j]
    slow.append([key,p['name'],v['k'],ordered[0]['ms'],v['ms'],gap,v['orig'],v['value']])
  for p in r['pages'][6:]:
   interactive.append([key,p['name'],p['ms'],p['before'],p['html'],p.get('restored'),p['before']==p.get('restored')])
 assert all(len(vs)==3 for vs in allval.values())
 med=[['項目 ms',*[mapping[x] for x in ROLE],'第六輪減第五輪','第六輪減 Sakutto','第六輪最慢','第六輪最快']]
 for i,name in enumerate(cols):
  a,b,c=[stats.median(x[i] for x in allval[arm]) if all(x[i]!=None for x in allval[arm]) else None for arm in ROLE]
  med.append([name,a,b,c,b-a if a!=None and b!=None else None,b-c if c!=None and b!=None else None,max(x[i]for x in allval['candidate']),min(x[i]for x in allval['candidate'])])
 slots=list(next(iter(idx_by_key.values())))
 assert all(set(block)==set(slots)for block in idx_by_key.values())
 reference=[['頁','位置','原文']+list(idx_by_key)+[mapping[a]+'不同輸出數'for a in ROLE]]
 for slot in slots:
  reference.append([*slot,*[x[slot]for x in idx_by_key.values()],*[len(set(x[slot]for k,x in idx_by_key.items()if byengine[k]==role)) for role in ROLE]])
 for name,rows in [('逐趟',detail),('中位數',med),('頁面覆蓋',cov),('逐段時間',pageout),('慢例',slow),('負載',memory),('選取',interactive),('穩定性',reference)]:
  tsv(R/(label+name+'.tsv'),rows)
 stage_tables([v[-1] for v in plan if v[1]!='sak'],label)
def interference():
 rows=[['測次','是否完整','判定','起跑CPU最高','執行CPU最高','壓力峰值','其他推論程序最高','英後續','日後續','長頁全文']]
 for f in sorted((B/'runs').glob('speed-*-load.json'),key=lambda p:p.stat().st_mtime):
  tag=f.name[:-10];done=S/(tag+'-ok.json')
  load=read(f);a=load['during'];v=load['before'][-5:]
  val=observations(tag) if done.exists()else {}
  rows.append([tag,done.exists(),('納入' if read(done)['ok']else '有干擾，保留並補跑') if done.exists()else '未完整',max(x[1]for x in v),max(x[1]for x in a),max(x[2]for x in a),max(x[3]for x in a),*[val.get(field,'')for field in ['英後續','日後續','長頁全文']]])
 tsv(R/'干擾與補測.tsv',rows)
if __name__=='__main__':
 check_frozen(False);check_questions()
 summary(read(S/'speed.json'));interference()
