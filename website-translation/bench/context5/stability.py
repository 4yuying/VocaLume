from stats import *
changes=[['頁','組別','元素','原文','第一輪','第二輪','第三輪']]
for arm in ('contrast','candidate','sak'):
 trials=[read(clock/f'{i}-{arm}.json')for i in (1,2,3)]
 for idx in range(6):
  pages=[v['pages'][idx]for v in trials]
  for records in zip(*(p['rows']for p in pages)):
   assert len(set(r['orig'] for r in records))==1
   values=[r['verbatim']for r in records]
   assert all(x.strip() for x in values)
   if len(set(values))>1:changes.append([pages[0]['name'],arm,records[0]['k'],records[0]['orig'],*values])
put('重複試驗輸出差異.tsv',changes)
print('不同結果',[(x[0],x[1],x[2])for x in changes[1:]])
