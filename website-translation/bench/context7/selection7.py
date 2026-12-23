"""Finalize development evidence. Reject incomplete output even during development."""
from evidence import *
from devresults import dev
def summary():
 details=[['測次','段','原文','原條件','單項或組合','差異']]
 checks=[['測次','狀態','前文','來源 SHA256','結果 SHA256','壓力峰值','其他推論','與原條件相異段']]
 for di,options in [(1,['ui-terms','ui-sense']),(3,['ui-iso','ui-near','ui-terms','ui-sense'])]:
  base=read(X/f'runs/d{di}u2-ui-joined.json')
  old=[x for p in base['pages']for x in p['rows'][1:]]
  for opt in options:
   label=f'd{di}u3-{opt}'
   fp=X/('runs/'+label+'.json')
   rec=read(X/('runs/'+label+'-load.json'))
   r=check(read(fp),False,'blind')
   fixture_check(r,'blind')
   values=[x for p in r['pages']for x in p['rows'][1:]]
   total=0
   for a,b in zip(old,values):
    assert a['orig']==b['orig']
    diff=a['value']!=b['value'];total+=diff
    details.append([label,a['k'],a['orig'],a['value'],b['value'],diff])
   checks.append([label,rec['status'],sum(bool(x['headingHash'])for x in r['headingAudit']['rows']),rec['input'],sha(fp),max(i[2]for i in rec['during']),max(i[3]for i in rec['during']),total])
 out=Y/'開發'
 tsv(out/'詞義與否定對照.tsv',details)
 tsv(out/'詞義與否定測次.tsv',checks)
 rows=[['測次','頁面','首段後','前四個送入相對毫秒','同時最多','原生數','帶群組','解碼步數','多路步數','占比%','重算','相異位置','正文筆數']]
 each=[['測次','頁面','位置','原文','完稿','譯文','原文保留','與 DOM 一致','相異']]
 baseline={}
 for opt in ['sense','resume','side','flow']:
  label='admitui1-ui-'+opt;rec=read(X/('runs/'+label+'-load.json'))
  assert not rec['status'] and rec['arm']=='ui-'+opt
  r=check(read(X/f'runs/{label}.json'),False,'speed')
  fixture_check(r,'speed')
  timing=stages.timing_rows(label)
  for pi,p in enumerate(r['pages'][:6]):
   start=p['start'];stop=start+p['metrics']['full']
   active=set();peak=0;starts=[];diff=0
   for ts,stage,idx,*_ in timing:
    if ts<start-3 or ts>stop+4:continue
    if stage=='receive':active.add(idx);peak=max(peak,len(active));starts.append(round(ts-start,1))
    if stage in ('done','cancelled','limit','standard'):active.discard(idx)
   for x in p['rows']:
    addr=pi,x['k'],x['orig']
    if opt=='sense':baseline[addr]=x['value']
    changed=x['value']!=baseline[addr]
    each.append([label,p['name'],x['k'],x['orig'],x['ms'],x['value'],x['source']==x['orig'],x['verbatim'].strip()==x['value'].strip(),changed])
    diff+=changed
   if pi<5:
    d=stages.timeline(label)[pi]
    rows.append([label,p['name'],d[4],starts[:4],peak,d[6],d[7],*d[10:14],diff,len(p['rows'])])
 tsv(out/'排程與併行.tsv',rows)
 tsv(out/'排程逐段.tsv',each)
 for row in rows[1:]:
  if row[1]=='long':print(*row)
if __name__=='__main__':summary()
