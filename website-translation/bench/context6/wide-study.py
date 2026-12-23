from native import install
from variants import make
from lab import *
from measure import observations,translated,tsv
from stages import stage_tables
from pilot import one
def prepare():
 # Keep the Electron path stable across all entrance policies. Never edit this
 # bundle after freezing. Only the independent extension roots differ.
 install('window3','wide3',original='usensewide3')
 for tag,schedule in [('widelead','leadall'),('widelate','all')]:
  make(tag,'safe',schedule=schedule,width=3)
 make('safelate','safe',schedule='all')
def check_width(label):
 a=read(B/'runs'/(label+'.json'))
 out=[label]
 for p in a['pages']:
  if 'metrics' not in p or 'Cache' in p['name']:continue
  start=p['start'];end=start+p['metrics']['full']
  active=set();peak=0;parallel=0
  ticks=[]
  for row in open(B/'runs'/(label+'-native.tsv')):
   tm,ev,i,*_=row.split('\t');t=int(tm)/1000
   if start<=t<=end+2 and (ev=='receive' or ev in ('done','cancelled','standard','limit')) and i!='1':
    ticks.append((t,ev,i))
  for tm,ev,i in ticks:
   if ev=='receive':active.add(i)
   else:active.discard(i)
   peak=max(peak,len(active))
  out.append(peak)
 return out
def study():
 for name,web,app in [
  ('safe','safe','tsense'),('wideonly','safe','window3'),('widelead','widelead','window3'),
  ('widelate','widelate','window3'),('safelate','safelate','tsense')]:
  label='window-'+name
  done=B/'runs'/(label+'-ok')
  if done.exists():continue
  a=run(label,web,app=app,strict=False)
  print(check_width(label),[(x['metrics']['first'],x['metrics']['full']) for x in a['pages'][1:4]],flush=True)
  done.write_text(web+' '+app)
def report():
 keys=[p.name[:-3] for p in sorted((B/'runs').glob('window-*-ok'),key=lambda p:p.stat().st_mtime)]
 widths=[['測次','冷頁','英文','日文','長頁','短頁']];rows=[];diffs=[['測次','頁','段','原文','雙路','候選']]
 ref=translated(read(B/'runs/window-safe.json'))
 for k in keys:
  obs=observations(k)
  if not rows:rows.append(['測次']+list(obs)+['譯文差異'])
  other=translated(read(B/'runs'/(k+'.json')))
  assert other.keys()==ref.keys()
  edits=[x for x in ref if ref[x]!=other[x]]
  rows.append([k,*obs.values(),len(edits)])
  widths.append(check_width(k))
  diffs.extend([[k,*x,ref[x],other[x]]for x in edits])
 tsv(R/'英文併行.tsv',rows)
 tsv(R/'英日原生最高並行數.tsv',widths)
 tsv(R/'英文併行差異.tsv',diffs)
 stage_tables(keys,'併行')
if __name__=='__main__':
 if 'prepare' in sys.argv:prepare()
 if 'study' in sys.argv:check();study()
 if 'dev' in sys.argv:
  for web in ('widelead','widelate'):
   for suffix in ['','-b']:one(web,web,'window3',suffix)
 if 'report' in sys.argv:report()
