"""Read existing measurements only. Count a repeated run ID once per version."""
from grouping import *
def compare_runs(rounds=('f1','f2','f3','d1','d2')):
    def key(r,t):
        name='lane13-'+r+t
        return name+'retry' if get(name,'-load')['status'] else name
    matches=[['測次','異常壓力','其他推論','不同請求雜湊','所有頁請求筆數','長頁連續同批','導覽與側欄有單獨請求','六導覽末項完稿ms','長頁整頁ms','nav-2','nav-4','rail-1','rail-3']]
    variants=[['版本','頁','位置','原文','不同譯文數',*rounds]]
    for t in 'QAS':
        ids=[key(r,t)for r in rounds]
        maps=[pagemap(i)for i in ids]
        for i,mp in zip(ids,maps):
            assert len(mp)==84 and mp.keys()==maps[0].keys()
            if t=='S':continue
            row=groups(i)
            rec=get(i,'-load')['during']
            matches.append([i,max(v[2]for v in rec)>1,max(v[3]for v in rec),*row[1:],get(i)['pages'][3]['metrics']['full'],*[next(v for k,v in mp.items()if k[0]=='long' and k[1]==p)for p in ('nav-2','nav-4','rail-1','rail-3')]])
        for k in maps[0]:
            values=[mp[k]for mp in maps]
            variants.append([t,*k,len(set(values)),*values])
        print(t,'of 84 varied',[(x[1],x[2])for x in variants[1:] if x[0]==t and x[4]>1])
    for grouping,entries in itertools.groupby(sorted(matches[1:],key=lambda r:r[5]),key=lambda r:r[5]):
        entries=list(entries)
        print('groups',grouping,len(entries),'total requests',Counter(r[4]for r in entries),'nav2',Counter(r[9]for r in entries),'long median',statistics.median(r[8]for r in entries),'nav median',statistics.median(r[7]for r in entries))
    write('長頁分組與譯文.tsv',matches)
    write('各版重複量測逐字核對.tsv',variants)
    controls=[['版本','翻譯命令至浮窗觀測到完稿ms','開始時正文待處理','觀察間隔ms','正文最終完成','關閉','還原']]
    for k in ('aQ','aP','bA'):
        u=get('lane13-layout'+k)['samePage']
        controls.append([k[-1],u['ms'],u['state']['pending'],90,u['end']['done'],u['closed'],u['restored']])
    write('同頁浮窗觀察.tsv',controls)
if __name__=='__main__':
    if any(p.exists() and read(p)['status']==0 for p in (X/'runs/lane13-d2A-load.json', X/'runs/lane13-d2Aretry-load.json')):
        compare_runs()
    else:
        compare_runs(('f1','f2','f3','d1'))
