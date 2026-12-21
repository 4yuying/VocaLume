"""Audit the fixed development set. Do not combine it with the untouched blind review."""
import csv,os,json,difflib,subprocess
from pathlib import Path
v=Path('validation')
w=Path(os.environ['W'])
c=w/'web-candidate9'
q=w/'quality-dev'
for tag in ['dev','extra']:
 subprocess.run(['shasum','-a','256','-c',str(v/('context-'+tag+'-before.txt'))],check=True)
changes=['extension/'+f for f in ['reader/text-tools.js','reader/content.js','background.js','reader-background.mjs','tests/page-group.test.mjs']]+['desktop-app/src/'+f for f in ['engines/types.ts','engines/translator/LlamaWorkerTranslator.ts','main/extension-companion.ts','main/slm-worker.ts','main/plamo-3-prompt.ts','main/page-heading.test.ts']]
patch=Path('修訂/增量/直連候選-英文標題實驗.patch')
diff=[]
for name in changes:
 old=c/name
 new=q/name
 diff.append('diff --git a/'+name+' b/'+name+'\n')
 if not old.exists():diff.append('new file mode 100644\n')
 diff.extend(difflib.unified_diff(old.read_text().splitlines(True)if old.exists()else [],new.read_text().splitlines(True),fromfile='a/'+name if old.exists()else '/dev/null',tofile='b/'+name))
patch.write_text(''.join(diff))
subprocess.run(['git','-C',str(c),'apply','--check',str(patch.absolute())],check=True)
for tag in ['','extra-']:
 audit=json.load(open(v/('context-'+tag+'audit.json')))
 assert all(r['same'] and r['vChunks']==r['sChunks'] and len(r['vChunks'])==1 for r in audit)
sources=[row for group in ['dev','extra']for row in json.load(open('bench/quality/'+group+'.json'))if row[0]=='en']
data=[]
for file in ['heading-candidate','heading-heading1']:
 d=json.load(open(v/(file+'.json')))
 assert not d.get('error') and not d['errors'] and set(d['network'])=={'https://example.invalid/fixture'} and not d['requests'] and 'org.jtl.companion' in d['native']['started']
 p=d['pages'][0]
 assert not p['diff'] and p['metrics']['coverage']==29
 data.append({r['k']:r for r in p['rows']})
common=['01','01','11','11','11','01','11','11','11','00','11','01','11','11']
context=common.copy();context[9:12]=['01','01','11']
scores=[common,context]
out=[['序','標題','原文','指定要點一','指定要點二','原版','分','標題語境','分']]
for i,(_,title,original,a,b)in enumerate(sources):
 left,right=[r['p'+str(i)]for r in data]
 assert left['orig']==right['orig']==original
 out.append([str(i+1),title,original,a,b,left['value'],common[i],right['value'],context[i]])
with open(v/'標題語境實機.tsv','w',newline='')as f:csv.writer(f,delimiter='\t').writerows(out)
print([sum(r.count('1')for r in s)for s in scores])
