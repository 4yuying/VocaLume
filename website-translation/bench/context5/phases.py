from stats import *
cases=[['輪','版本','準備至命令','命令至原生工作器初始化','工作器到解碼器就緒','解碼器就緒至自檢完','就緒至完成首段','命令至完成首段','測試腳本至完成首段','命令期間CPU中位','期間最高','壓力警告','外部程序樣本','樣本數']]
with (R/'冷啟動拆分.tsv').open()as f:
 for z in list(csv.reader(f,delimiter='\t'))[1:]:
  i,title=z[:2];key={'語境四':'contrast','語境五':'candidate','Sakutto':'sak'}[title]
  r=read(clock/(i+'-'+key+'.json'));s=int(z[7]);first=int(z[2])
  cache=next((u-s for u,v in r['phases'] if 'Model phase page-cache 'in v),None)
  cpu=[int(a[1])for a in r['activity']if a[0]>=s and r['clock']+a[0]<=r['pages'][-1]['start']+r['pages'][-1]['metrics']['full']]
  split=[int(z[3]),cache-int(z[3]),int(z[4])+int(z[3])-cache,int(z[6])]if cache else ['']*4
  if split[0]!='':assert sum(split)==first
  cases.append([i,title,s,*split,first,s+first,median(cpu) if cpu else '',max(cpu,default=''),*z[9:12]])
assert len(cases)==10
put('冷頁含準備.tsv',cases)
for tag in ['語境四','語境五','Sakutto']:
 sample=[r for r in cases if r[1]==tag]
 print(tag,[median(x[j]for x in sample) if sample[0][j]!=''else '-' for j in range(2,9)],'warnings, external',[sum(int(x[j])for x in sample)for j in (11,12)])
