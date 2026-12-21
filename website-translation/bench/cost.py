"""Attribute wall time conservatively. Port residence includes queueing, not pure model execution."""
import os,json,sys,re
from pathlib import Path
from collections import Counter
from statistics import median
os.chdir(Path(__file__).resolve().parents[1])
def calculate(name):
 d=json.load(open('validation/'+name+'.json'))
 p=next(x for x in d['pages'] if x['name']=='long')
 start=p['start']-d['clock'];end=start+p['metrics']['full']
 jobs=[r for r in d['requests'] if r['op']=='translate' and start<=r['at']<end+1]
 events={e['id']:e for e in d['events'] if e['event']=='reply'}
 pending=[r for r in jobs if r['id'] not in events]
 assert not pending
 times=sorted([(r['at'],events[r['id']]['at'],r) for r in jobs])
 last=start;gap=0;gaps=[];record=[];max_pending=0
 for now,t,r in times:
  gap+=max(0,now-last);gaps.append(max(0,now-last));last=max(last,t)
  max_pending=max(max_pending,len([1 for a,b,_ in times if a<=now<b]))
  record.append({'in':now-start,'out':t-start,'id':r['id'],'n':len(r['text']),'source':r['text'],'glossary':len(r.get('youtubeGlossary',[])),'ok':events[r['id']]['ok']})
 gap+=max(0,end-last)
 replies=sorted([t for _,t,_ in times])
 changes=[b-a for a,b in zip([start]+replies,replies)]
 unique=set(r['text'] for r in jobs)
 originals=set(row['orig'] for row in p['rows'])
 missing=[v for v in originals if v not in unique]
 extra=[v for v in unique if v not in originals]
 out={'name':name,'ms':end-start,'withoutOpenRequestMs':gap,'maxBeforeNextMs':max(gaps),'maxConcurrent':max_pending,'requests':len(jobs),'glossaries':sum(1 for r in record if r['glossary']),'failed':sum(1 for r in record if not r['ok']),'duplicated':len(jobs)-len(unique),'matched':len(originals&unique),'modelChars':sum(len(r['text']) for r in jobs),'referenceChars':sum(map(len,originals)),'medianReplyGapMs':median(changes),'maxReplyGapMs':max(changes),'tailAfterLastReply':end-last}
 print(out)
 print('other',len(extra),[v[:40] for v in extra[:4]],'unmatched',len(missing),[v[:39] for v in missing[:2]])
 out['items']=record
 return out
Path('validation/long-cost.json').write_text(json.dumps([calculate(n) for n in sys.argv[1:]],ensure_ascii=False,indent=1))
