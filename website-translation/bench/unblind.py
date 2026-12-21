"""Run once only after the independent scores have been fixed."""
import sys,json,csv,os,hashlib
from pathlib import Path
root=Path(__file__).resolve().parents[1]
os.chdir(root)
if len(sys.argv)!=2:raise SystemExit('Supply the completed score sheet')
grades=Path(sys.argv[1])
if not grades.is_file() or grades.stat().st_size<10:raise SystemExit('Missing scores')
packet=Path('validation/匿名評分.tsv')
assert hashlib.sha256(packet.read_bytes()).hexdigest()==Path('validation/匿名表雜湊.txt').read_text().split()[0]
private=Path((Path(os.environ.get('W','/Volumes/VLWeb471'))/'blind-last').read_text().strip())
key=json.loads((private/'key.json').read_text())
rows=list(csv.reader(packet.open(),delimiter='\t'))[1:]
assert len(key)==len(rows)==28
raw={e:json.loads((private/(e+'.json')).read_text()) for e in ['sak','vl']}
identities={'sak':'Sakutto','vl':'VocaLume'}
for engine,report in raw.items():
 entries=[r for p in report['pages'] for r in p['rows']]
 assert len(entries)==28
 for (i,source,*versions),record in zip(rows,entries):
  assert record['orig']==source
  assert (record['value'] or '（無譯文）')==versions[key[i].index(engine)]
output=Path('validation/評分後對照.tsv')
with output.open('x',newline='') as f:
 w=csv.writer(f,delimiter='\t',lineterminator='\n')
 w.writerow(['編號','①','②'])
 for i,*rest in rows:w.writerow([i,*[identities[k] for k in key[i]]])
