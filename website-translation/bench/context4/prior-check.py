"""One pass with frozen candidate on study 3. No new rating of old material."""
from stats import *
assert (q/'finished').exists()
previous=R.parent/'語境三'
obs=q/'retention'
ref=C.parent/'context3/articles.json'
assert sha(ref)==read(previous/'凍結.json')['blind']['input.json']
check(clock)
if not obs.exists():
 obs.mkdir()
 t.source=ref
 t.provision(obs,'blind')
assert read(previous/'凍結.json')['blind']=={str(p.relative_to(obs)):sha(p)for p in [obs/'input.json',*obs.rglob('*.mjs')]}
report=collect(obs,'candidate','candidate','blind')
check(clock)
backup(obs,'舊題回放')
old=list(csv.reader((previous/'逐段解盲.tsv').open(),delimiter='\t'))[1:]
hits={int(z['id']):z['kind']or'' for z in t.usage(report)if z['id']!='h1'}
out=[['題','原文','語境三原譯','本次新譯','相同','前文','原較原雙路增分']]
for idx,p in enumerate(report['pages']):
 assert p['metrics']['coverage']==10 and not p['diff']
 for r in p['rows'][1:]:
  n=int(r['k'])
  prior=old[n-1]
  assert r['orig']==prior[1] and n==len(out)
  out.append([n,r['orig'],prior[6],r['verbatim'],int(r['verbatim']==prior[6]),hits[n],int(prior[10].count('1')>prior[9].count('1'))])
put('舊題回放.tsv',out)
print('Unchanged by language:',sum(x[4]for x in out[1:19]),sum(x[4]for x in out[19:]))
for row in out[1:]:
 if row[-1]or not row[4]:print(row[0],row[4],row[5],row[6],row[3])
