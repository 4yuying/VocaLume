"""Supplement only the three preidentified warning sessions, in reverse order. Keep all earlier records."""
from separate import *
from stats import *
supp=q/'supplement'
if not supp.exists():observer(supp)
assert manifest()==read(R/'分解封存.json')
assert {str(p.relative_to(supp)):sha(p)for p in [supp/'input.json',*supp.rglob('*.mjs')]}==read(D/'validation/語境四/凍結.json')['timing']
assert {x[1]for x in list(csv.reader((R/'單項明細.tsv').open(),delimiter='\t'))[1:]if int(x[-2])}=={'011','100','110'}
for i,arm in enumerate(['110','100','011'],1):
 configure('candidate' if arm[0]=='1' else 'q8');t.variant=q/('gate'+arm[1:])
 r=t.run(supp,'alt-'+arm,'candidate','timing')
 assert all(p['metrics']['coverage']==p['metrics']['total'] and not p['diff']for p in r['pages'])
 assert any('Model phase page-cache '+('f16'if arm[0]=='1'else'q8')in m for _,m in r['phases'])
 print(arm,[p['metrics']['full']for p in r['pages']],flush=True)
assert manifest()==read(R/'分解封存.json')
backup(supp,'壓力補測原始')
