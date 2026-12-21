"""Reconcile initial screen geometry with dispatch, first change and final DOM order."""
import json,sys,os
from pathlib import Path
os.chdir(Path(__file__).resolve().parents[1])
pages=['# 原始首屏順序','','本表按每個原始標記的完成時間排列，原始座標是翻譯前 CSS px。首屏採框底大於 0、框頂小於 790 的 23 個元素。V 組送出指轉接埠接到文字的順序，結果含排隊。S 組無原生埠，未插入其引擎，改記 DOM 首次有輸出的順序。相同原文共用一次要求。星號為起初不在視窗但先完成的標記。']
for key in sys.argv[1:]:
 d=json.load(open('validation/'+key+'.json'))
 p=next(p for p in d['pages'] if p['name']=='long')
 start=p['start']-d['clock']
 reqs=[r for r in d['requests'] if r['op']=='translate' and start<=r['at']<=start+p['metrics']['full']]
 requests={r['text']:(i+1,r['at']-start) for i,r in enumerate(reqs)}
 rows=sorted(p['rows'],key=lambda r:r['ms'])
 first=sorted(rows,key=lambda r:r['trace'][0][0])
 extras=[r['k'] for r in rows if r['ms']<=p['metrics']['screen'] and not r['visible']]
 print(key,p['metrics']['first'],p['metrics']['screen'],p['metrics']['full'],extras)
 pages+=['','## '+key,'','|標記|原始 y|送出序|送出 ms|首變序|首變 ms|完成序|完整 ms|','|---|---:|---:|---:|---:|---:|---:|---:|']
 for i,r in enumerate(rows):
  if r['ms']>p['metrics']['screen']:continue
  dispatch=requests.get(r['orig'],('—','—'))
  pages.append('| '+' | '.join(map(str,[r['k']+('' if r['visible'] else ' ※'),r['initial'][1],*dispatch,first.index(r)+1,r['trace'][0][0],i+1,r['ms']]))+' |')
Path('validation/首屏排程.md').write_text('\n'.join(pages)+'\n')
