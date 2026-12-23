"""Blind scoring. The rater file must exist and be sealed before reading any keys."""
from fresh import *
import csv,collections
def score():
    freeze()
    forms=[l.split()for l in (FP/'盲評.txt').read_text().splitlines() if l.strip()]
    anon=list(csv.reader((FP/'匿名表.tsv').open(),delimiter='\t'))
    assert len(forms)==len(anon)==36
    for i,(r,cols)in enumerate(zip(forms,anon),1):
        assert int(r[0])==int(cols[0])==i and len(cols)==7
        assert len(r)>=5 and all(len(s)==3 and set(s)<=set('01') for s in r[1:4])
        assert all(cols[j+4]!=cols[k+4] or r[j+1]==r[k+1]for j in range(3)for k in range(j))
    z.save(FP/'評分封存.json',{p.name:sha(p)for p in [FP/'盲評.txt',FP/'測前封存.json',FP/'匿名表.tsv']})
    mapping=read(X/'runs/lane13-newkey.json');keys=mapping['key']
    raw={}
    for k in mapping['runs']:
        d=read(X/f'runs/{k}.json')
        tag=read(X/f'runs/{k}-load.json')['arm']
        who=next(c for c in 'AQS'if TAGS[c]==tag)
        raw[who]=[x['value'] for p in d['pages']for x in p['rows'][1:]]
    scores=[];allrows=[['編號','原文','要點一','要點二','Q','A','S','Q分','A分','S分','原匿名次序','備註']]
    for i,(r,cols,key) in enumerate(zip(forms,anon,keys)):
        assert sorted(key)==sorted('QAS')
        pts=dict(zip(key,r[1:4]));text=dict(zip(key,cols[4:]));scores.append(pts)
        assert all(text[a]==raw[a][i]for a in key)
        allrows.append(cols[:4]+[text[c]for c in 'QAS']+[pts[c]for c in 'QAS']+[key,' '.join(r[4:])])
    z.tsv(FP/'逐項解盲.tsv',allrows)
    z.save(FP/'對照鍵.json',mapping)
    summary=[['語言','版本','語意','兩點皆對','自然度','空白','與Q逐字相同']]
    for g,h in [('英文',slice(0,18)),('日文',slice(18,36))]:
        for a in 'QAS':
            dots=[k[a]for k in scores[h]]
            summary.append([g,a,sum(v[:2].count('1')for v in dots),sum(v[:2]=='11' for v in dots),sum(v[2]=='1'for v in dots),sum(not x.strip()for x in raw[a][h]),sum(x==y for x,y in zip(raw['Q'][h],raw[a][h]))])
    z.tsv(FP/'分數.tsv',summary)
    for row in summary:print(*row)
if __name__=='__main__':score()
