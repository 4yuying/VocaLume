"""Compute how much time is inside at least one native job for the factorial page runs."""
from stats import *
s=(C/'cost.py').read_text()
exec(s[s.index('def cost'):s.index('out=[[',s.index('def cost'))])
out=[['組','配置','頁','首段','首屏','全頁','原生任務','解碼步','雙路步','原生區間聯集','區間以外','最大空檔','首段後原生聯集','首段後區間以外','首段後最大空檔','複查','變更','最長單步','最小分差','輸出字數']]
for tag,path in [('原測',q/'factors'),('補測',q/'supplement')]:
 for p in sorted(path.glob('*-???.json')):
  if not p.stem[-3:].isdigit()or not(path/(p.stem+'-usage.json')).is_file():continue
  r=read(p)
  for name,n in [('英文',1),('日文',2),('長頁',3)]:
   out.append([tag,p.stem[-3:],name,*cost(r,n)])
   if n==3:print(*[out[-1][j]for j in (0,1,5,7,8,9,10,15,17)])
if len(out)==34:put('分解原生區間.tsv',out)
