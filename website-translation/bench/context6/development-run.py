from lab import *
check()
for arm in sys.argv[1:]:
 for trial in ('','-b'):
  key='dev-'+arm+trial
  if (B/'runs'/(key+'-ok')).exists():continue
  r=run(key,arm,'dev',inputs=C/('development'+trial+'.json'),strict=False)
  print(key,[p['metrics']['full'] for p in r['pages'] if 'metrics'in p],sum('reference ja true' in x for _,x in r['phases']),flush=True)
  (B/'runs'/(key+'-ok')).write_text(arm)
