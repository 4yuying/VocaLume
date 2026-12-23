from lab import *
from variants import make
from native import install
# Leave all five rounds unchanged. Keep CPU-heavy compilation separate from the comparisons.
def prepare():
 for tag in ['control','short','start','joint']:
  install('t'+tag,'timing',original='d'+tag)
 make('sleadin',schedule='leadin')
 make('sleadall',schedule='leadall')
 make('sleadtitle',schedule='leadtitle')
 make('slead2',schedule='lead2')
def study(rows,strict=False):
 for key,web,app in rows:
  done=B/'runs'/(key+'-ok')
  if done.exists():continue
  r=run(key,web,app=app,strict=strict)
  a=read(B/'runs'/(key+'-load.json'))['during']
  print(key,[p['metrics']['full']for p in r['pages'][:4]],'peak',max(z[2]for z in a),'others',max(z[3]for z in a),flush=True)
  done.write_text(web+' '+app)
if __name__=='__main__':
 check()
 prepare()
 study([('study-'+n,web,app)for n,web,app in [
   ('ref','base','ntiming'),('leadin','sleadin','ntiming'),('order','spack','ntiming'),
   ('econtrol','base','tcontrol'),('title','sshort','tshort'),('tight','sall','tshort'),
   ('start','base','tstart'),('head','sjoint','tjoint'),('leadt','sleadtitle','tjoint'),
   ('lead2','slead2','tjoint'),('leadall','sleadall','tjoint'),('both','sall','tjoint')]])
