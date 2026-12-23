"""Read-only reduction of tested public fixtures. Never opens a model, profile or app."""
from trial13 import *
import hashlib,csv,io,difflib,itertools
z.trial8.reference()
import formal,stages
stages.B=formal.B=X
def write(n,rows):
    buf=io.StringIO()
    csv.writer(buf,delimiter='\t',lineterminator='\n').writerows(rows)
    z.write(P/n,buf.getvalue())
def get(k,s=''):return read(X/f'runs/{k}{s}.json')
def pagemap(k):
    return {(p['name'],a['k'],a['orig']):a['value'] for p in get(k)['pages'] for a in p.get('rows',[])}
def same(a,b):
    assert a.keys()==b.keys()
    return sum(a[k]==b[k]for k in a)
def delta(a,b):
    return [(a[i:j],b[k:l])for t,i,j,k,l in difflib.SequenceMatcher(None,a,b,autojunk=False).get_opcodes() if t!='equal']
def reduce(keys):
    results=[];cols=formal.columns()
    for key in keys:
        r=get(key);s=get(key,'-load');p=r['pages']
        run8.check(r,r['kind']=='sak','speed')
        formal.checks(r,key)
        before=s['before'];a=s['during'];arm=key[-1]
        pressure=max(v[2] for v in a);other=max(v[3]for v in a)
        clean=pressure==1 and not other and s['power']==['交流電','交流電']
        old=len(before)>=5 and all(v[1]<360 and v[2]==1 and v[3]==0 and v[9]>=55 and v[-1]==before[-1][-1] for v in before[-5:])and sum(before[-1][6:8])>=3200
        results.append([key,arm,clean,old,pressure,other,a[-1][-1]-before[-1][-1],round(statistics.median(v[1]for v in a)),p[3]['metrics']['coverage'],sum(len(d['diff'])for d in p[:6]),sum(p[i]['before']==p[i]['restored'] for i in [6,7]),*formal.values(key)])
    return results
def speed():
    keys=[f'lane13-r{i}{a}'for i,order in enumerate(plan,1)for a in order]
    cols=formal.columns();n=len(cols)
    results=reduce(keys)
    write('九次原始對照.tsv',[['測次','組別','執行無警告且無其他推論','符合五樣本門檻','壓力峰值','其他推論','新增換出頁','CPU中位%','長頁完成','還原差異','兩次選取已還原',*cols]]+results)
    write('冷啟動拆分.tsv',[['測次',*stages.stages(keys[0]).keys()]]+[[k,*stages.stages(k).values()]for k in keys if k[-1]!='S'])
    tab=[['毫秒','Q 全部','P 全部','S 全部','Q 同輪無警告','P 同輪無警告','S 同輪無警告']]
    ok=[i for i in range(3) if all(row[2] for row in results[3*i:3*i+3])]
    for j,c in enumerate(cols):
        row=[c]
        for indices in [range(3),ok]:
            for a in 'QPS':
                v=[r[j-n] for i,r in enumerate(results) if i//3 in indices and r[1]==a and r[j-n]!=None]
                row.append(statistics.median(v)if v else None)
        tab.append(row)
    write('中位數.tsv',tab)
    print('Matched without warnings',[i+1 for i in ok])
    for row in tab[4:]:print(*row)
    pairs=[['趟','頁','位置','原文','Q','P','改動']]
    for i in range(1,4):
        a,b=[pagemap(f'lane13-r{i}{t}')for t in 'QP']
        print(i,same(a,b),len(a))
        for k in a:
            if a[k]!=b[k]:pairs.append([i,*k,a[k],b[k],json.dumps(delta(a[k],b[k]),ensure_ascii=False)])
    write('同頁文字差異.tsv',pairs)
    write('測速輸出.tsv',[['測次','頁','位置','原文','譯文','完稿ms','譯行數','裁切','間隔']]+[[key,p['name'],r['k'],r['orig'],r['value'],r['ms'],r['lines'],str(r['clipped']),r['gap']] for key in keys for p in get(key)['pages'][:6] for r in p['rows']])
def replay():
    keys=['birch-blind-1-4-1','birch-blind-1-1-1','lane13-replayQ','lane13-replayP','lane13-retry1S']
    a,b,q,p,s=map(pagemap,keys)
    print('titles and paragraphs',len(a),'C/Q',same(a,q),'C/P',same(a,p),'Q/P',same(q,p),'S/S',same(b,s))
    rows=[['頁','位置','原文','C 封存','S 封存','Q','P','S','P等於C','S等於原S']]
    for k in a:
        rows.append([*k,a[k],b[k],q[k],p[k],s[k],a[k]==p[k],b[k]==s[k]])
        if a[k]!=p[k]or b[k]!=s[k]:print(k[:2],delta(a[k],p[k]),delta(b[k],s[k]))
    write('四篇封存重放.tsv',rows)
if __name__=='__main__':
    if 'speed' in sys.argv:speed()
    if 'replay' in sys.argv:replay()
