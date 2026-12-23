"""Verify the anonymized review, positioning and timing data without a browser, model or research volumes."""
from pathlib import Path
import csv,hashlib,statistics,json,sys
root=Path(__file__).resolve().parents[2]
p=root/'validation/語境十三'
def table(name):
    with (p/name).open(encoding='utf-8',newline='') as f:
        return list(csv.reader(f,delimiter='\t'))
def digest(path):return hashlib.sha256(path.read_bytes()).hexdigest()
def review():
    fp=p/'新文章'
    for name,sha in json.loads((fp/'評分封存.json').read_text()).items():assert digest(fp/name)==sha
    original=table('新文章/匿名表.tsv')
    keys=json.loads((fp/'對照鍵.json').read_text())['key']
    given=(fp/'盲評.txt').read_text().splitlines()
    public=table('新文章/逐項解盲.tsv')[1:]
    assert len(given)==len(keys)==len(original)==len(public)==36
    scores={t:[]for t in 'QAS'}
    for i,(src,k,s,row)in enumerate(zip(original,keys,given,public),1):
        words=s.split()
        assert words[0]==src[0]==row[0]==str(i) and src[:4]==row[:4] and sorted(k)==list('AQS') and k==row[10]
        for j,t in enumerate('QAS'):
            point=words[1+k.index(t)]
            assert row[4+j]==src[4+k.index(t)] and row[7+j]==point
            assert len(point)==3 and set(point)<=set('01')
            scores[t].append(point)
    for lang,t,meaning,both,natural,empty,same in table('新文章/分數.tsv')[1:]:
        start=0 if lang=='英文'else 18
        pts=scores[t][start:start+18]
        texts=public[start:start+18]
        ix=4+'QAS'.index(t)
        sums=[sum(x[:2].count('1')for x in pts),sum(x[:2]=='11'for x in pts),sum(int(x[2])for x in pts),sum(not r[ix].strip()for r in texts),sum(r[4]==r[ix]for r in texts)]
        assert list(map(str,sums))==[meaning,both,natural,empty,same]
def timing(detail,summary):
    header,*rows=table(detail)
    assert len(rows)%3==0
    ok=[i for i in range(0,len(rows),3)if all(r[2]=='True'for r in rows[i:i+3])]
    assert all(x[8:11]==['44','0','2']for x in rows)
    assert all(sorted(x[1]for x in rows[i:i+3])==list('AQS') for i in range(0,len(rows),3))
    for data in table(summary)[1:]:
        ix=header.index(data[0])
        for j,t in enumerate('QAS'):
            for only,offset in [(False,1),(True,len(data)-3)]:
                vals=[int(r[ix])for i,r in enumerate(rows)if r[1]==t and r[ix]and(not only or i//3*3 in ok)]
                assert (statistics.median(vals)==float(data[j+offset])if vals else data[j+offset]=='')
    print(detail,len(rows),'observations, matched without warnings',len(ok))
if __name__=='__main__':
    review()
    layout=table('位置逐項.tsv')[1:]
    assert len(layout)==39 and all(float(r[2])==float(r[3])==0 and r[4:8]==['True','True','True','False'] and r[8]==r[9] for r in layout)
    timing('最後交錯.tsv','最後中位數.tsv')
    if (p/'診斷中位數.tsv').exists():timing('診斷完整輪次.tsv','診斷中位數.tsv')
    manifest=p/'SHA256SUMS.txt'
    if manifest.exists():
        for item in manifest.read_text().splitlines():
            sha,filename=item.split('  ',1)
            assert digest(root/filename)==sha,filename
        print('SHA256 verified')
    print('36 x 3 translations and scores, 39 layout positions and timing medians verified')
