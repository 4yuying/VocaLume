"""Do not open prior to unmasking. Check translation and effect attribution against a DOM capture."""
from stats import *
assert (R/'評分封存.txt').exists()and(R/'逐列鍵.json').exists()
def table(file):
 with (R/file).open() as f:return list(csv.DictReader(f,delimiter='\t'))
raw=table('逐段解盲.tsv')
logs=table('前文送達.tsv')
def hit(k,n):return next(v['前文']for v in logs if v['版本']==k and int(v['題'])==n)
def pts(z,k):return z[k+'語意'].count('1')
def nat(z,k):return int(z[k+'自然'])
v='語境五'
s=[['語言','範圍','相較','樣本','候選語意','對手語意','語意增加','語意減少','要點一增一減','兩項全對','對手全對','候選自然','對手自然','自然增加','自然減少','同文','候選前文','對手前文']]
for k in ('語境四','語境三','Sakutto'):
 for lang,rows in [('英文',raw[:18]),('日文',raw[18:])]:
  groups={'全語':rows,'候選命中':[r for r in rows if hit(v,int(r['題']))],'候選未命中':[r for r in rows if not hit(v,int(r['題']))]}
  if k=='語境四':groups['原含標題']=[r for r in rows if hit(k,int(r['題'])).startswith('topic')]
  for tag,a in groups.items():
   if not a:continue
   def sums(fn):return [sum(fn(z,l)for z in a) for l in (v,k)]
   def changed(fn):
    return [','.join(z['題'] for z in a if sign*(fn(z,v)-fn(z,k))>0)for sign in [1,-1]]
   s.append([lang,tag,k,len(a),*sums(pts),*changed(pts),','.join(z['題'] for z in a if pts(z,v)==pts(z,k)and z[v+'語意']!=z[k+'語意']),*sums(lambda z,l:pts(z,l)==2),*sums(nat),*changed(nat),sum(z[v]==z[k]for z in a),sum(bool(hit(v,int(z['題'])))for z in a),sum(bool(hit(k,int(z['題'])))for z in a)if k!='Sakutto'else''])
put('命中與得失.tsv',s)
for row in s[1:]:
 if row[1]=='全語' or row[2]=='語境四':print(*row,sep='|')
