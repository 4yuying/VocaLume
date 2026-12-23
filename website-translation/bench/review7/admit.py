"""Additional pre-start checks for the independent, AC-powered repetition.
No change to a running trial or to the permitted number of attempts."""
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'context7'))
from trial7 import *
import run7
here=Path(__file__).resolve()
normal=run7.ready

def qualified(samples):
 tail=samples[-5:]
 return len(tail)==5 and all(row[9]>=55 for row in tail) and tail[-1][6]+tail[-1][7]>=3200 and supply()=='交流電'

def additional(n):
 assert n==5
 history=[]
 while True:
  group=normal(n)
  history.extend(group)
  if qualified(group):return history
  print('Before launch: waiting for memory and AC power.',flush=True)
  time.sleep(5)

def copydata(src,st):
 assert not st.freeze_file.exists()
 assert src.name!=st.name
 assert not (src.P/'解盲.json').exists() and not (src.P/'匿名評分.tsv').exists()
 for item in ['單獨修補.patch','對照修補.patch','第六至七輪.patch','修補核對.json','原始碼檢查-check1.tsv','原始碼核對與跳過.tsv','原始碼']:
  root=src.P/item
  for f in (packet(root) if root.is_dir()else [root]):
   path=st.P/f.relative_to(src.P)
   write(path,f.read_text())
   assert sha(path)==sha(f)
 stamp=sha(here)
 add=f"""
## 獨立重做的事前約定

前一次 spring 首個對照在三趟中都遇到記憶體壓力，第一次亦停在瀏覽器初始化。保留全部失敗紀錄，第一批沒有分數或可用的交錯速度，不能算通過。未閱讀可辨識的翻譯內容。此次以同一份程式及主測設定重新封存、另出四篇新文章。所有既有試題繼續列入排重範圍。

在既有低負載檢查外，起跑時須接交流電，最後五次取樣可用記憶體指標均至少 55%，最後一次的空閒加檔案支援記憶體至少 3,200 MiB。各組一致。等待在計時前結束，不更動瀏覽器、模型的等待上限、先後順序、重測上限或任何計分方式，啟動後的干擾仍按原規則處理。每輪收錄所有完成、失敗和有干擾的測次。

附加起跑檢查程式 bench/review7/admit.py 的 SHA256 為 {stamp}。
"""
 write(st.P/'開發選擇.md',(src.P/'開發選擇.md').read_text()+add)

def repeat(name,cmd):
 assert __debug__ and name!='spring'
 st=Study(name);src=Study('spring')
 if cmd=='prepare':
  copydata(src,st);return
 assert sha(here)in(st.P/'開發選擇.md').read_text()
 if cmd=='freeze':
  st.freeze('ui-proof7')
  previous=read(src.freeze_file)
  same=lambda d:{k:s for k,s in d['items'].items()if not k.startswith('source/validation/語境七/')}
  assert same(st.fixed())==same(previous)
  return
 assert cmd in ('blind','speed')
 run7.ready=additional
 st.batch(cmd)
if __name__=='__main__':repeat(*sys.argv[1:])
