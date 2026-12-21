from lab import *
import difflib
baseline=W/'study-context'
for tag,title in [('final','主候選'),('contrast','交叉對照')]:
 patch=R/('相對語境二-'+title+'.patch')
 changed=['extension/reader/content.js','desktop-app/src/main/extension-companion.ts','desktop-app/src/main/slm-worker.ts']
 with patch.open('x') as f:
  for filename in changed:
   src=baseline/filename
   dest=(q/tag/'reader/content.js') if filename.startswith('extension') else q/filename
   assert src.is_file() and dest.is_file() and sha(dest)!=sha(src)
   f.writelines(difflib.unified_diff(src.read_text().splitlines(True),dest.read_text().splitlines(True),fromfile='a/'+filename,tofile='b/'+filename))
 subprocess.run(['git','-C',str(baseline),'apply','--check',str(patch)],check=True)
 print(title,len(changed),sha(patch))
