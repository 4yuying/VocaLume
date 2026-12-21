"""Create small, independent patches. Never write to the integration tree."""
from pathlib import Path
import sys,os,difflib,subprocess,hashlib
base=Path(os.getenv('DESIGN_BASE','/Volumes/VLDesign471/metal'))
work=Path(os.getenv('W','/Volumes/VLWeb471'))/'quote-check'
dest=Path(__file__).resolve().parents[1]/'修訂/增量'
def make(name,files):
 parts=[]
 for f in files:
  rel='extension/'+f
  old,new=base/rel,work/rel
  before=old.read_text() if old.exists() else ''
  assert before!=new.read_text()
  parts.append('diff --git a/'+rel+' b/'+rel+'\n')
  if not old.exists():parts.append('new file mode 100644\n')
  parts.extend(difflib.unified_diff(before.splitlines(True),new.read_text().splitlines(True),fromfile='a/'+rel if old.exists() else '/dev/null',tofile='b/'+rel))
 p=dest/(name+'.patch')
 data=''.join(parts)
 if p.exists():assert p.read_text()==data
 else:p.write_text(data)
 subprocess.run(['git','-C',str(base),'apply','--check','--whitespace=error',str(p)],check=True)
 print(p,hashlib.sha256(p.read_bytes()).hexdigest())
for name in sys.argv[1:]:
 make(name,{'引文驗證':['translation-policy.mjs','tests/quoted-definition.test.mjs'],
            '正式正文姓名':['reader-background.mjs','tests/editorial-name.test.mjs'],
            '短標籤換行':['reader/content.js','reader/content.css']}[name])
