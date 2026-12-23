"""Development comparisons only. Never accepts frozen sources as input."""
from trial7 import *
reference()
import formal,stages
formal.B=stages.B=X
def view(labels):
 rows=[['測次','壓力峰值','其他推論峰值','CPU峰值','RSS峰值MiB']+formal.columns()]
 for label in labels:
  p=X/'runs'/(label+'-load.json')
  if not p.exists():continue
  try:
   a=read(p)['during']
   result=read(X/'runs'/(label+'.json'))
   formal.checks(result,label)
   values=formal.values(label)
   pmax=max(x[2]for x in a)
   print(label,'ok'if pmax==1 else 'pressure',*map(lambda i:values[i],(4,7,9,12,14,17,18,21,22,23,24,25)),flush=True)
   rows.append([label,pmax,max(x[3] for x in a),max(x[1]for x in a),round(max(x[4]for x in a)/1024,1)]+values)
  except Exception as e:
   print(label,'excluded',type(e).__name__,flush=True)
 return rows
def speed(prefix,arms,tries=1):
 labels=[]
 for n in range(tries):
  for label in arms[n:]+arms[:n]:
   tag,*rest=label.split(':')
   key=f'{prefix}{n+1}-{tag}'+('-q8'if rest else'')
   labels.append(key)
   try:
    if not (X/'runs'/(key+'-load.json')).exists():
     launch(key,tag,kv='q8'if rest else'f16')
    view([key])
   except Exception as e:print('Failed',key,type(e).__name__,flush=True)
 rows=view(labels)
 if len(rows)>1:tsv(Y/'開發'/(prefix+'-測速.tsv'),rows)
def compare(prefix,tags,doc):
 source=Q/['development.json','development-b.json','development-c.json'][doc-1]
 for tag in tags:
  label=f'd{doc}{prefix}-{tag}'
  if (X/'runs'/(label+'-load.json')).exists():continue
  try:launch(label,tag,'blind',source=source)
  except Exception as e:print(label,type(e).__name__,flush=True)
def ablations(prefix):
 for arm in ['tight','compact','age','place','shift','topic']:
  for idx in ([1,2] if arm in ('tight','compact','place') else [2] if arm=='age'else[1]):
   compare(prefix,['sense-'+arm],idx)
if __name__=='__main__':
 mode,*args=sys.argv[1:]
 if mode=='speed':speed(args[0],args[1].split(','),int(args[2])if len(args)>2 else 1)
 if mode=='view':view(args)
 if mode=='compare':compare(args[0],args[1].split(','),int(args[2]))
 if mode=='factors':ablations(args[0])
