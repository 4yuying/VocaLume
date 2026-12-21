"""Frozen products. Record the key separately until all 144 outputs have been graded."""
from lab import *
import secrets,hashlib,json,re
blind=q/'blind';clock=q/'clock';bundle=R/'凍結.json';public=R/'匿名.tsv';source=C/'articles.json'
files=[p for p in C.glob('*')if p.name in ('compare.py','lab.py','choice.py','helper.py','replay.inc','prose.inc','material.tsv','articles.json','prepare.py','clone.sh','test.sh','gates.test.mjs','excerpt.test.mjs','prose.test.mjs','watchrun.py')]+[R/'要點.tsv',R/'評分規則.md',R/'事前雜湊.txt',t.C/'trial.py',t.Q/'three.py']
choice=q/'choice'
def inventory():
 ref=read(D/'validation/語境四/凍結.json')['files']
 out=[]
 for kind,name,h in ref:
  if kind=='vl':continue
  if kind=='contrast':
   loc=(W/'study3/final'/name[10:] if name.startswith('extension/') else W/'study3/product'/name)
   assert sha(loc)==h,name
   out.append(['vl',name,h])
  elif kind=='candidate':
   assert sha(prior/'product'/name)==h
   out.append(['contrast',name,h])
   actual=sha(choice/name)
   if name not in ['extension/reader/content.js','extension/reader/text-tools.js','VocaLume.app/Contents/Resources/bridge-scripts/bin/plamo-page']:assert actual==h,name
   out.append(['candidate',name,actual])
  else:
   assert kind=='sak'and sha(W/'sak'/name)==h
   out.append([kind,name,h])
 assert len(out)==1223
 return out
def collect(path,name,arm,phase):
 configure('candidate' if arm in ['candidate','contrast'] else 'q8')
 t.lab={'candidate':choice,'contrast':prior/'product','vl':W/'study3/product','sak':q/'product'}[arm]
 t.variant=W/'study3/final' if arm=='vl'else t.lab/'extension'
 if phase=='blind'and not(path/(name+'.json')).exists():t.idle(True)
 r=t.run(path,name,'sak' if arm=='sak'else'candidate',phase)
 if arm in ('candidate','contrast'):assert any('Model phase page-cache f16'in msg for _,msg in r['phases'])
 return r
def manifest():
 model()
 return {'cacheModes':{'candidate':'f16','contrast':'f16','vl':'q8'},'files':inventory(),'hashes':{str(p.relative_to(D)):sha(p)for p in files},
 'fixture':sha(W/'upstream/bench/pages/long-article.html'),'model':sha(Path(os.environ['M'])),
 'blind':{str(p.relative_to(blind)):sha(p)for p in [blind/'input.json',*blind.rglob('*.mjs')]},
 'timing':{str(p.relative_to(clock)):sha(p)for p in [clock/'input.json',*clock.rglob('*.mjs')]}}
def freeze():
 assert not bundle.exists() and not public.exists()
 for line in (R/'事前雜湊.txt').read_text().splitlines():
  h,n=line.split('  ',1);assert sha(D/n)==h
 blind.mkdir()
 t.source=source
 t.provision(blind,'blind')
 assert sha(blind/'input.json')==sha(source)
 scope=Path(t.speedlink.read_text())/'observer'
 prior=read(t.R/'交錯觀測修正.json')
 assert all(sha(scope/n)==v for n,v in prior['after'].items()) and sha(W/'upstream/bench/pages/long-article.html')==prior['fixture']
 shutil.copytree(scope,clock)
 m=manifest()
 assert m['timing']==prior['after']
 save(bundle,m)
 for path,seq in [(blind,['vl','candidate','contrast','sak']),(clock,['contrast','candidate','sak'])]:
  secrets.SystemRandom().shuffle(seq);save(path/'order.json',seq)
  save(path/'before.json',{'frozen':sha(bundle),'order':sha(path/'order.json')})
 print('候選、正式版、題目與觀測腳本封存完成',flush=True)
def check(path):
 assert read(path/'before.json')=={'frozen':sha(bundle),'order':sha(path/'order.json')}
 assert read(bundle)==manifest()
def content():
 assert not public.exists()
 check(blind)
 books=read(source)
 cols={}
 for arm in read(blind/'order.json'):
  cols[arm]=collect(blind,arm,arm,'blind')
  print(len(cols),'組匿名資料完成',flush=True)
 assert len({r['ua']for r in cols.values()})==1
 check(blind)
 code=inspect.getsource(t.three.packet).replace('(16 if diagnostic else 24)','36').replace('len(cols)==3','len(cols)==4').replace("'③']","'③','④']").replace('len(r)==5','len(r)==6')
 g={'secrets':secrets};exec(code,g)
 rows,titles,key=g['packet'](books,cols)
 assert len(rows)==37 and all(row[0]==i+1 for i,row in enumerate(rows[1:]))
 save(blind/'titles.json',titles);save(blind/'key.json',key)
 with public.open('x',encoding='utf8',newline='') as f:
  for row in rows[1:]:f.write('\t'.join(map(str,row))+'\n')
 save(blind/'hashes.json',{p.name:sha(p) for p in [public,bundle]+sorted(blind.glob('*.json'))})
 print('匿名表已完成',flush=True)
def timing():
 assert public.exists()
 check(clock)
 seq=read(clock/'order.json')
 for i in range(3):
  for j,arm in enumerate(seq[i:]+seq[:i]):
   collect(clock,str(i+1)+'-'+arm,arm,'timing')
   print(i*3+j+1,'次交錯完成',flush=True)
 check(clock)
if __name__=='__main__':
 for phase in sys.argv[1:]:{'freeze':freeze,'blind':content,'timing':timing}[phase]()
