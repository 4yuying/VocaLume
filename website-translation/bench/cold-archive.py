"""Read the six pre-existing cold-page reports. Never launch either engine."""
import json,statistics,sys
from pathlib import Path
D=Path(__file__).resolve().parents[1]
src=None
both={'V':[],'S':[]}
print('輪次\t啟動計時至操作\t四字初見\t完整首段\t原首屏\t整頁\t覆蓋數\tinit\tready\t初始化原生起點推估\t正文原生起點推估')
for name in ('V42','S42','S43','V43','V44','S44'):
 r=json.loads((D/'validation'/(name+'.json')).read_text())
 p=r['pages'][0]
 assert p['name']=='cold'and len(p['rows'])==2
 original=[v['orig']for v in p['rows']]
 if src is None:src=original
 assert src==original
 m=p['metrics']
 assert m['coverage']==m['total']==2 and m['full']==m['screen']
 assert all(v['visible']and v['prose']and v['orig']!=v['value'] and v['trace'][-1][0]==v['ms']for v in p['rows'])
 assert p['rows'][0]['ms']==m['first'] and max(v['ms']for v in p['rows'])==m['full']
 t=p['start']-r['clock']
 nums=[m[k]for k in ('preview','first','screen','full')]
 both[name[0]].append(nums)
 more=['NA']*4
 if name[0]=='V':
  times=[(a-t,b)for a,b in r['phases']if 0<=a-t<=m['full']+10]
  init,ready=[next(a for a,b in times if 'Model phase '+key+' 'in b)for key in ['init','ready']]
  jobs=[(a,b.split('native-timing ')[-1].split())for a,b in times if 'native-timing ' in b]
  assert [vals[0]for _,vals in jobs]==['1','2','3']
  more=[init,ready]+[round(at-int(vals[5])/1000,3)for at,vals in jobs[:2]]
 print(name,t,*nums,m['coverage'],*more,sep='\t')
for engine,rows in both.items():
 print(engine+' 中位','NA',*map(statistics.median,zip(*rows)),2,*(['NA']*4),sep='\t')
