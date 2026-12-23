from lab import *
check()
order=['base-q8','base','base','base-q8','base-q8','base']
for i,arm in enumerate(order):
 key='kv%d'%i
 if (B/'runs'/(key+'-ok')).exists():continue
 r=run(key,arm,'speed')
 load=read(B/'runs'/(key+'-load.json'))['during']
 print(key,arm,[p.get('metrics',{}).get('full',p.get('ms')) for p in r['pages']],max(s[4] for s in load),max(z[2] for z in load),flush=True)
 (B/'runs'/(key+'-ok')).write_text(arm)
