"""Grade only the anonymized labels, then seal and unmask the four independent permutations."""
from compare import *
from stats import *
from collections import Counter
def masked():
 a=[l.split('\t')for l in public.read_text().splitlines()]
 c=[l.split('\t')for l in (R/'要點.tsv').read_text().splitlines()]
 assert len(c)==len(a)==36
 for j,(z,v) in enumerate(zip(a,c)):
  assert z[0]==v[0]==str(j+1) and len(z)==6
  yield [*z[:2],*v[1:],*z[2:]]
def seal():
 rows=(R/'盲評.tsv').read_text().splitlines()
 assert len(rows)==36
 graded=[]
 for i,(line,answer) in enumerate(zip(rows,masked()),1):
  n,score,nat,note=line.split('\t')
  assert str(i)==n
  points=score.split()
  assert len(points)==len(nat)==4 and set(points)<={'11','10','01','00'} and set(nat)<={'0','1'}
  cache={}
  for txt,s,ok in zip(answer[4:],points,nat):
   if txt in cache and cache[txt]!=(s,ok):raise ValueError((i,txt))
   if not txt:assert s=='00'and ok=='0'
   cache[txt]=s,ok
  graded.append(dict(id=i,score=points,natural=list(map(int,nat)),remark=note))
 save(R/'評分.json',graded)
 with (R/'評分封存.txt').open('x')as f:
  for path in (public,bundle,R/'盲評.tsv',R/'評分.json',R/'事前雜湊.txt',blind/'hashes.json',Path(__file__)):f.write(sha(path)+'  '+str(path)+'\n')
def reveal():
 for name in ['事前雜湊.txt','評分封存.txt']:
  for line in (R/name).read_text().splitlines():
   digest,p=line.split('  ',1);assert sha(D/p)==digest
 for n,h in read(blind/'hashes.json').items():
  assert sha((R if n in (bundle.name,public.name)else blind)/n)==h
 backup(blind,'盲測原始')
 labels={'vl':'語境三','candidate':'語境五','contrast':'語境四','sak':'Sakutto'}
 keys=read(blind/'key.json');raw={k:read(blind/(k+'.json'))for k in labels}
 code=dict(zip(labels,'vbas'));order=[''.join(code[k]for k in keys[str(j)])for j in range(1,37)]
 assert all(sorted(x)==list('absv')for x in order)
 if not (R/'逐列鍵.json').exists():save(R/'逐列鍵.json',order)
 assert order==read(R/'逐列鍵.json')
 print(json.dumps(order,separators=(',',':')))
 output=[['題','原文','要點一','要點二','匿名鍵',*labels.values(),*[x+'語意'for x in labels.values()],*[x+'自然'for x in labels.values()],'依匿名順序備註']]
 hit={};evidence=[['版本','篇','題','前文','分組','詞庫','前文指紋']];geo=[['版本','篇','數','標題',*fields,'分組數','前文數','引擎命中','雙路步數']]
 for k,r in raw.items():
  hit[k]={}
  parts=audit(r)
  for j,p in enumerate(r['pages']):
   geo.append([labels[k],j+1,len(p['rows']),p['rows'][0]['verbatim'],*metrics(p),*parts[j]])
  if k=='sak':continue
  ev=t.usage(r)
  assert ev==read(blind/(k+'-usage.json'))
  for z in ev:
   if z['id']=='h1':assert not z['context'];continue
   ident=int(z['id'])
   if z['context']:assert (ident-1)%9 and z['kind']and z['group']and not z['terms']
   assert ident not in hit[k]
   hit[k][ident]=z['kind']or''
   evidence.append([labels[k],z['page'],ident,z['kind']or'',int(z['group']),int(z['terms']),z['context']or''])
  assert len(hit[k])==36
 put('前文送達.tsv',evidence);put('盲測版位.tsv',geo)
 data=[]
 for j,(row,g)in enumerate(zip(masked(),read(R/'評分.json'))):
  n=j+1;values={}
  for x,k in enumerate(keys[str(n)]):
   r=raw[k]['pages'][j//9]['rows'][j%9+1]
   v=(r['verbatim']or'').replace('\r','').replace('\n','').replace('\t',' ')
   assert v==row[4+x] and r['orig']==row[1]and int(r['k'])==g['id']==n
   values[k]=v,g['score'][x],g['natural'][x]
  output.append([*row[:4],order[j],*[values[k][idx]for idx in range(3)for k in labels],g['remark']])
  data.append(values)
 put('逐段解盲.tsv',output)
 totals=[['範圍','版本','語意','滿分','整段','自然','段數','空白','整段前文','末句前文','相對語境三改善題','相對語境三退步題','與語境三同文數']]
 for region,lo,hi in [('天文台',0,9),('植物染',9,18),('泳池',18,27),('修船',27,36),('英文',0,18),('日文',18,36),('合計',0,36)]:
  points={}
  for k,v in labels.items():
   rows=[z[k]for z in data[lo:hi]]
   diff=[','.join(str(i+1) for i in range(lo,hi) if (data[i][k][1].count('1')-data[i]['vl'][1].count('1'))*mult>0) for mult in [1,-1]]
   count=Counter(hit[k].get(i+1)for i in range(lo,hi))
   stats=[sum(s.count('1')for _,s,_ in rows),2*len(rows),sum(s=='11'for _,s,_ in rows),sum(u for _,_,u in rows),len(rows),sum(not t0 for t0,_,_ in rows),count['whole']+count['topic-whole'] if k!='sak' else '',count['last']+count['topic-last'] if k!='sak' else '',*diff,sum(x[k][0]==x['vl'][0]for x in data[lo:hi])]
   totals.append([region,v,*stats])
   points[k]='/'.join(str(stats[o])for o in [0,2,3])
  print(region,*points.values())
 put('分數.tsv',totals)
 diff=[['比較','題號','前者命中','後者命中','同文','前者語意','後者語意','前者自然','後者自然']]
 for lang,a,b,idx in [('英文新版','candidate','contrast',range(18)),('日文新版','candidate','contrast',range(18,36))]:
  for i in idx:
   r=data[i];diff.append([lang,i+1,hit[a][i+1],hit[b][i+1],int(r[a][0]==r[b][0]),r[a][1],r[b][1],r[a][2],r[b][2]])
 put('觸發比較.tsv',diff)
if __name__=='__main__':
 if sys.argv[1]=='view':
  for idx,row in enumerate(masked(),1):
   if int(sys.argv[2])<=idx<=int(sys.argv[3]):print(idx,row[1],*row[2:4],*[str(j+1)+')'+v for j,v in enumerate(row[4:])],sep='\n')
 if sys.argv[1]=='seal':seal()
 if sys.argv[1]=='reveal':reveal()
