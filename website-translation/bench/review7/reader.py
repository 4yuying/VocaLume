"""A local, dependency-free view. No external requests, storage or accounts."""
from pathlib import Path
import sys,json,base64
from checks import table,read,locked,velocity
def make(p):
 locked(p);velocity(p)
 t=table(p/'逐句對照.tsv')
 f=read(p/'候選封存.json')
 score=table(p/'分數.tsv')[1:]
 letters=read(p/'解盲.json')
 source=table(p/'新文章.tsv')[1:]
 roles=['v6',f['primary'],'sak']
 titles=['第六輪策略','VocaLume 研究版','Sakutto 1.15.2']
 data=[]
 for i,r in enumerate(t[1:]):
  which=letters[i]
  data.append(dict(i=i+1,lang=r[1],title=source[i][2],source=r[2],items=r[3:5],values=r[5:8],scores=r[8:11],note=r[11],order=['ABC'[which.index(k)]for k in roles]))
 selected=5 if f['primary']=='f16'else 6
 times=[]
 for r in table(p/'測速/中位數.tsv')[1:]:
  times.append(dict(label=r[0],values=[r[4],r[selected],r[7]],diff=[r[8],r[9]],historical=[r[1],r[3]],kv=r[5:7]))
 mem=table(p/'測速/記憶體.tsv')[2:4]
 stable=table(p/'測速/穩定度.tsv')[1:]
 kv=dict(rss=[round(float(x[1]),1) for x in mem],unstable=[x[4]for x in mem],n=len(stable),changes=sum(int(x[-1])for x in stable))
 assert all(int(r[5])==len(stable)for r in mem)
 layout=[v for v in table(p/'功能/實機版位總表.tsv')[1:]if v[0]in ('第七輪','Sakutto')]
 assert len(layout)==6
 shots=['data:image/png;base64,'+base64.b64encode((p/f'功能/畫面/{n}-雙語-320.png').read_bytes()).decode('ascii')for n in ['VocaLume','Sakutto']]
 pack=json.dumps(dict(titles=titles,data=data,score=score,times=times,kv=kv,layout=layout,shots=shots,primary=f['primary'].upper(),id=f['name']),ensure_ascii=False,separators=(',',':')).replace('<',r'\u003c')
 text=(Path(__file__).parent/'reader.html').read_text()
 assert text.count('{{DATA}}')==1
 out=p/'逐段查閱.html'
 final=text.replace('{{DATA}}',pack)
 if out.exists():assert out.read_text()==final
 else:out.write_text(final)
 print(out.name,len(data),len(times))
if __name__=='__main__':make(Path(sys.argv[1]))
