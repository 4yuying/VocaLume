"""CPU-only checks of the real queue code, dispatcher and local path."""
import json,subprocess as sp,sys
from pathlib import Path
H=Path(__file__).resolve().parent
sys.path.insert(0,str(H.parent))
import pack9
out={}
for m in 'BC':
 f=pack9.option([m]);out[m]=dict(js=f['extension/reader/content.js'],text=f['extension/reader/text-tools.js'],client=f['extension/reader-background.mjs'],back=f['extension/background.js'],taiwan=f['extension/taiwan-chinese.mjs'])
out['vendor']=str(pack9.pack8.X/'bridge8/candidate-5d2e90fda3cc/extension/vendor')
r=sp.run(['node','--no-warnings',str(H/'test.cjs')],input=json.dumps(out),text=True);sys.exit(r.returncode)
