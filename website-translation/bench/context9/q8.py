"""Q8 KV cache, measured apart from the F16 acceptance with the same start gate.
A and C alternate; Sakutto has no KV choice. Uses the frozen builds and pages.
usage: q8.py STUDY [rounds]"""
import sys
from trial9 import *
import trial8
def run(name,rounds=4):
 st=Study9(name);f=st.fixed(True);out=st.P/'測速Q8';out.mkdir(exist_ok=True)
 trial8.reference();import formal
 formal.B=X
 rec=[['輪','順序','版本','測次','有效','原因',*formal.columns()]]
 for r in range(rounds):
  for j,role in enumerate(('v7','c')if r%2==0 else('c','v7'),1):
   tag=CONTROL if role=='v7'else f['candidate']['c']
   for n in (1,2,3):
    key=f'{name}-q8-{r+1}-{j}-{n}';log=X/'runs'/(key+'-load.json');o=X/'runs'/(key+'.json');err=''
    if not log.exists():
     try:
      with contextlib.redirect_stdout(io.StringIO()):launch(key,tag,'speed',None,formal=True,kv='q8')
     except Exception as e:
      if not log.exists():raise
    load=read(log);err=valid_load(load)
    if load['power']!=['交流電','交流電']:err='電源條件變更'
    if not err:
     try:
      d=check(read(o),False,'speed','q8');fixture_check(d,'speed')
      from prompt_audit import verify
      verify(key)
     except Exception as e:err='驗證未完整 '+type(e).__name__
    rec.append([r+1,j,LABELS[ROLES.index(role)],key,not err,err or '',*(formal.values(key)if not err else[None]*len(formal.columns()))])
    print(key,err or 'OK',flush=True)
    if not err:break
   else:raise RuntimeError('Q8 failed three times')
 import statistics
 good=[v for v in rec[1:]if v[4]];tab=[['毫秒',*[LABELS[0]+' Q8',LABELS[2]+' Q8']]]
 for i,c in enumerate(formal.columns()):
  tab.append([c]+[statistics.median(x)if None not in x else None for x in ([v[6+i]for v in good if v[2]==l]for l in (LABELS[0],LABELS[2]))])
 tsv(out/'逐趟.tsv',rec);tsv(out/'中位數.tsv',tab)
 for t in tab:print(*t)
if __name__=='__main__':run(sys.argv[1],int(sys.argv[2])if len(sys.argv)>2 else 4)
