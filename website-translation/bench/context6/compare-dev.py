from measure import *
def report():
 labels=sorted({f.name[4:-3].split('-b-')[0] for f in (B/'runs').glob('dev-*-ok') if f.name.endswith('-ok')and not f.name.endswith('-b-ok')})
 result=[];summary=[]
 for n in labels:
  if n in ('solo','legacy','oldapp'):continue  # Separate transport/decoder checks in functional_report.py.
  if not all((B/'runs'/('dev-'+n+tag+'-ok')).exists()for tag in ['','-b']):continue
  totals=[0,0,0,0];edits=[0,0]
  for suffix in ['','-b']:
   key='dev-'+n+suffix
   r=read(B/'runs'/(key+'.json'));base=read(B/'runs'/('dev-base'+suffix+'.json'))
   for lang,i in [('en',1),('ja',2)]:
    seen=0
    for row,b in zip(r['pages'][i]['rows'][1:],base['pages'][i]['rows'][1:]):
     assert row['orig']==b['orig']
     digest=hashlib.sha256(row['orig'].encode()).hexdigest()
     audit=[a for a in r['headingAudit']['rows'] if a['textHash']==digest]
     assert len(audit)==1,(key,row['k'],len(audit))
     a=audit[0]
     seen+=int(bool(a['headingHash']))
     edits[i-1]+=int(row['value']!=b['value'])
     result.append([key,lang,row['k'],row['orig'],a['group'],a['headingHash'] or '',b['value'],row['value'],row['value']!=b['value']])
    received=sum('reference '+lang+' true'in s for _,s in r['phases'])
    assert seen==received,(key,lang,seen,received)
    totals[i-1]+=seen
    totals[1+i]+=sum(1 for x in r['headingAudit']['rows'] if x['group'] and x['direction']==lang+'-zh')
  summary.append([n,*totals,*edits])
 tsv(R/'開發題逐句.tsv',[['測次','語言','段','原文','可配對','前文 SHA256','第五輪','候選','變動']]+result)
 tsv(R/'開發題命中.tsv',[['方案','英前文','日前文','英分組含附加頁','日分組含標題','英變動','日變動']]+summary)
 print(summary)
if __name__=='__main__':report()
