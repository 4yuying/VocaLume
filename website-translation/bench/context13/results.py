"""Emit comparable arms only, keep raw values for all rows, including failed attempts."""
from report import *
from final13 import plan2
import shutil
from collections import Counter
def placement():
    table=[['版本','寬度','雙語譯文','保留原文','譯行','重疊','裁切警示','替換完成','連結指向','輸入草稿','水平溢出','還原差異','跨段就地完成','跨段還原']]
    cards=[['版本','反白原位置','反白移動後','浮窗頂部','與反白交疊','Escape關閉','正文完成','還原','按鈕案例','按鈕交疊','按鈕越界或未出現']]
    shots=P/'截圖';shots.mkdir(exist_ok=True)
    for k in ['aQ','aP','aS','bA']:
        key='lane13-layout'+k
        d=get(key); u=d.get('samePage'); multi=d['pages'][-1]
        if u:
            icons=d['icons']
            cards.append([k[-1],u['anchor']['bottom'],u['current']['bottom'],u['bubble'][2]['top'],u['overlap'],u['closed'],u['end']['done'],u['restored'],len(icons),sum(bool(v.get('overlap')) for v in icons),sum(not v['inside']for v in icons)])
        for p in d['pages'][:3]:
            b=p['rows'];r=p['replaced'];h,w,note=p['overflow']
            link=next(n['links']for n in r if n['k']=='link')
            table.append([k[-1],w,p['metrics']['coverage'],sum(v['orig']==v['source']for v in b),sum(v['lines'] for v in b),sum(bool(v.get('intersects'))for v in p['positions']),sum(bool(v['clipped'])for v in b),sum(bool(v['value'].strip())and v['orig']!=v['value']and not v['clipped']for v in r),any(a=='#hall' for a,t in link),note=='Do not edit my draft.',h-w,len(p['diff']),multi['complete'],multi['before']==multi['restored']])
        keep={'aQ':['320-tall','popup'],'aP':['popup'],'aS':['layout320'],'bA':['320-tall','popup','layout320','layout1140','replace390']}
        for img in keep[k]:
            src=X/f'runs/{key}-{img}.png';out=shots/f'{k[-1]}-{img}.png'
            if not out.exists():shutil.copyfile(src,out)
            assert sha(out)==sha(src)
    write('位置.tsv',table);write('選取.tsv',cards)
    print(*cards,sep='\n')
    print(*table[-3:],sep='\n')
def coldlatency(k):
    pg=get(k)['pages'][1]
    rows=stages.timing_rows(k)
    start=pg['start']
    at={stage+str(idx):round(t-start,2) for t,stage,idx,*args in rows}
    rec=[t-start for t,stage,idx,*args in rows if stage=='receive'and start<t<start+pg['metrics']['full']]
    done=[t-start for t,stage,idx,*args in rows if stage=='done'and start<t<=start+pg['metrics']['full']+1]
    return [k,pg['metrics']['first'],pg['metrics']['full'],len(rec),*[round(v,2) for v in [min(rec),min(done),max(rec),max(done),max(done)-min(rec),pg['metrics']['full']-max(done)]]]
def timing():
    keys=[]
    for i,arms in enumerate(plan2,1):
        for a in arms:
            k=f'lane13-f{i}{a}'
            if get(k,'-load')['status']:k+='retry'
            keys.append(k)
    # All successful rows. No substitution of prior runs.
    data=reduce(keys);cols=formal.columns();n=len(cols)
    extra=reduce(['lane13-extra'+s for s in 'QPS'])
    head=['測次','組別','執行無警告且無其他推論','符合五樣本門檻','壓力峰值','其他推論','新增換出頁','CPU中位%','長頁完成','還原差異','兩次選取已還原',*cols]
    write('首輪補測.tsv',[head]+extra)
    write('最後交錯.tsv',[head]+data)
    write('最後啟動.tsv',[['測次',*stages.stages(keys[0]).keys()]]+[[k,*stages.stages(k).values()]for k in keys if 'S' not in k])
    write('英文原生時序.tsv',[['測次','首段','整頁','請求筆數','第一筆收到','第一筆完成','最後收到','最後完成','原生涵蓋','原生後至完稿']]+[coldlatency(k)for k in [f'lane13-r{i}{a}'for i in range(1,4)for a in 'QP']+keys if 'S'not in k])
    ok=[i for i in range(3)if all(v[2]for v in data[3*i:3*i+3])]
    tab=[['毫秒','Q全部','A全部','S全部','Q無警告同輪','A無警告同輪','S無警告同輪']]
    for j,c in enumerate(cols):
        row=[c]
        for indices in [range(3),ok]:
            for a in 'QAS':
                vals=[v[j-n] for ix,v in enumerate(data) if ix//3 in indices and (v[1]==a or v[0].endswith(a+'retry'))and v[j-n] is not None]
                row.append(statistics.median(vals) if vals else None)
        tab.append(row)
    write('最後中位數.tsv',tab)
    print('No warnings',ok)
    for r in tab[4:]:print(*r[:4])
    diff=[['輪','頁','位置','原文','Q','A','異文']]
    for n in range(3):
        a,b=[pagemap(next(k for k in keys if k.startswith(f'lane13-f{n+1}{t}')))for t in 'QA']
        print(n+1,same(a,b),len(a))
        for k in a:
            if a[k]!=b[k]:diff.append([n+1,*k,a[k],b[k],json.dumps(delta(a[k],b[k]),ensure_ascii=False)])
    write('最後同頁差異.tsv',diff)
    write('最後測速輸出.tsv',[['測次','頁','位置','原文','譯文','完稿ms','譯行數','裁切','間隔']]+[[key,p['name'],r['k'],r['orig'],r['value'],r['ms'],r['lines'],str(r['clipped']),r['gap']] for key in keys for p in get(key)['pages'][:6]for r in p['rows']])
def review():
    keys=['birch-blind-1-4-1','lane13-replayQ','lane13-replayP','lane13-replayA','birch-blind-1-1-1','lane13-retry1S']
    texts=list(map(pagemap,keys));assert all(same(texts[0],d)==40 for d in texts[:4])and same(*texts[-2:])==40
    write('最終封存重放.tsv',[['頁','位置','原文',*keys]]+[[*k,*[d[k]for d in texts]] for k in texts[0]])
if __name__=='__main__':
    for op in sys.argv[1:]:{'position':placement,'time':timing,'review':review}[op]()
