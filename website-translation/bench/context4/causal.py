"""Summarize fixed native probes. No model, browser or keys are opened."""
from stats import *
cases=['prior','separate','float','wave8','wave16','repeat16','repeat8']
table=[['序列','快取','執行','配對順序','延遲token','整組毫秒','識別','耗時毫秒','最小分差','位置','複檢','修正','譯文']]
sizes=[]
for case in cases:
 r=read(R/(case+'.json'));jobs=r['jobs']
 lines=[z for z in (q/'logs'/(case+'.log')).read_text().splitlines() if z.startswith('llama_kv_cache: size =')]
 for line in lines:sizes.append(case+'\t'+line)
 for j,row in enumerate(jobs):
  for k,v in row['results'].items():
   s=v['stats']
   table.append([case,r['quant'],j+1,'-'.join(map(str,row['order'])),row['delay'],row['ms'],k,int(s[3])/1000,*s[5:],v['output']])
 for k in ('58','51'):
  xs=[rr for rr in table if rr[0]==case and rr[6]==k]
  print(case,k,len(xs),len(set(rr[-1]for rr in xs)),sum('除夕'in rr[-1]for rr in xs),median(z['ms']for z in jobs if len(z['order'])==(4 if case in cases[3:] else 2)))
put('原生變因明細.tsv',table)
(R/'快取配置.txt').write_text('\n'.join(sizes)+'\n')
dest=R/'回歸';dest.mkdir(exist_ok=True)
for filename in ['ts.log','build.log','evidence4.log','vitest4.log']:
 shutil.copyfile(q/'logs'/filename,dest/filename)
backup(work,'開發原始')
out=[['快取','頁面',*fields,'分組','前文','指紋命中','雙路步數','初始化','自檢','外部取樣數']]
for label in ['q8','candidate']:
 r=read(work/(label+'.json'));a=audit(r)
 for idx,p in enumerate(r['pages']):
  out.append([('q8' if label=='q8' else 'f16'),p['name'],*metrics(p),*a[idx],*startup(r),sum(x[2]>0 for x in r['activity'])])
put('開發明細.tsv',out)
