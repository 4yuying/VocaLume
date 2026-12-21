"""Compute the final interleaved measurements from DOM traces. No duration trimming."""
from pathlib import Path
import os,json,sys,statistics
from statistics import median
os.chdir(Path(__file__).resolve().parents[1])
def read(n):return json.loads(Path('validation/'+n+'.json').read_text())
def page(d,n):return next(p for p in d['pages'] if p['name']==n)
def get(d,key):
 n,_,metric=key.partition('.')
 p=page(d,n)
 if metric:
  assert p['metrics']['total']==p['metrics']['coverage'] and not p['diff']
  if metric=='partial':
   first=next(r for r in p['rows'] if r['prose'] and r['visible'])
   return p['metrics']['preview'] if (p['metrics']['preview'] or 1e9)<first['ms'] else None
  return p['metrics'][metric]
 assert p['before']==p['restored'] and p['html']!=p['before']
 return p['ms']
numbers=sys.argv[1:]
assert numbers
direct=True
sets=[[read(k+i) for i in numbers] for k in 'S'+os.environ.get('TARGET','V')]
lines=['# 交錯測速逐輪明細','','時間單位為毫秒。斜線前為中位數，斜線後為最大值。差額採 VocaLume 中位數減 Sakutto 中位數，正數表示 VocaLume 較慢。暫譯須早於完稿且至少有四個漢字。若某輪直接完成則記為 —，不把完稿計作預覽。','','|項目|Sakutto 各輪|VocaLume 各輪|Sakutto 中位 / 慢例|VocaLume 中位 / 慢例|差額|','|---|---|---|---:|---:|---:|']
rows={}
def add(key,title):
 a,b=[[get(d,key) for d in group] for group in sets]
 samples=['、'.join('—' if v is None else str(v) for v in vals) for vals in [a,b]]
 summaries=[f'{median(x):g} / {max(x)}' if None not in x else '—' for x in [a,b]]
 delta='—' if None in a+b else f'{median(b)-median(a):+g}'
 rows[key]=[title,*summaries,delta]
 lines.append('| '+' | '.join([title,*samples,*summaries,delta])+' |')
for doc,label in [('cold','程序冷啟動日文'),('en','暖機英文'),('ja','暖機日文'),('long','暖機長文')]:
 for k,t in [('partial','首段暫譯'),('first','首段完整'),('screen','初始首屏'),('body','全部正文'),('full','整頁')]:add(doc+'.'+k,label+' · '+t)
for key,label in [('enCache.full','英文快取'),('jaCache.full','日文快取'),('selection','原位選取'),('busy','另一分頁翻譯中的選取')]:add(key,label)
lines+=['','## 同機負載','','每 5 秒取樣一次。負載為 macOS 一分鐘 load average。衝突欄檢查已知的其他語音、模型和虛擬機程序，其他應用程式即使閒置也可能被計入，無法排除全部系統活動。S4 於啟動 Chromium 之前曾暫停等候，JSON 內程序時間含等待，全部頁面數值從送出指令開始。','','|檔案|啟動負載|最高取樣|衝突次數 / 總取樣|長文引擎|','|---|---:|---:|---:|---|']
for i in numbers:
 for k in 'S'+os.environ.get('TARGET','V'):
  name=k+i
  d=read(name)
  load=d['pressure']
  assert not d.get('error') and not d['errors']
  if direct and k!='S':
   engine=[s for _,s in d['phases'] if 'Model loaded' in s or 'unavailable' in s]
   assert len(engine)==1 and 'decoder=direct' in engine[0]
  lines.append(f"| [{name}]({name}.json) | {d['load'][0]:.1f} | {max(p[1] for p in load):.1f} | {sum(bool(p[2]) for p in load)} / {len(load)} | "+('WebGPU' if k=='S' else 'Metal direct' if direct else 'Metal')+' |')
if direct:
 lines[0]='# 原生直連交錯測速'
 for j in sets[1]:
  assert j.get('native')and 'org.jtl.companion'in j['native']['started']and not j['requests']
 for ds in zip(*sets):
  for slot in [0,1,2,3,4,7]:
   sources=lambda d:[(r['k'],r['orig'],r['visible'])for r in d['pages'][slot]['rows']]
   assert sources(ds[0])==sources(ds[1]),slot
  assert ds[0]['ua']==ds[1]['ua']
  assert not any(j.get('error')or j['errors']for j in ds)
 lines.append('')
 lines.append('使用全新外接測試目錄及真正的 Chromium 原生訊息主機，沒有改寫 connectNative。頁面命令起算。冷機包含模型載入和首次原生主機連線，兩邊均不包含應用程式視窗或瀏覽器的開啟過程，不清作業系統檔案快取。相同標記、原文與初始可見性逐項核對。')
 lines[2]='輪次依序為 '+'、'.join(numbers)+'。'+lines[2]
 if '11' in numbers:lines[2]+=' 第 11 組與直播端封裝重疊，V11 有其他測試程序命中，保留該輪原值。'
 lines=[x.replace('S4 於啟動 Chromium 之前曾暫停等候，JSON 內程序時間含等待，','') for x in lines]
Path('validation/原生直連-'+os.environ.get('TARGET','V')+'-'+'-'.join(numbers)+'.md').write_text('\n'.join(lines)+'\n')
for key,row in rows.items():print('| '+' | '.join(row)+' |')
