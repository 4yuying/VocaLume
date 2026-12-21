from stats import *
meta=read(q/'probe-data.json')
out=[['次','類別','批','毫秒','核查','改判']]
result={};compare=[['次','類','送出順序','差異編號','原文輸出','重算輸出']]
for k in ['base','quick','reverse','control']:
 if not (R/(k+'.json')).exists():continue
 sample=read(R/(k+'.json'))['jobs']
 assert len(sample)==55
 result[k]={}
 for name in ('pair','stress','dev','solo'):
  groups=[r for r in sample if r['label']==name]
  out.append([k,name,len(groups),sum(g['ms']for g in groups),*[sum(int(z['stats'][i])for g in groups for z in g['results'].values()) for i in [-2,-1]]])
  print(*out[-1])
  for g in groups:
   for n,z in g['results'].items():result[k][name,str(g['order']),g['delay'],int(n)]=z['output']
if 'base' in result:
 data=[['題','來源','前句','標題','原段','末句輔助','標題輔助']]
 for idx,row in enumerate((C/'development.tsv').read_text().splitlines(),1):
  l,h,p,s,*_=row.split('\t')
  opts=[]
  for x in meta:
   if x['n']==idx:opts.append(next(v for (n,o,d,i),v in result['base'].items()if n=='dev'and i==x['id']))
  print(idx,*[z if z not in opts[:i]else '='for i,z in enumerate(opts)])
  data.append([idx,s,p,h,*opts,*['']*(3-len(opts))])
 if len(result)==4:
  for x,y in [('base','quick'),('control','reverse'),('base','control'),('quick','reverse')]:
   assert result[x].keys()==result[y].keys()
   for m,z in result[x].items():
    if z!=result[y][m]:
     compare.append([x+'→'+y,m[0],m[1],m[3],z,result[y][m]])
     print(*compare[-1])
  put('原生時間.tsv',out);put('原生差異.tsv',compare);put('語境開發對照.tsv',data)
