import difflib,os,subprocess
from pathlib import Path
D=Path(__file__).resolve().parents[2]
W=Path(os.environ['W'])
before=W/'web-candidate9'
after=W/'study-context'
files=['extension/'+s for s in ['background.js','reader/content.js','reader/text-tools.js','reader-background.mjs','tests/page-group.test.mjs']]
files+=['desktop-app/src/'+s for s in ['engines/translator/LlamaWorkerTranslator.ts','engines/types.ts','main/extension-companion.ts','main/page-excerpt.ts','main/page-heading.test.ts','main/plamo-3-prompt.ts','main/slm-worker.ts']]
patch=D/'validation/語境二/相對原雙路-研究用.patch'
with patch.open('x')as out:
 for name in files:
  b=before/name;a=after/name
  s=b.read_text().splitlines(True)if b.exists()else []
  t=a.read_text().splitlines(True)
  assert s!=t
  out.writelines(difflib.unified_diff(s,t,fromfile='a/'+name if b.exists()else '/dev/null',tofile='b/'+name))
subprocess.run(['git','-C',str(before),'apply','--check',str(patch)],check=True)
print(len(files),'files, patch applies')
