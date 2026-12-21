"""A local snapshot from completed trials. Does not access browser profiles."""
from stats import *
from datetime import datetime
import itertools
lines=['# 語境四各次紀錄','', '按原凍結的輪替順序列出已完成部分。欄位單位為毫秒，外部程序是每五秒取樣出現次數。最終判斷以[主報告](../語境四結果.md)為準。','', '|輪次|版本|測試開始|CPU 中位 / 最高|外部程序取樣|冷頁首段|英文首段 / 整頁|日文首段 / 整頁|長頁首段 / 首屏 / 整頁|長頁覆蓋|還原差異|','|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|']
seq=read(clock/'order.json')
for n in range(3):
 for arm in seq[n:]+seq[:n]:
  f=clock/f'{n+1}-{arm}.json'
  if not f.exists():continue
  r=read(f)
  if len(r['pages'])!=6:continue
  m=[x['metrics']for x in r['pages']]
  cpus=[z[1]for z in r['activity']]
  parts=[n+1,{'contrast':'語境三','candidate':'語境四','sak':'Sakutto'}[arm],datetime.fromtimestamp(r['clock']/1000).strftime('%m/%d %H:%M:%S'),str(median(cpus))+' / '+str(max(cpus)),sum(x[2]>0 for x in r['activity']),m[0]['first']]
  for i in (1,2,3):
   parts.append(' / '.join(str(m[i][k])for k in (['first','screen','full']if i==3 else ['first','full'])))
  parts.extend([str(m[3]['coverage'])+'/'+str(m[3]['total']),sum(len(z['diff'])for z in r['pages'])])
  lines.append('|'+('|'.join(map(str,parts)))+'|')
lines+=['','CPU 為 macOS 行程使用率加總，10 個邏輯核心理論上限為 1000%。包含測試本身，不能據此把運算時間歸給特定其他程式。未進行任何時間校正。','']
(R/'出場與負載.md').write_text('\n'.join(lines))
