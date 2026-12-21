from stats import *
backup(q/'extra','補測原始')
r=read(q/'extra/4-sak.json')
three=[read(clock/(str(i)+'-sak.json'))for i in (1,2,3)]
out=[['頁','補測首段','補測首屏','補測整頁','補測首段後','覆蓋','總數','還原','相對程序起點開始','相對程序起點完成','有重疊取樣（前後各寬限2.5秒）','S124首段','S124首屏','S124整頁','S124首段後']]
for i,p in enumerate(r['pages']):
 assert all([x['orig']for x in p['rows']]==[x['orig']for x in z['pages'][i]['rows']]for z in three)
 start=p['start']-r['clock'];end=start+p['metrics']['full']
 vals=[metrics(z['pages'][i])[1:5]for z in [*three[:2],r]]
 out.append([p['name'],*metrics(p)[1:8],start,end,sum(z[2]>0 and start-2500<=z[0]<=end+2500 for z in r['activity']),*[median(v)for v in zip(*vals)]])
put('補測與敏感度.tsv',out)
for x in out[1:]:print(*x)
