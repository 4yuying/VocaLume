"""Check every DOM id, not just the number of render events."""
from stats import *
import hashlib,itertools
assert (R/'評分封存.txt').exists()
before=read(R/'凍結.json');assert before['model']=='70891ec70dc7ab4205745a38307867c2881b99239f20327927633abfe4bc9ec6'
assert sha(W/'sak.zip')=='e6f6a093efc35aba6ee12eb6f4df0faa0dc508c83999f3a52581f46aeddc37ae'
out=[['測試','版本','頁','正文數','總數','原文顯示改變','改變且對應該元素譯文','原文顯示改變編號','還原HTML差異','裁切','重複','四字早於完稿','原文序列指紋']]
fingerprints={}
for run,tag in [('盲測原始','盲評'),('交錯原始','交錯'),('第三輪補測原始','補測')]:
 for f in sorted((R/run).glob('*.json')):
  r=read(f)
  if not isinstance(r,dict)or 'pages'not in r:continue
  for i,z in enumerate(r['pages']):
   rows=z['rows'];m=z['metrics']
   assert len(rows)==len({a['k']for a in rows})==m['coverage']==m['total']
   assert not z['diff']and all(a['verbatim']and not a['clipped']and a['lines']<=1 for a in rows)
   diff=[w for w in rows if w['source']!=w['orig']]
   assert all(r['kind']=='sak' and w['source']==w['verbatim'] for w in diff)
   ids=[(v['k'],v['orig'])for v in rows]
   h=hashlib.sha256(json.dumps(ids,ensure_ascii=False).encode()).hexdigest()
   key=(tag=='盲評',i)
   assert fingerprints.setdefault(key,h)==h
   out.append([tag,f.stem,z['name'],sum(v['prose']for v in rows),len(rows),len(diff),sum(w['source']==w['verbatim']for w in diff),','.join(w['k']for w in diff),len(z['diff']),sum(bool(v['clipped'])for v in rows),sum(v['lines']>1 for v in rows),int(m.get('preview') is not None and m['preview']<m['first']),h])
put('版位核對.tsv',out)
for label in ['盲評','交錯','補測']:
 rows=[x for x in out if x[0]==label]
 print(label,len(rows),sum(z[4]for z in rows),sum(z[5]for z in rows))
print('HTML proof probe',next(x[7]for x in out if x[2]=='long'and x[7]))
