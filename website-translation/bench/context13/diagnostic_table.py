from results import *
from supplement import reps
def reduction():
    keys=['lane13-f3'+t for t in 'SAQ']+[f'lane13-d{i}{t}' for i,order in enumerate(reps,1)for t in order]
    def success(k):
        for label in [k,k+'retry']:
            if (X/f'runs/{label}-load.json').is_file() and get(label,'-load')['status']==0:
                return label
    labels=list(map(success,keys))
    if not all(labels):
        assert all(labels[:6]) and not labels[8] and labels[6:8]==['lane13-d2Q','lane13-d2S']
    keys=list(filter(bool,labels))
    data=reduce(keys)
    for v in data:
        v[1]=get(v[0],'-load')['arm']
        v[1]=next(a for a in 'QAS' if TAGS[a]==v[1])
    head=['測次','組別','執行無警告且無其他推論','同時滿足原五次數值','壓力峰值','其他推論','新增換出頁','CPU中位%','長頁完成','還原差異','兩次選取已還原',*formal.columns()]
    if len(data)<9:
        write('診斷未成組.tsv',[head]+data[6:])
        data=data[:6]
        keys=keys[:6]
    n=len(data)//3
    write('診斷完整輪次.tsv',[head]+data)
    good=[i for i in range(n)if all(r[2]for r in data[3*i:3*i+3])]
    print('No warning indices',good)
    tab=[['毫秒','Q','A','S','A最慢','Q無警告','A無警告','S無警告']]
    for j,c in enumerate(formal.columns(),11):
        def series(a,valid=False):
            return [v[j]for ix,v in enumerate(data) if (not valid or ix//3 in good)and v[1]==a and v[j] is not None]
        tab.append([c,*[statistics.median(series(a))if series(a)else None for a in 'QAS'],max(series('A'),default=None),*[statistics.median(series(a,True))if series(a,True)else None for a in 'QAS']])
    write('診斷中位數.tsv',tab)
    write('診斷原生時序.tsv',[['測次','首段','整頁','請求筆數','第一筆收到','第一筆完成','最後收到','最後完成','原生涵蓋','原生後至完稿']]+[coldlatency(k)for k in keys if 'S'not in k])
    text=[['輪','頁面','位置','原文','Q','A','差異']]
    for i in range(n):
        a,b=[pagemap(next(v[0]for v in data[3*i:3*i+3]if v[1]==t))for t in 'QA']
        print('match',i+1,same(a,b),len(a))
        for k in a:
            if a[k]!=b[k]:text.append([i+1,*k,a[k],b[k],json.dumps(delta(a[k],b[k]),ensure_ascii=False)])
    write('診斷異文.tsv',text)
    write('診斷測速輸出.tsv',[['測次','頁','位置','原文','譯文','完稿ms','譯行數','裁切','間隔']]+[[key,p['name'],r['k'],r['orig'],r['value'],r['ms'],r['lines'],str(r['clipped']),r['gap']] for key in keys for p in get(key)['pages'][:6]for r in p['rows']])
    for r in tab[4:]:print(*r)
if __name__=='__main__':reduction()
