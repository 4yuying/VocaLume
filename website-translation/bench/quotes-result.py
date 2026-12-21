from pathlib import Path
import json,os,sys
os.chdir(Path(__file__).resolve().parents[1])
doc=['# 引文與姓名回歸','','保留[姓名盲測原分數](姓名盲測結果.md)，這 14 句是已知回歸。另有事先[凍結的 16 句](quotation-regression-before.txt)，包含定義、對白、身分明確的姓名、一般店名、創作者及疊字。16 句在發現引號外框造成漏譯後用來重測，不再稱為未見資料。每段分別讀取瀏覽器最終顯示內容。','']
def read(tag):return json.loads(Path('validation',tag+'.json').read_text())
def rows(tag,n):
 a=read(tag)
 assert not a.get('error')
 assert set(a['network'])=={'https://example.invalid/fixture'}
 return next(p['rows']for p in a['pages']if p['name']==n)
def run(tag):return {p['name']:p['metrics']['coverage']for p in read(tag)['pages']}
tags=['pack9-quotes','trial-quote-pair',*sys.argv[1:]]
for t in tags:
 counts=run(t)
 doc.append(f"- [{t}]({t}.json) 新題完成 {counts['quotes']}/16，姓名舊題完成 {counts['names-ja']+counts['names-en']}/14。")
doc+=['','建置 9 原版的 15/16 完整保留。實驗版在擴充與 App 共用的驗證函式均套用[成對引號修訂](../修訂/增量/建置9-成對引號.patch)，只允許短定義的兩套完整外框在相同字詞上互換。其餘驗證維持。另見[單元測試](quote9-tests.log)。此處評估覆蓋與退步，未把顯示成功算成語意正確。','']
for names,title in ((['quotes'],'16 句擴充案例'),(['names-ja','names-en'],'14 句已評分案例')):
 doc+=['## '+title,'','|序號|原文|'+'|'.join(tags)+'|','|---:|---|'+'---|'*len(tags)]
 i=0
 for name in names:
  groups=[rows(t,name)for t in tags]
  assert len(set(len(g)for g in groups))==1
  for group in zip(*groups):
   i+=1
   assert all(r['source']==r['orig']==group[0]['orig']for r in group)
   assert all(r['value']and not r['value'].endswith('…')and r['lines']==1 for r in group[1:])
   doc+=['|'+str(i)+'|'+group[0]['orig']+'|'+'|'.join(r['value'] or '無譯文' for r in group)+'|']
 doc+=['']
doc+=['## 仍有的問題','','- 新題第 4 句的『きらきら』改以「きらきら」出現，字詞未變，原版未通過驗證。第 7、8 句是對白，照常翻譯。第 9–12 句身分或職務線索明確，顯示中性姓名。','- 新題第 14 句中，資料的接收人應是吉川，中文容易讀成吉川是交付人。第 15 句是影片創作者，按原規則保留敬稱。','- 舊題第 12 句的詞義解釋已正常顯示。第 1–6 句欠缺明確的職務等線索，仍保留日文敬稱，中文直讀性不足。第 2、7 句「今天的進行」和「菜販店」不自然。這些已知局限未用例句特判消除。']
Path('validation/引文及姓名回歸.md').write_text('\n'.join(doc)+'\n')
