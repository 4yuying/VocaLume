"""Inspect already finished observations without launching a model."""
from pathlib import Path
import os,json
p=Path(os.environ['W'])/'study4/rotation'
for f in sorted(p.glob('?-*.json')):
 if f.stem.endswith('usage'):continue
 r=json.loads(f.read_text())
 act=[t for t in r['activity'] if t[2]]
 print(f.stem,[(a['metrics']['first'],a['metrics']['full'],a['metrics']['coverage']) for a in r['pages']if 'metrics' in a], 'external',len(act),'err',bool(r.get('error')))
