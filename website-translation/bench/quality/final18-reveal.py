"""Validate sealed original ratings, output order and DOM with no model calls or new scoring."""
from pathlib import Path
import json,csv,hashlib,os
D=Path(__file__).resolve().parents[2]
os.chdir(D)
v=Path('validation');f=v/'末次複驗'
def read(p):return json.loads(p.read_text())
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def digest(text):return hashlib.sha256(text.encode()).hexdigest()
def write(name,rows):
 with (f/name).open('w',encoding='utf-8',newline='')as g:
  csv.writer(g,delimiter='\t',lineterminator='\n').writerows(rows)
assert __debug__
for table in ('末次複驗事前雜湊.txt','末次複驗評分雜湊.txt'):
 for line in (v/table).read_text().splitlines():
  h,name=line.split('  ',1)
  assert sha(Path(name))==h,name
for name,h in read(f/'hashes.json').items():
 assert Path(name).name==name
 assert sha((f if (f/name).exists()else v)/name)==h,name
assert (f/'input.json').read_bytes()==Path('bench/quality/final18.json').read_bytes()
assert read(f/'before.json')['frozen']==sha(v/'末次複驗凍結.json')
rr=(f/'評閱指示原文.txt').read_text()
assert rr.endswith(' 盲評原文：'+(f/'原評分.json').read_text())and (f/'規則原文.txt').read_text().strip()in rr
rank=read(f/'原評分.json')
key=read(f/'key.json')
owner={'vl':'v','previous':'b','sak':'s'}
names=['原雙路','鄰段實驗','Sakutto']
data={k:read(f/(k+'.json'))for k in owner}
assert len(set(x['ua']for x in data.values()))==1
rows=[a.split('\t')for a in (v/'末次複驗匿名.tsv').read_text().splitlines()]
books=read(f/'input.json')
assert len(rows)==len(rank)==len(key)==18
assert [len(x['paras'])for x in books]==[9,9]
strings=[''.join(owner[k]for k in key[str(n)])for n in range(1,19)]
assert strings==read(f/'逐行鍵.txt')
points=[['段','原文','條件一','條件二','①②③鍵',*names,*[n+'語意'for n in names],*[n+'自然'for n in names],'原始判讀（欄號依匿名表）']]
stats=[]
for j,(r,g)in enumerate(zip(rows,rank)):
 n=j+1;page=j//9;pos=j%9+1
 assert n==int(r[0])==g['id'] and len(r)==5 and books[page]['paras'][pos-1]==r[1]
 assert len(g['check'])==2 and len(g['natural'])==len(g['score'])==3
 seq=key[str(n)]
 assert sorted(seq)==sorted(owner)
 vals={}
 for index,k in enumerate(seq):
  dom=data[k]['pages'][page]['rows'][pos]
  value=(dom['verbatim']or'').replace('\r','').replace('\n','').replace('\t',' ')
  assert dom['orig']==r[1]and dom['k']==str(n)and value==r[index+2]
  mask=g['score'][index];nat=g['natural'][index]
  assert mask in ('00','01','10','11')and nat in (0,1)
  for alt in range(index):
   if value==r[alt+2]:assert (mask,nat)==(g['score'][alt],g['natural'][alt])
  vals[k]=(value,mask,nat)
 stats.append(vals)
 points.append([n,r[1],*g['check'],strings[j]]+[vals[k][i]for i in range(3)for k in owner]+[g['remark']])
write('解盲逐段.tsv',points)
checks=[['語言','版本','語意','可得','兩點皆對','自然度','段數','空白']]
for lang,batch in [('英',stats[:9]),('日',stats[9:]),('總計',stats)]:
 for k,label in zip(owner,names):
  checks.append([lang,label,sum(row[k][1].count('1')for row in batch),2*len(batch),sum(row[k][1]=='11'for row in batch),sum(row[k][2]for row in batch),len(batch),sum(not row[k][0]for row in batch)])
write('分數.tsv',checks)
events=[['版本','頁','ID','段落字元數','前段字元數','原文雜湊匹配','頁次分組','前文送達','詞庫','前文對應 ID']]
spatial=[['版本','頁','ID','原文字框 x y w h','譯文字框 x y w h','原文仍在','譯文節點數','間距 px','有垂直裁切','完稿 ms']]
for k,label in zip(owner,names):
 d=data[k]
 for i,p in enumerate(d['pages']):
  assert len(p['rows'])==10 and p['rows'][0]['orig']==books[i]['title']
  assert p['metrics']['coverage']==p['metrics']['total']==10 and not p['diff']
  for j,el in enumerate(p['rows']):
   spatial.append([label,i+1,el['k'],el['initial'],el['line'],int(el['orig']==el['source']),el['lines'],el['gap'],int(bool(el['clipped'])),el['ms']])
   if k=='sak' or not j:continue
   audit=d['headingAudit']
   assert audit['invalid']==0
   matches=[z for z in audit['rows']if z['textHash']==digest(el['orig'])]
   assert len(matches)==1
   z=matches[0]
   assert p['start']<=z['at']<=(d['pages'][i+1]['start']if i==0 else float('inf'))
   prev=p['rows'][j-1]if j>1 else None
   attached=bool(z['headingHash'])
   assert not attached or prev and digest(prev['orig'])==z['headingHash']
   events.append([label,i+1,el['k'],len(el['orig']),len(prev['orig'])if prev else '',1,int(z['group']),int(attached),int(z['terms']),prev['k']if attached else ''])
write('前文送達.tsv',events);write('版面與時間.tsv',spatial)
for x in checks:print(*x)
for k in ['previous','sak']:
 print(k,'與原雙路不同的譯文',[j for j,r in enumerate(stats,1)if r[k][0]!=r['vl'][0]],'評分有異',[(j,r['vl'][1:],r[k][1:])for j,r in enumerate(stats,1)if r[k][1:]!=r['vl'][1:]])
for name in names[:2]:print(name,'送達數',sum(row[7]for row in events[1:]if row[0]==name))
