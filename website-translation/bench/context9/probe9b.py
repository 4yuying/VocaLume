"""Unsealed articles from rounds 5-7, now development material only."""
from probe9 import *
def articles():
 out=[]
 r5=read(D/'bench/context5/articles.json');key=list(csv.reader((D/'validation/語境五/逐段解盲.tsv').open(),delimiter='\t'))[1:]
 r6=list(csv.reader((R/'逐句對照.tsv').open(),delimiter='\t'))[1:]
 r7=list(csv.reader((Y/'maple/逐句對照.tsv').open(),delimiter='\t'))[1:]
 titles=[r[2]for r in list(csv.reader((Y/'maple/新文章.tsv').open(),delimiter='\t'))[1:]]
 for j,a in enumerate(r5):out.append(('5',a['lang'],a['title'],[(r[1],r[8],r[12]+r[16])for r in key[j*9:j*9+9]]))
 for j in range(4):
  g=r6[j*9:j*9+9];out.append(('6',g[0][1],g[0][2],[(r[3],r[14],r[15]+r[16]+r[17])for r in g]))
  g=r7[j*9:j*9+9];out.append(('7',g[0][1],titles[j*9],[(r[2],r[7],r[10])for r in g]))
 return out
def run(label):
 rows={};miss=[]
 with Decoder(label,X/'ui-proof7')as m:
  n={}
  for rd,lang,title,items in articles():
   P=[i[0]for i in items];off=n.get(rd,0);n[rd]=off+9
   G=groups(P);res={}
   solo=[None]*9
   for name in ('pack4','pack4ctx','titlectx'):
    vals=[]
    for g in G:
     ctx=''
     if name!='pack4'and g[0]:ctx=P[g[0]-1]
     if name=='titlectx':ctx=(title+'\n'+ctx).strip()
     got=pack(m,[P[i]for i in g],lang,ctx)
     if got is None:miss.append((name,rd,off+g[0]+1));got=[one(m,P[i],lang,ctx)for i in g]
     vals+=got
    res[name]=vals
   for g in G:
    for i in g:rows[f'{rd}-{off+i+1}']=dict(lang=lang,src=P[i],sak=items[i][1],score=items[i][2],size=len(g),**{k:v[i]for k,v in res.items()})
 save(X/'runs'/(label+'.json'),dict(rows=rows,miss=miss));print('miss',miss)
 N=lambda s:''.join(s.split())
 for rd in '567':
  q=[v for k,v in rows.items()if k[0]==rd];print(rd,'exact Sakutto',sum(N(v['pack4'])==N(v['sak'])for v in q),len(q),'packed',sum(v['size']>1 for v in q))
if __name__=='__main__':run(sys.argv[1])
