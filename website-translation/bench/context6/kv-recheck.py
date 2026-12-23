from lab import *
check()
for i,arm in enumerate(['base','base-q8','base-q8','base','base','base-q8']):
 key='kvR%d'%i
 if (B/'runs'/(key+'-ok')).exists():continue
 r=run(key,arm)
 load=read(B/'runs'/(key+'-load.json'))['during']
 print(key,arm,[p.get('metrics',{}).get('full',p.get('ms')) for p in r['pages']],max(s[4] for s in load),max(z[2] for z in load),flush=True)
 (B/'runs'/(key+'-ok')).write_text(arm)
