from pathlib import Path
import hashlib,os
os.chdir(Path(__file__).resolve().parents[1])
files=[p for d in ('bench','release','validation','source/extension','修訂','建置9','直連候選') for p in Path(d).rglob('*') if p.is_file() and not any(part.startswith('.') for part in p.parts)]
files+=list(Path('.').glob('*.md'))+list(Path('.').glob('*.patch'))
with open('SHA256SUMS.txt','w') as f:
 for p in sorted(files):f.write(hashlib.sha256(p.read_bytes()).hexdigest()+'  '+str(p)+'\n')
