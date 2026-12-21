"""Progress without exposing identities, content, timing or outcomes."""
from pathlib import Path
import os,json
for phase in ('blind','clock'):
 p=Path(os.environ['W'])/'study4'/phase
 logs=list(p.glob('*.log'))
 def total(f):
  try: return len(json.loads(f.with_suffix('.json').read_text())['pages'])
  except (ValueError,FileNotFoundError):return 0
 print(phase,len(logs),sum(total(f)==(4 if phase=='blind'else 6) for f in logs),'complete')
