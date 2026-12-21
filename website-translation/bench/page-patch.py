from pathlib import Path
import hashlib,subprocess,difflib,os,sys
root=Path(os.environ['W'])/'web-candidate9'
out=Path(os.environ['D'])/'修訂/增量'/sys.argv[1]
files=['extension/'+f for f in ['tests/page-group.test.mjs','background.js','reader-background.mjs','reader/content.js']]
files+=['desktop-app/scripts/'+f for f in ['build-plamo-metal.cjs','build-provenance.cjs','plamo-page.mm']]
files+=['desktop-app/src/'+f for f in ['engines/types.ts','engines/translator/LlamaWorkerTranslator.ts','main/slm-worker.ts','main/extension-companion.ts','main/worker-pool.ts','main/page-metal.ts','main/page-pair.ts','main/page-pair.test.ts']]
diff=[]
for name in files:
 p=root/name;b=root/'src-base'/name
 old=b.read_text() if b.exists() else ''
 if p.read_text()==old:continue
 diff.append('diff --git a/'+name+' b/'+name+'\n')
 if not b.exists():diff.append('new file mode 100644\n')
 diff.extend(difflib.unified_diff(old.splitlines(True),p.read_text().splitlines(True),fromfile='a/'+name if b.exists() else '/dev/null',tofile='b/'+name))
blob=''.join(diff)
if out.exists():assert out.read_text()==blob
else:out.write_text(blob)
for base in [root/'src-base',Path('/Volumes/VLDesign471/candidate9')]:
 if base.exists():subprocess.run(['git','-C',str(base),'apply','--check','--whitespace=error',str(out)],check=True)
print(len(files),hashlib.sha256(out.read_bytes()).hexdigest(),out)
