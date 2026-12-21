from stats import *
out=[['批次','輪','版','命令到App','收到到開始載入','載入到就緒','含自檢','就緒到首完整','首個完整正文','App至可見','取樣CPU中位','取樣上限','外部程序樣本','最大取樣間距']]
for stage,path,n,labels in [('開發',work,0,{'q8':'Q8','candidate':'F16'}),('上輪',R.parent/'語境三/交錯原始',3,{'vl':'原雙路','candidate':'語境三'}),('中斷',q/'clock',2,{'contrast':'語境三','candidate':'語境四'}),('交錯',clock,3,{'contrast':'語境三','candidate':'語境四','sak':'Sakutto'})]:
 for i in (range(1,n+1) if n else [0]):
  for arm,name in labels.items():
   file=path/((str(i)+'-' if i else '')+arm+'.json')
   if not file.is_file():continue
   r=read(file)
   if r.get('error') or len(r['pages'])<6:continue
   a=r['activity']
   if not a:continue
   p=r['pages'][0];first=p['metrics']['first'];start=p['start']-r['clock']
   elapsed=[None]*5
   if arm!='sak':
    m=r['headingAudit']['rows'][0]['at']-p['start']
    ini,ready=[next(t-start for t,z in r['phases']if 'Model phase '+token+' 'in z)for token in ('init','ready')]
    elapsed=[m,ini-m,ready-ini,startup(r)[1],first-ready]
    assert sum(elapsed[:3])+elapsed[4]==first
   out.append([stage,i,name,*elapsed,first,(first-m if arm!='sak'else None),median(z[1]for z in a),max(z[1]for z in a),sum(z[2]>0 for z in a),max([b[0]-a0[0] for a0,b in zip(a,a[1:])]or[0])])
put('啟動與收件.tsv',out)
for row in out[1:]:
 if row[0]!='中斷':print(*row)
