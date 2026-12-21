"""Validate sealed packets against real DOM records and invert independent per-row permutations."""
from pathlib import Path
import csv,hashlib,json,os
os.chdir(Path(__file__).resolve().parents[2])
D=Path('validation');F=D/'三組盲評'
def read(p):return json.loads(p.read_text())
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def tsv(rows):return '\n'.join('\t'.join(map(str,row)) for row in rows)+'\n'
for f in ['三組匿名表事前雜湊','三組評分事前雜湊','三組文章事前雜湊','三組長文事前雜湊','三組腳本雜湊']:
 for line in (D/(f+'.txt')).read_text().splitlines():
  sha,name=line.split('  ',1)
  assert digest(Path(name))==sha
inputs={'input.json':Path('bench/quality/unseen24.json'),'diagnostic.json':Path('bench/quality/diagnostic16.json')}
for name,sha in read(F/'hashes.json').items():
 p=inputs.get(name,(D if name.endswith('.tsv')else F)/name)
 assert digest(p)==sha
assert read(F/'before.json')=={'input':digest(inputs['input.json']),'diagnostic':digest(inputs['diagnostic.json']),'frozen':digest(D/'三組候選凍結.json')}
codes={'vl':'v','heading':'b','sak':'s'}
names={'vl':'VocaLume 雙路','heading':'VocaLume 標題實驗','sak':'Sakutto'}
raw={k:read(F/(k+'.json')) for k in codes}
assert len({r['ua']for r in raw.values()})==1
for engine,r in raw.items():
 assert not r.get('error') and not r['errors'] and len(r['pages'])==6
 assert set(r['network'])=={'https://example.invalid/fixture'}
 if engine=='sak':assert r['backend']['backend']=='webgpu'and not r['backend']['gpuFallback']
 else:assert 'org.jtl.companion'in r['native']['started'] and not r['requests']and any('decoder=direct'in m and 'paired-capable'in m for _,m in r['phases'])
usage={e:read(F/(e+'-usage.json')) for e in ('vl','heading')}
def flattened(s):return (s or '').replace('\r','').replace('\n','').replace('\t',' ')
tables=[];arrays=[];metrics=[];deltas=[]
pageRows=[['題組','文章','版本','標題原文','標題譯文','標題完成 ms','第一段完成 ms','整頁完成 ms','正文 DOM 完稿','含標題完稿','還原差異數','標題語境送達段號','有詞彙的請求數','語境標題不符數']]
for prefix,title,file,srckey,N,offset,labels in [
 ('short','短文','文章','input.json',24,0,['英文','日文']),
 ('diagnostic','長文','長文','diagnostic.json',16,4,['版畫工作室','蝙蝠觀察'])]:
 src=read(inputs[srckey]);scores=read(F/(title+'原評分.json'));key=read(F/(prefix+'-key.json'))
 blind=(D/('三組'+file+'盲測.tsv')).read_text().splitlines()
 assert blind[0]=='流水號\t原文\t①\t②\t③'
 assert len(scores)==len(key)==len(blind)-1==N
 rows=[['序','語言或主題','原文','要點一','要點二','①②③順序']+[names[e]+f for e in codes for f in ['譯文','兩項','自然','空白']]+['原評註（①②③按匿名表）']]
 results={e:[]for e in codes}
 arr=[];j=0
 for i,book in enumerate(src):
  for e,r in raw.items():
   p=r['pages'][i+offset];h=p['rows'][0];m=p['metrics']
   assert h['k']=='h1' and h['orig']==book['title']and len(p['rows'])==1+len(book['paras'])
   u=usage[e][i+offset] if e in usage else {}
   if u:
    assert not u['headingMismatches']and not u['withTerms']and u['name']==p['name']
    events=[x for x in r['headingAudit']['rows']if p['start']<=x['at']<(r['pages'][i+offset+1]['start']if i+offset<5 else float('inf'))]
    got=[]
    for x in events:
     if x['headingHash']:
      assert x['headingHash']==hashlib.sha256(book['title'].encode()).hexdigest()
      got.append(next(b['k']for b in p['rows']if hashlib.sha256(b['orig'].encode()).hexdigest()==x['textHash']))
    assert got==u['headingRows']
   pageRows.append([title,i+1,names[e],book['title'],flattened(h['verbatim']),h['ms'],m.get('first'),m.get('full'),str(sum(item['ms']is not None for item in p['rows'][1:]))+'/'+str(len(book['paras'])),str(m['coverage'])+'/'+str(m['total']),len(p['diff']),','.join(u.get('headingRows',[]))or('無'if u else'未量'),u.get('withTerms','未量'),u.get('headingMismatches','未量')])
  for k,original in enumerate(book['paras']):
   j+=1;label=labels[(j-1)//(N//2)]
   b=blind[j].split('\t');perm=key[str(j)];s=scores[j-1]
   assert len(b)==5 and b[:2]==[str(j),original]and sorted(perm)==sorted(codes)
   assert s['id']==j and len(s['check'])==2 and len(s['score'])==len(s['natural'])==3
   for a in range(3):
    for c in range(a):
     if b[a+2]==b[c+2]:assert(s['score'][a],s['natural'][a])==(s['score'][c],s['natural'][c])
   compact=''.join(codes[e] for e in perm)
   arr.append(compact)
   row=[j,label,original,*s['check'],compact]
   for e in codes:
    a=perm.index(e);txt=b[a+2];score=s['score'][a];nat=s['natural'][a]
    rec=raw[e]['pages'][offset+i]['rows'][k+1]
    assert rec['orig']==original and rec['k']==str(j)and txt==flattened(rec['verbatim'])
    assert score in ('00','01','10','11')and nat in (0,1)
    results[e].append((sum(map(int,score)),int(score=='11'),nat,int(not txt.strip())))
    row.extend([txt,score,nat,int(not txt.strip())])
   row.append(s['remark']);rows.append(row)
 assert j==N
 (F/(title+'解盲.tsv')).write_text(tsv(rows))
 arrays.append(json.dumps(arr,separators=(',',':')))
 table=['|組別|版本|語意點|兩點皆對|自然可讀|空白|','|---|---|---:|---:|---:|---:|']
 for group,lo,hi in [(labels[0],0,N//2),(labels[1],N//2,N),('合計',0,N)]:
  for e,v in results.items():
   a,b,c,d=map(sum,zip(*v[lo:hi]));n=hi-lo
   table.append(f'|{group}|{names[e]}|{a}/{2*n}|{b}/{n}|{c}/{n}|{d}|')
 tables.append('\n'.join(table))
 for i,(v,b,s) in enumerate(zip(*results.values()),1):
  if v!=b or v!=s:deltas.append([title,i,*['/'.join(map(str,q))for q in (v,b,s)]])
 if prefix=='diagnostic':
  hits={int(v)for u in usage['heading'][4:]for v in u['headingRows']}
  for label,subset in [('送達',hits),('未送達',set(range(1,17))-hits)]:
   metrics.append([label,sorted(subset),[list(map(sum,zip(*(v[i-1]for i in sorted(subset)))))for v in results.values()]])
(F/'版面及時間.tsv').write_text(tsv(pageRows))
(F/'逐行鍵.txt').write_text('\n'.join(arrays)+'\n')
(F/'統計表.md').write_text('## 短文\n\n'+tables[0]+'\n\n## 長文\n\n'+tables[1]+'\n')
(F/'分數差異.tsv').write_text(tsv([['題組','序','v 語意／皆對／自然／空白','b 語意／皆對／自然／空白','s 語意／皆對／自然／空白']]+deltas))
print('\n'.join(tables));print(metrics);print(deltas)
