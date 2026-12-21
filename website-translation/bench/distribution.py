"""Estimate serial service and backlog from real native port observations, without synthetic token timings."""
import csv, json, sys, statistics, os
from pathlib import Path
from statistics import median
os.chdir(Path(__file__).resolve().parents[1])
def pct(nums):
 s=sorted(nums)
 return f"{median(s):g} / {s[(len(s)*95+99)//100-1]} / {s[-1]}"
lines=['# 長文原生請求與逐段等待','','單位為毫秒。轉接埠的送出和回覆以長頁命令為起點。Direct 只有一條推論序列，使用前一筆的最終回覆作為分界。估計排隊為前一筆回覆減本筆送出，低於零時取零。服務時間從本筆送出與前一筆回覆之中較晚者起算，到本筆最終回覆為止，包含桌面排程、推論、解碼、驗證和管線，不能當成純 GPU 時間。顯示差為對應 DOM 完稿減最終回覆。首個部分回覆僅見於有通知的要求。','',
 '同文共用一筆要求，故保留該筆對應的所有標記，取最後一個顯示時間。另有未標記的刊名。正文分類依原頁標記，與是否可見分開。下列三個數字依序為中位數、第 95 百分位（向上取整）及最慢一筆。','',
 '|輪次|分組|請求|排隊|服務|服務合計|顯示差|','|---|---|---:|---:|---:|---:|---:|']
details=[]
for case in sys.argv[1:]:
 d=json.load(open('validation/'+case+'.json'))
 assert len([s for _,s in d['phases'] if 'Model loaded' in s])==1 and any('decoder=direct' in s for _,s in d['phases'])
 p=next(p for p in d['pages'] if p['name']=='long')
 m=p['metrics'];assert m['coverage']==m['total']==44 and not p['diff']
 start=p['start']-d['clock'];end=start+m['full']
 calls=[r for r in d['requests'] if r['op']=='translate' and start<=r['at']<=end]
 assert len(calls)==len({r['text'] for r in calls})==42
 reply={e['id']:e for e in d['events'] if e['event']=='reply'}
 assert [reply[r['id']]['at'] for r in calls]==sorted(reply[r['id']]['at'] for r in calls)
 last=start;free=0;rows=[]
 for index,r in enumerate(calls,1):
  event=reply[r['id']]
  assert event['ok']
  ids=[v for v in p['rows'] if v['orig']==r['text']]
  assert all(v['ms'] is not None for v in ids)
  first=next((e['at']-start for e in d['events'] if e['event']=='text-preview' and e['id']==r['id']),None)
  free+=max(0,r['at']-last)
  queue=max(0,last-r['at']);service=event['at']-max(last,r['at'])
  when=max((v['ms'] for v in ids),default=None)
  group='正文' if any(v['prose'] for v in ids) else '其餘'
  visible=any(v['visible'] for v in ids)
  rows.append([index,r['id'],'、'.join(v['k'] for v in ids) or '刊名',group,visible,len(r['text']),len(event['text']),r['at']-start,first,event['at']-start,when,queue,service,None if when is None else when-event['at']+start,r['text'],event['text']])
  last=event['at']
 free+=end-last
 assert sum(r[12] for r in rows)+free==m['full']
 assert len({k for r in rows for k in r[2].split('、') if k!='刊名'})==44
 for group,items in [('全部',rows),('正文',[r for r in rows if r[3]=='正文']),('其餘',[r for r in rows if r[3]=='其餘']),('原始首屏',[r for r in rows if r[4]])]:
  lines.append('| '+' | '.join(map(str,[case,group,len(items),pct([r[11] for r in items]),pct([r[12] for r in items]),sum(r[12] for r in items),pct([r[13] for r in items if r[13] is not None])]))+' |')
 with open('validation/'+case+'-port.tsv','w',newline='') as f:
  w=csv.writer(f,delimiter='\t',lineterminator='\n')
  w.writerow(['發送序','原生 ID','對應標記','類型','首屏','原文字數','回覆字數','送出','首個部分回覆','完整回覆','DOM 完稿','估計排隊','估計服務','顯示差','原文','原生譯文'])
  w.writerows(rows)
 lastVisible=max((r for r in rows if r[4]),key=lambda r:r[10])
 details.extend([f"- [{case} 逐段明細]({case}-port.tsv) 首段完整 {m['first']}，原始首屏 {m['screen']}，整頁 {m['full']}。最後可見項為 {lastVisible[2]}，第 {lastVisible[0]} 筆送出，排隊 {lastVisible[11]}、服務 {lastVisible[12]}、顯示差 {lastVisible[13]}。無請求在途共 {free}，含命令後的首次發送與回覆尾端。"])
lines+=['',*details,'','排隊期間已有另一段正在處理，不能再從整頁時間中扣除這些區間。估計服務的長尾也可能受系統排程影響。量測沒有改動 App 或對原生程序插入計時。Sakutto 沒有這條原生埠，因此直接使用雙方可比的 DOM 完稿時間做速度判定。','']
Path('validation/原生等待.md').write_text('\n'.join(lines))
print('\n'.join(lines[7:]))
