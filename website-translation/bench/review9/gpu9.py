"""GPU record for timed runs. The start gate only sees CPU and memory, so the GPU
share taken by other programs has to be recorded separately. Read only, no sudo.
usage: gpu9.py log FILE                 one line a second until stopped
       gpu9.py table FILE RUNS STUDY    one row per accepted timed run"""
import sys,time,re,json,subprocess as sp
from datetime import datetime
from pathlib import Path
def sample():
 o=sp.run(['ioreg','-r','-d','1','-c','IOAccelerator'],capture_output=True,text=True).stdout
 m=re.search(r'"Device Utilization %"=(\d+)',o)
 game=sp.run(['pgrep','-f','WutheringWaves.app/Contents/MacOS/Client'],capture_output=True).returncode==0
 return int(m[1])if m else -1,int(game)
def log(f):
 with open(f,'a')as fp:
  while True:
   g,w=sample();fp.write(f'{time.time():.1f}\t{g}\t{w}\n');fp.flush();time.sleep(1)
def table(f,runs,study):
 """GPU use in the ten seconds before the first page, when only other programs draw."""
 S=[[float(v)for v in l.split('\t')]for l in open(f)]
 print('趟次\t起跑前十秒 GPU 平均 %\t起跑前最高 %\t鳴潮')
 for p in sorted(Path(runs).glob(study+'-*-load.json')):
  r=json.loads((p.parent/p.name.replace('-load','')).read_text())if (p.parent/p.name.replace('-load','')).exists()else None
  if not r or 'clock'not in r:continue
  t=r['clock']/1000;w=[s for s in S if t-10<=s[0]<t]
  if w:print(p.stem[:-5],round(sum(s[1]for s in w)/len(w)),round(max(s[1]for s in w)),'執行中'if any(s[2]for s in w)else '未執行',sep='\t')
if __name__=='__main__':
 {'log':log,'table':table}[sys.argv[1]](*sys.argv[2:])
