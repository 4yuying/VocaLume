"""Join local transmission and decoder timestamps by exact, unique digests only.
Elapsed time includes IPC and scheduling, and can overlap other work.
"""
import hashlib,sys
from collections import defaultdict
from pathlib import Path
from statistics import median
from paired import put
from checks import read,table
headers=['版本','測次','頁面','位置','長度','是否分組','送出順序','入模順序','送出 ms','收到 ms','等待 ms','首詞前 ms','入模至完成 ms','最後顯示 ms','被後送者超前','請求','路']
summary=['版本','測次','頁面','傳送數','解碼數','唯一配對','等待中位 ms','等待最多 ms','超過 250 ms','超過 1000 ms','最多後來先到數','等待最長的位置']
def analyse(folder,k,tag):
 r=read(folder/(k+'.json'))
 stamps=defaultdict(dict)
 for t,event,i,*_ in table(folder/(k+'-native.tsv')):stamps[i][event]=int(t)/1000
 jobs=table(folder/(k+'-prompt.tsv'))
 assert all('receive'in stamps[i] for i,*_ in jobs)
 details=[];pages=[]
 for page in r['pages'][:6]:
  start=page['start'];end=start+page['metrics']['full']
  dom=defaultdict(list);sent=defaultdict(list);received=defaultdict(list)
  for i,v in enumerate(page['rows'],1):
   key=hashlib.sha256(v['orig'].encode()).hexdigest()
   dom[key].append((i,v['ms'],len(v['orig'])))
  wire=[w for w in r['headingAudit']['rows']if start<=w['at']<=end]
  for j,w in enumerate(wire,1):
   sent[w['textHash'],w['headingHash'] or '-'].append((j,w))
  work=[(i,lane,s,c)for i,lane,_,s,c,_ in jobs if i not in ('0','1')
        and 'done'in stamps[i]and start-3<=stamps[i]['receive']<=end+4]
  for j,(i,lane,s,c)in enumerate(work,1):received[s,c].append((j,i,lane))
  matched=[]
  for pair,wireinfo in sent.items():
   if len(wireinfo)!=1 or len(received.get(pair,[]))!=1 or not dom.get(pair[0]):continue
   (a,w),=wireinfo
   (b,i,lane),=received[pair]
   tm=stamps[i];entry=tm['receive']
   wait=entry-w['at']
   assert -5<=wait<=end-start+5
   rows=dom[pair[0]]
   matched.append([tag,k,page['name'],','.join(str(x[0])for x in rows),rows[0][2],int(bool(w['group'])),a,b,
    w['at']-start,round(entry-start,3),round(wait,3),round(tm['first']-entry,3)if 'first'in tm else None,
    round(tm['done']-entry,3),max(v[1]for v in rows),0,i,lane])
  if matched:
   for v in matched:v[14]=sum(v[6]<u[6]and v[7]>u[7]for u in matched)
   times=[v[10]for v in matched]
   stats=[round(median(times),3),max(times),sum(t>250 for t in times),sum(t>1000 for t in times),max(v[14]for v in matched),max(matched,key=lambda v:v[10])[3]]
   details+=matched
  else:stats=['']*6
  pages.append([tag,k,page['name'],len(wire),len(work),len(matched),*stats])
 return details,pages
def result(p):
 rows=[headers];totals=[summary]
 for line in table(p/'測速/逐趟.tsv')[1:]:
  tag,k=line[2:4]
  if 'Sakutto'in tag:continue
  d,v=analyse(p/'原始觀測',k,tag)
  assert d
  rows+=d;totals+=v
 assert len(totals)==1+12*6
 put(p/'比較/送出與入模.tsv',rows);put(p/'比較/送出與入模統計.tsv',totals)
 print(len(rows)-1,'unique wire/decoder matches')
if __name__=='__main__':result(Path(sys.argv[1]))
