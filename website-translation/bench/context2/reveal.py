"""Read sealed keys only after the primary grader's scores have been recorded."""
from trial import *
from collections import Counter
import csv
os.chdir(D)
assert (R/'評分雜湊.txt').is_file()
for table in ['事前雜湊.txt','評分雜湊.txt']:
 for l in (R/table).read_text().splitlines():
  h,n=l.split('  ',1);assert sha(Path(n))==h,n
grades=read(R/'原評分.json')
anonymous=[x.split('\t')for x in public.read_text().splitlines()]
criteria=[x.split('\t')for x in (R/'要點.tsv').read_text().splitlines()]
assert len(anonymous)==len(grades)==len(criteria)==36
for i,g in enumerate(grades):
 assert g['id']==i+1 and len(g['score'])==len(g['natural'])==3
 assert set(g['score'])<={'00','01','10','11'}and set(g['natural'])<={0,1}
 for j in range(3):
  if not anonymous[i][j+2]:assert g['score'][j]=='00' and not g['natural'][j]
  for k in range(j):
   if anonymous[i][j+2]==anonymous[i][k+2]:assert (g['score'][j],g['natural'][j])==(g['score'][k],g['natural'][k]),i+1
w=Path(link.read_text());f=R/'原始紀錄'
f.mkdir(exist_ok=True)
h=read(w/'hashes.json')
for n,v in h.items():
 assert Path(n).name==n
 if n in (public.name,bundle.name):assert sha(R/n)==v
 else:
  assert sha(w/n)==v
  if not(f/n).exists():shutil.copyfile(w/n,f/n)
  assert sha(f/n)==v
if not(f/'hashes.json').exists():shutil.copyfile(w/'hashes.json',f/'hashes.json')
assert sha(source)==sha(f/'input.json')and read(f/'before.json')['frozen']==sha(bundle)
key=read(f/'key.json');books=read(source)
labels={'vl':'原雙路','candidate':'語境二','sak':'Sakutto'}
codes=dict(zip(labels,'vbs'))
order=[''.join(codes[k] for k in key[str(i)])for i in range(1,37)]
assert len(key)==36 and all(sorted(s)==['b','s','v']for s in order)
raw={k:read(f/(k+'.json'))for k in labels}
assert len({x['ua']for x in raw.values()})==1
if not(R/'逐列鍵.json').exists():save(R/'逐列鍵.json',order)
assert order==read(R/'逐列鍵.json')
def tsv(name,rows):
 with (R/name).open('w',encoding='utf8',newline='')as f0:
  csv.writer(f0,delimiter='\t',lineterminator='\n').writerows(rows)
fields=[['序','原文','要點一','要點二','①②③',*labels.values(),*[v+'語意'for v in labels.values()],*[v+'自然'for v in labels.values()],'盲評備註（依匿名欄）']]
allrows=[]
for j,(r,g)in enumerate(zip(anonymous,grades)):
 n=j+1;page=j//9;pos=j%9+1
 assert len(r)==5 and int(r[0])==n==int(criteria[j][0])and books[page]['paras'][pos-1]==r[1]
 row={}
 for index,k in enumerate(key[str(n)]):
  v=raw[k]['pages'][page]['rows'][pos]
  value=(v['verbatim']or'').replace('\r','').replace('\n','').replace('\t',' ')
  assert v['orig']==r[1]and v['k']==str(n)and value==r[index+2]
  row[k]=(value,g['score'][index],g['natural'][index])
 fields.append([n,r[1],*criteria[j][1:],order[j]]+[row[k][i]for i in range(3)for k in labels]+[g.get('remark','')])
 allrows.append(row)
tsv('解盲逐段.tsv',fields)
stats=[['語言','版本','語意','語意滿分','兩項皆對','自然','段數','空白']]
for lang,rr in [('英文',allrows[:18]),('日文',allrows[18:]),('合計',allrows)]:
 for k,v in labels.items():
  group=[r[k]for r in rr]
  stats.append([lang,v,sum(x[1].count('1') for x in group),2*len(group),sum(x[1]=='11'for x in group),sum(x[2]for x in group),len(group),sum(not x[0]for x in group)])
tsv('分數.tsv',stats)
layout=[['版本','頁','序','起始框','譯文框','原文未變','譯文數','間隔','裁切','完整毫秒','還原差異']]
events=[['段','文章','語向','前文來源','識別','原生分組','詞庫','前文長度']]
for k,r in raw.items():
 for i,p in enumerate(r['pages']):
  for x in p['rows']:layout.append([labels[k],i+1,x['k'],x['initial'],x['line'],int(x['orig']==x['source']),x['lines'],x['gap'],int(bool(x['clipped'])),x['ms'],len(p['diff'])if isinstance(p['diff'],list)else int(bool(p['diff']))])
 if k=='sak':continue
 audit=usage(r);assert audit==read(f/(k+'-usage.json'))
 for z in audit:
  if k=='vl' or z['id']=='h1':
   assert not z['context'];continue
  i=int(z['id']);prev=anonymous[i-2][1]if (i-1)%9 else ''
  assert not z['context'] or (prev and z['kind']and not z['terms'] and z['group'])
  events.append([i,z['page'],z['direction'],i-1 if z['kind']else '',z['kind']or'',int(z['group']),int(z['terms']),len(prev)])
tsv('版位.tsv',layout);tsv('前文送達.tsv',[events[0]]+sorted(events[1:]))
print(json.dumps(order,separators=(',',':')))
for a in stats[1:]:print(*a)
for lang in ['en','ja']:
 hits=Counter(x[4]for x in events[1:] if x[2].startswith(lang))
 count=sum(bool(re.search(r'reference '+lang+r' true\b',m)) for _,m in raw['candidate']['phases'])
 print(lang,hits,count)
print('版位',Counter((x[0],x[5],x[6],x[8],x[10])for x in layout[1:]))
print('語意改變',[(i,r['vl'][1],r['candidate'][1])for i,r in enumerate(allrows,1) if r['vl'][1]!=r['candidate'][1]])
print('自然改變',[(i,r['vl'][2],r['candidate'][2])for i,r in enumerate(allrows,1) if r['vl'][2]!=r['candidate'][2]])
