"""Development comparisons with real UI2 runs. Never read anonymous study material."""
from trial8 import *
from prompt_audit import verify
import statistics
reference()
import formal,stages
formal.B=stages.B=X
def timed(prefix,tags,rounds):
 assert 1<=rounds<=8 and 1<=len(tags)<=7 and len(set(tags))==len(tags)
 assert re.fullmatch('dev8-[a-z0-9-]+',prefix)
 accepted=[['趟','順序','版本','KV','測次','壓力峰值','其他推論','CPU 峰值','RSS MiB','換出差','長頁覆蓋',*formal.columns()]]
 details=[['測次','狀態','起跑 CPU','可用指標','壓力峰值','其他推論','輸出摘要','記錄摘要']]
 default={}
 for j in range(rounds):
  shift=j%len(tags)
  for idx,arm in enumerate(tags[shift:]+tags[:shift],1):
   tag,_,kv=arm.partition(':')
   kv=kv or 'f16'
   assert re.fullmatch('ui-(proof7|e8-[a-z0-9-]+)',tag)and kv in ('q8','f16')
   for attempt in (1,2,3):
    label=f'{prefix}-{j+1}-{tag}-{kv}-{attempt}'
    log=X/f'runs/{label}-load.json'
    out=X/f'runs/{label}.json'
    if not log.exists():
     print('Development speed',label,flush=True)
     try:launch(label,tag,kv=kv)
     except Exception as e:
      print('Interrupted',label,type(e).__name__,flush=True)
      if not log.exists():raise
    meta=read(log)
    assert meta['arm']==tag and not meta['formal']
    pre=meta['before'][-1];during=meta['during']
    pressure=max([a[2]for a in during],default=0)
    other=max([a[3]for a in during],default=0)
    reason='執行失敗'if meta['status']else'無負載取樣'if not during else'記憶體壓力'if pressure!=1 else'其他推論'if other else''
    details.append([label,reason or '有效',pre[1],pre[9],pressure,other,sha(out)if out.exists()else'',sha(log)])
    if reason:continue
    result=check(read(out),False,'speed',kv)
    assert formal.checks(result,label)
    fixture_check(result,'speed')
    verify(label)
    metrics=formal.values(label)
    long=result['pages'][3]['metrics']
    assert long['coverage']==long['total']==44
    texts=[[r['orig']for r in p['rows']]for p in result['pages'][:6]]
    assert default.setdefault('input',texts)==texts
    accepted.append([j+1,idx,tag,kv,label,pressure,other,max(r[1]for r in during),round(max(r[4]for r in during)/1024,1),
                     during[-1][-1]-pre[-1],44,*metrics])
    print(label,*[metrics[k]for k in (4,7,9,12,14,17,21,23,24,25)],flush=True)
    break
   else:raise RuntimeError('Repeated interruptions: '+label)
 stats=[['版本','KV','趟數',*formal.columns()]]
 for arm in tags:
  tag,_,kv=arm.partition(':');kv=kv or'f16'
  group=[r[11:]for r in accepted[1:]if r[2:4]==[tag,kv]]
  assert len(group)==rounds
  stats.append([tag,kv,rounds,*[statistics.median(col)for col in zip(*group)]])
 for suffix,rows in [('逐趟',accepted),('起跑',details),('中位數',stats)]:
  tsv(Z/'開發'/f'{prefix}-{suffix}.tsv',rows)
if __name__=='__main__':timed(sys.argv[1],sys.argv[2].split(','),int(sys.argv[3]))
