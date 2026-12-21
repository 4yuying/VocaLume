"""Full factorial. Entry criteria, observer and source pages are identical for all eight arms."""
from lab import *
import itertools
arms=['000','111','101','010','011','100','110','001']
assert sorted(arms)==[''.join(v) for v in itertools.product('01',repeat=3)]
folder=q/'factors';policy=R/'分解規則.md'
def edit(path,a,b):
 s=path.read_text();assert s.count(a)==1
 path.write_text(s.replace(a,b))
def manifest():
 ref=read(D/'validation/語境四/凍結.json')
 assert sha(Path(os.environ['M']))==ref['model']
 for k,n,h in ref['files']:
  if k=='candidate':assert sha(q/'product'/n)==h
 h={}
 for j in ['00','01','10','11']:
  p=q/('gate'+j)
  for n in ('reader/content.js','reader/text-tools.js'):
   h[j+'/'+n]=sha(p/n)
 assert h['11/reader/content.js']==sha(q/'product/extension/reader/content.js')
 assert h['11/reader/text-tools.js']==sha(q/'product/extension/reader/text-tools.js')
 assert {str(p.relative_to(folder)):sha(p)for p in [folder/'input.json',*folder.rglob('*.mjs')]}==ref['timing']
 return dict(plan=arms,scripts={p.name:sha(p)for p in [C/'clone.sh',C/'lab.py',C/'separate.py',C/'watch.py',policy]},prior=sha(D/'validation/語境四/凍結.json'),changed=h)
def setup():
 observer(folder)
 for x,y in itertools.product('01',repeat=2):
  path=q/('gate'+x+y)/'reader'
  if x=='0':edit(path/'content.js',"(direction === 'ja-zh' && !glossary.length && part.length >= 24)","false")
  if y=='0':edit(path/'text-tools.js',"if (!reference || direction !== 'en-zh' || reference.length > 100) return reference;","return reference;")
  for n in ('content.js','text-tools.js'):subprocess.run(['node','--check',str(path/n)],check=True)
 save(R/'分解封存.json',manifest())
def run():
 assert manifest()==read(R/'分解封存.json')
 for idx,arm in enumerate(arms,1):
  mode='candidate' if arm[0]=='1' else 'q8'
  configure(mode);t.variant=q/('gate'+arm[1:])
  r=t.run(folder,str(idx)+'-'+arm,'candidate','timing')
  assert any('Model phase page-cache '+('f16'if mode=='candidate'else'q8')in m for _,m in r['phases'])
  assert all(p['metrics']['coverage']==p['metrics']['total'] and not p['diff']for p in r['pages'])
  print(idx,arm,[(p['metrics']['first'],p['metrics']['full'])for p in r['pages'][1:4]],sum(v[2]>0 for v in r['activity']),flush=True)
 assert manifest()==read(R/'分解封存.json')
if __name__=='__main__':
 if not folder.exists():setup()
 run()
