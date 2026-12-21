"""Rebuild the two independent score sheets from the frozen test, grades and key."""
from pathlib import Path
import hashlib, json, csv, os
os.chdir(Path(__file__).resolve().parents[1])
data=Path('validation')
def read(name):return json.loads((data/name).read_text())
def tsv(name):return list(csv.reader((data/name).open(),delimiter='\t'))
def dump(name,rows):
 with (data/name).open('w',newline='') as f:csv.writer(f,delimiter='\t',lineterminator='\n').writerows(rows)
def digest(path):return hashlib.sha256(path.read_bytes()).hexdigest()
for line in (data/'blind/before.sha256').read_text().splitlines():
 checksum,name=line.split('  ',1)
 assert digest(Path('bench' if name.endswith('.json') else '.')/Path(name).name)==checksum
assert digest(data/'匿名評分.tsv')==(data/'匿名表雜湊.txt').read_text().split()[0]
grades=read('盲測原始評分.json')
rows=tsv('匿名評分.tsv')[1:]
mapping=tsv('評分後對照.tsv')[1:]
engines={'vl':'VocaLume','sak':'Sakutto'}
key=read('blind/key.json')
assert len(rows)==len(mapping)==len(grades)==len(key)==28
source=json.loads(Path('bench/blind-input.json').read_text())
inputs=[(lang,line) for lang in ('ja','en','ko','es') for line in source[lang]]
raw={}
for e in engines:
 r=read('blind/'+e+'.json')
 assert not r.get('error') and not r['errors'] and set(r['network'])=={'https://example.invalid/fixture'}
 assert [p['name'] for p in r['pages']]==['blind-'+lang for lang in ('ja','en','ko','es')]
 assert all(not p['diff'] and p['metrics']['coverage']==p['metrics']['total']==len(source[p['name'][6:]]) for p in r['pages'])
 raw[e]=[item for p in r['pages'] for item in p['rows']]
 assert len(raw[e])==len(inputs)==28
def cols(which):
 return ['編號','語言','原文','語意點一','語意點二']+[name+' '+col for name in which for col in ('譯文','點一','點二','可直讀')]+['評閱註記（①②依匿名欄）']
a=[cols(['①','②'])]
b=[cols(engines.values())+['①','②']]
scores=[]
for n,((ident,line,*variants),g,mp,(lang,text)) in enumerate(zip(rows,grades,mapping,inputs),1):
 assert n==int(ident)==g['id'] and line==text
 assert set(key[ident])==set(engines) and mp==[ident,*[engines[e] for e in key[ident]]]
 assert len(g['check'])==len(g['score'])==len(g['natural'])==2
 assert all(x in [0,1] for x in g['natural']) and all(len(s)==2 and set(s)<=set('01') for s in g['score'])
 lead=[ident,lang,line,*g['check']]
 pairs={}
 for j,e in enumerate(key[ident]):
  item=raw[e][n-1]
  assert line==item['orig'] and variants[j]==item['value']
  pairs[e]=[variants[j],*map(int,g['score'][j]),g['natural'][j]]
 a.append([*lead,*pairs[key[ident][0]],*pairs[key[ident][1]],g['remark']])
 b.append([*lead,*pairs['vl'],*pairs['sak'],g['remark'],*mp[1:]])
 scores.append((lang,pairs))
assert sum(sum(k[1:3]) for lang,p in scores for k in p.values())==101
assert [i for i,(_,p) in enumerate(scores,1) if p['vl'][1:3]!=p['sak'][1:3]]==[21]
dump('匿名逐題評分.tsv',a)
dump('解盲逐題評分.tsv',b)
def rate(items,e,extra=0):
 pts=sum(sum(d[e][1:3]) for d in items)+extra
 return f'{pts}/{2*len(items)}'
def clear(items,e):return f'{sum(d[e][3] for d in items)}/{len(items)}'
lines=['# 凍結後的 28 句單盲評閱','',
'同機、同檔 PLaMo 3 Translate 0.8B Q4_K_M。VocaLume 4.7.1 網站翻譯搭配原交付 App 的 Metal，Sakutto 1.15.2 正式版使用 WebGPU。每個語言各一頁，每句一段，均譯為台灣繁中，各完成 28/28。輸入及差異檔於作答前後核對雜湊，沒有依題目修改規則或設定。這輪不計速度。','',
'一位 AI 評閱者事先列好每題兩點，僅提供手寫合成原文給測試端。測試端獨立隨機排列每列的 ① 與 ②，兩欄完全相同時也保留。評閱者在不知道對照鍵的情況下逐題定稿，保存原始分數後才解盲。每點清楚保留得 1 分。另判讀語句是否可直讀，通順不表示語意正確。此結果只適用於這批合成題，不能推論整體準確率或多人評閱一致性。','',
'[匿名輸出](匿名評分.tsv) · [匿名全表](匿名逐題評分.tsv) · [評分原件](盲測原始評分.json) · [逐題對照鍵](評分後對照.tsv) · [已解盲全表](解盲逐題評分.tsv) · [原始 VocaLume](blind/vl.json) · [原始 Sakutto](blind/sak.json) · [評分重建](../bench/score.py)','',
'|原文|VocaLume 語意|Sakutto 語意|VocaLume 可直讀|Sakutto 可直讀|','|---|---:|---:|---:|---:|']
for lg,title in [('ja','日文'),('en','英文'),('ko','韓文'),('es','西班牙文'),('','合計')]:
 items=[p for lang,p in scores if not lg or lg==lang]
 lines.append('|'+title+'|'+'|'.join(f(items,e) for f in [rate,clear] for e in engines)+'|')
lines+=['','兩欄合計 101/112。語意只在第 21 題有差異，VocaLume 將 crash 譯為「崩潰問題」，Sakutto 譯為「墜毀事故」。第 2 題大宮停靠、第 16 題套用上次編輯與第 27 題手機門票兩邊都有問題。第 2 題 VocaLume 的文字雖可直讀，意思仍誤導。','',
'## 歧義敏感度','','原計分不變。第 15 題按「押金」評分，若接受 deposit 譯成「訂金」，兩邊各多 1 點。第 20 題按「屋頂」評分，若只放寬為「頂樓」，不接受「頂端」，僅 VocaLume 多 1 點。','',
'|判定|VocaLume|Sakutto|','|---|---:|---:|']
for dep,roof,desc in [(0,0,'原定'),(1,0,'另接受訂金'),(0,1,'另接受頂樓'),(1,1,'兩項一併放寬')]:
 lines.append('|'+desc+'|'+'|'.join(rate(items,e,dep*int('訂金' in items[14][e][0])+roof*int('頂樓' in items[19][e][0])) for e in engines)+'|')
lines+=['','## 逐題核對','','每列兩位數依序對應原定兩個語意點，斜線後為可直讀。註記中的 ① 和 ② 沿用原始匿名順序。','']
for row in b[1:]:
 idx,lang,orig,c1,c2,v,v1,v2,vn,s,s1,s2,sn,note,first,second=row
 lines.extend([f'### {idx}　{orig}','','- '+c1+' ／ '+c2,f'- VocaLume **{v1}{v2} / {vn}**　{v}',f'- Sakutto **{s1}{s2} / {sn}**　{s}',f'- ① {first}，② {second}。{note}',''])
(data/'盲測結果.md').write_text('\n'.join(lines))
print('\n'.join(lines[:24]))
