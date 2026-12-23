"""Secondary analysis of component boundaries. Infer no timing for opaque operations."""
from pathlib import Path
from collections import Counter,defaultdict
from statistics import median
from checks import read,table
from paired import put
import hashlib,sys,re

def span(jobs):
 total=0;end=0
 for a,b in sorted(jobs):
  total+=max(0,b-max(end,a));end=max(b,end)
 return total
def split(folder,k,tag):
 r=read(folder/(k+'.json'))
 native=table(folder/(k+'-native.tsv'))
 prompts=table(folder/(k+'-prompt.tsv'))
 stages=defaultdict(dict)
 for t,event,i,n,paired,total,checks in native:
  stages[i][event]=int(t)/1000
 ids=[v[2]for v in native if v[1]=='receive']
 assert ids==[row[0]for row in prompts]
 data={i:(lane,int(tokens),src,ctx,int(terms))for i,lane,tokens,src,ctx,terms in prompts}
 wire={(v['textHash'],v['headingHash']) for v in r['headingAudit']['rows']}
 for i,(lane,tokens,src,ctx,terms)in data.items():
  if ctx!='-':assert (src,ctx)in wire
 out=[];details=[]
 for page in r['pages'][:6]:
  t0=page['start'];t1=t0+page['metrics']['full']
  selected=[(i,e)for i,e in stages.items()if 'done'in e and i not in ('0','1')and t0-3<=e['done']<=t1+4]
  own=[(e['receive'],e['done'])for i,e in selected]
  post=t0+page['metrics']['first']
  after=[(max(post,x),min(y,t1))for x,y in own if y>post]
  active=span(after)
  events=sorted([(x,1)for x,y in own]+[(y,-1)for x,y in own])
  peak=now=0
  for t,delta in events:
   now+=delta;peak=max(peak,now)
  assert now==0
  firsts=[e['first']-e['receive']for i,e in selected if 'first'in e]
  receipt=[(v['at']-t0)for v in r['headingAudit']['rows'] if t0<=v['at']<=t1]
  n=len(selected)
  vals=[tag,k,page['name'],len(receipt),n,peak,sum(data[i][1]for i,e in selected),
   sum(data[i][3]!='-'for i,e in selected),sum(data[i][4]>0 for i,e in selected),
   min(receipt)if receipt else None,round(min(x for x,y in own)-t0,2) if own else None,
   round(median(firsts),2)if firsts else None,round(t1-post,2),round(active,2),round(t1-post-active,2)]
  assert vals[-1]>=0
  out.append(vals)
  for i,e in selected:
   lane,tokens,src,ctx,terms=data[i]
   details.append([tag,k,page['name'],i,lane,tokens,ctx!='-',terms,round(e['receive']-t0,3),
    round(e['first']-e['receive'],3)if 'first'in e else None,round(e['done']-e['receive'],3),src,ctx])
 return out,details
def make(p):
 plan=read(p/'測速/封存順序.json')
 folder=p/'原始觀測'
 sums=[['代號','測次','頁面','原生端收到','完成解碼','最多同時序列','總輸入詞元','實際使用前文','有詞條','第一份送達 ms','第一份開始解碼 ms','收到至首詞中位數 ms','首段後 ms','首段後解碼區間聯集 ms','其餘 ms']]
 detail=[['代號','測次','頁面','序號','通道','輸入詞元','有前文','詞條','開始解碼距點擊 ms','收到至首詞 ms','解碼耗時 ms','原文 SHA256','前文 SHA256']]
 pages={};monitor=[['測次','接電','測前樣本','測前等待秒','起跑末次可用%','空閒及檔案支援 MiB','運行取樣','最小可用%','壓力峰值','換出增量 MiB','同時其他推論']]
 for record in plan:
  key,arm=record['label'],record['role']
  a=read(folder/(key+'-load.json'));before=a['before'];d=a['during']
  monitor.append([key,*[v for v in [a['power'][0],len(before),round((before[-1][0]-before[0][0])/1000,2),before[-1][9],
   sum(before[-1][6:8]),len(d),min(x[9]for x in d),max(x[2]for x in d),d[-1][-1]-before[-1][-1],max(x[3]for x in d)]]])
  if arm=='sak':continue
  rows,items=split(folder,key,arm)
  for row in rows:
   pages.setdefault((arm,row[2]),[]).append(row[3:])
  sums+=rows;detail+=items
 rolled=[['代號','頁面']+sums[0][3:]]
 for (tag,page),vals in pages.items():
  assert len(vals)==4
  rolled.append([tag,page]+[round(median(col),2)if None not in col else None for col in zip(*vals)])
 out=p/'比較'
 put(out/'原生解碼.tsv',detail)
 put(out/'解碼逐頁.tsv',sums);put(out/'解碼中位數.tsv',rolled)
 put(out/'啟動前與測程.tsv',monitor)
 print('Captured native timings for',len(detail)-1,'requests,',len(rolled)-1,'combinations')
if __name__=='__main__':
 assert __debug__
 make(Path(sys.argv[1]))
