from lab import *
import csv
def tsv(file,rows):
 file.parent.mkdir(exist_ok=True,parents=True)
 with file.open('w',newline='') as f:csv.writer(f,delimiter='\t',lineterminator='\n').writerows(rows)
def observations(key,dest=None):
 folder=dest or B/'runs'
 r=read(folder/(key+'.json')); h=read(folder/(key+'-load.json')); a=h['during'];v=h['before']
 cols=['啟動至App','App到瀏覽器就緒','冷頁首段','冷頁完整','英首段','英首屏','英後續','英全文','日首段','日首屏','日後續','日全文','長頁首段','長頁首屏','長頁後續','長頁全文','一般暖機','快取','選取','忙碌','RSS MiB','啟動前CPU峰值','壓力最高','外部推論數']
 p=r['pages'];ph=dict((s,t)for t,s in r['phases'])
 startup=ph.get('companion ready',0)-ph.get('launch app',0)
 vls=[startup,ph['browser ready']-ph.get('companion ready',0),p[0]['metrics']['first'],p[0]['metrics']['full']]
 for j in [1,2,3]:
  m=p[j]['metrics']
  vls += [m['first'],m['screen'],m['full']-m['first'],m['full']]
 vls += [p[4]['metrics']['full'],p[5]['metrics']['full'],p[6]['ms'],p[7]['ms'],round(max(x[4]for x in a)/1024,1),max(x[1]for x in v[-5:]),max(x[2]for x in a),max(x[3]for x in a)]
 assert len(cols)==len(vls)
 return dict(zip(cols,vls))
def translated(r):
 return {(p['name'],str(row['k']),row['orig']):row['value'] for p in r['pages'][:5] for row in p.get('rows',[])}
def kv():
 labels=['kv'+seq+str(i) for seq in ('','R') for i in range(6)]
 arms={k:(B/'runs'/(k+'-ok')).read_text().replace('base-q8','Q8').replace('base','F16') for k in labels}
 rows={k:observations(k)for k in labels}
 outputs={k:translated(read(B/'runs'/(k+'.json'))) for k in labels}
 idx=list(outputs[labels[0]])
 assert all(set(idx)==set(o) for o in outputs.values())
 headers=list(rows[labels[0]])
 summary=[['趟次','類別']+headers]+[[k,arms[k]]+list(rows[k].values()) for k in labels]
 for run in ['原始','補測','全部低負載']:
  for name in ['Q8','F16']:
   keys=[k for k in labels if arms[k]==name and ((run=='原始' and 'R' not in k)or(run=='補測' and 'R'in k)or(run=='全部低負載' and rows[k]['壓力最高']==1 and rows[k]['外部推論數']==0))]
   summary.append([run+'中位數',name]+[stats.median(rows[k][h] for k in keys)for h in headers])
   print(run,name,len(keys),[summary[-1][headers.index(h)+2] for h in ['英後續','日後續','長頁全文','RSS MiB']],sum(len(set(outputs[k][i]for k in keys))>1 for i in idx),'changed across repeats')
 tsv(R/'KV逐趟.tsv',summary)
 tsv(R/'KV逐句.tsv',[['頁','段','原文']+[k+'-'+arms[k] for k in labels]]+[[*i]+[outputs[k][i] for k in labels]for i in idx])
 print('unique',len(idx),'changed',sum(len(set(outputs[k][i]for k in labels))>1 for i in idx))
if __name__=='__main__':kv()
