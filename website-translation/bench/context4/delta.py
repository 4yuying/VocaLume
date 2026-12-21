"""Only compare two isolated sources. Never patch an installed App."""
from lab import *
import difflib
baseline=W/'study-context'
patch=R/'相對語境二-研究.patch'
changed=['extension/reader/content.js','extension/reader/text-tools.js','desktop-app/src/main/extension-companion.ts','desktop-app/src/main/slm-worker.ts','desktop-app/src/main/page-metal.ts']
lines=[]
for filename in changed:
 src=baseline/filename;dest=q/filename
 assert src.is_file()and dest.is_file() and sha(dest)!=sha(src)
 if filename.startswith('extension'):assert sha(dest)==sha(q/'product'/filename)
 lines.extend(difflib.unified_diff(src.read_text().splitlines(True),dest.read_text().splitlines(True),fromfile='a/'+filename,tofile='b/'+filename))
if not patch.exists():patch.write_text(''.join(lines))
assert patch.read_text()==''.join(lines)
subprocess.run(['git','-C',str(baseline),'apply','--check',str(patch)],check=True)
print(len(changed),sha(patch))
