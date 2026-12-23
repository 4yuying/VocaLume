"""Supplementary: the everyday order, open the panel and then translate. The panel already asks
the desktop App to load the model. Same frozen build C and start gate. Only the test step that
opens popup.html before the first page is new. Reported apart from the formal cold start.
usage: popup10.py ROUNDS"""
import sys,statistics
from pathlib import Path
H=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(H/'context10'))
import trial10
from trial10 import *
import testbed8
from lab7 import duplicate
base=uiharness();out=X/'popup10-harness'
A="   await p.evaluate(observe)\n   const start=Date.now(), job={name:cycle,start}\n"
B="""   if(cycle==='cold'&&process.env.VL_PANEL_MS){
    const panel=await worker.evaluate(()=>chrome.runtime.getURL('popup.html'))
    const opened=Date.now()
    const view=await p.context().newPage();await view.goto(panel)
    await wait(Math.max(0,Number(process.env.VL_PANEL_MS)-(Date.now()-opened)))
    report.panel=Date.now()-opened
    await view.close();await p.bringToFront()
   }
"""+A
if not out.exists():
 duplicate(base,out);s=(out/'suites.mjs').read_text();assert s.count(A)==1;(out/'suites.mjs').write_text(s.replace(A,B))
testbed8.existing.ready=quiet
rec=[['輪','開面板到按翻譯 ms','實際 ms','測次','首段 ms','全文 ms']]
for i in range(1,int(sys.argv[1])+1):
 for ms in ((1000,3000)if i%2 else(3000,1000)):
  key=f'birch-panel-{i}-{ms}'
  if not(X/f'runs/{key}-load.json').exists():
   testbed8.existing.launch(key,'ui-e8-named-c','speed',None,True,False,'f16',{'VL_PANEL_MS':str(ms)},out)
  r=read(X/f'runs/{key}.json');m=r['pages'][0]['metrics'];rec.append([i,ms,r['panel'],key,m['first'],m['full']])
P=D/'validation/語境十/birch/先開面板';P.mkdir(exist_ok=True);tsv(P/'逐趟.tsv',rec)
for r in rec:print(*r)
for ms in (1000,3000):print(ms,statistics.median(r[4]for r in rec[1:]if r[1]==ms))
