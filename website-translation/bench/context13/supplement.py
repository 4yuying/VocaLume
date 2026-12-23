"""Repeat the two orders with memory warnings only, as separate, low-load trials."""
from waitresume import *
from report import reduce,write,formal
import statistics
reps=['AQS','QSA']
def five(n):
    # Same criteria as quiet(5), with a bounded wait. Each sample is five seconds apart.
    history=[]
    for j in range(30):
        s=z.observe();history.append(s);last=history[-5:]
        if len(last)==5 and all(t[1]<360 and t[2]==1 and t[3]==0 and t[5]>1200 and t[9]>=55 and t[-1]==s[-1]for t in last)and sum(s[6:8])>=3200 and run8.supply()=='交流電':return history
        if j%6==0:print('start check',s,flush=True)
        time.sleep(5)
    raise RuntimeError('Insufficient idle window')
def go():
    verify()
    assert (P/'新文章/匿名表.tsv').exists()
    trial13.gate=five
    for j,order in enumerate(reps,1):
        for a in order:
            k=f'lane13-quiet{j}{a}'
            if not (X/f'runs/{k}-load.json').exists():launch(k,a)
def digest():
    groups=['lane13-f3'+a for a in 'SAQ']+[f'lane13-quiet{i}{a}'for i,o in enumerate(reps,1)for a in o]
    rows=reduce(groups)
    head=['測次','組別','執行無警告且無其他推論','符合五樣本門檻','壓力峰值','其他推論','新增換出頁','CPU中位%','長頁完成','還原差異','兩次選取已還原',*formal.columns()]
    write('低負載對照.tsv',[head]+rows)
    good=[i for i in range(3)if all(r[2] and r[3]for r in rows[3*i:3*i+3])]
    print('valid groups',good)
    tab=[['毫秒','Q','A','S','A最慢']]
    for j,c in enumerate(formal.columns(),11):
        series=lambda a:[v[j]for ix,v in enumerate(rows) if ix//3 in good and v[1]==a and v[j] is not None]
        tab.append([c,*[statistics.median(series(a))if series(a)else None for a in 'QAS'],max(series('A'),default=None)])
    write('低負載中位數.tsv',tab)
    for r in tab[4:]:print(*r)
if __name__=='__main__':
    if 'run'in sys.argv:go()
    digest()
