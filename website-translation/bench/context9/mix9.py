"""Contention between the desktop decoder and the browser WebGPU decoder on one M5.
Upper bound for any split of one page across both engines. Real App, extension,
model and Chromium. Not the timed acceptance: competing inference is intended.
usage: mix9.py ROUND DESKTOP_TAG BROWSER_TAG"""
import sys,threading,time
import dev9,run8,browser8,testbed8,place9
from dev9 import X,read,save,lab7
place9.use()
OUT=X/'runs'
def long(r):
 p=next(p for p in r['pages']if p['name']=='long');return p['start'],p['start']+p['metrics']['full'],p['metrics']
def gate(n=2):return dev9.lenient(n)
def nowait(n=2):return [lab7.observe()]
def go(kind,label,tag,ready):
 t=time.time()*1000
 if kind=='app':run8.ready=ready;run8.launch(label,tag,'speed')
 else:browser8.ready=ready;browser8.launch_browser(label,tag,'speed')
 a,b,m=long(read(OUT/(label+'.json')))
 return dict(kind=kind,label=label,called=t,offset=a-t,start=a,end=b,first=m['first'],screen=m['screen'],full=m['full'])
def main(rnd,app,web):
 solo={k:go(k,f'mix9-{rnd}-solo-{k}',t,gate)for k,t in (('app',app),('web',web))}
 gate();gap=solo['web']['offset']-solo['app']['offset'];res={};err=[]
 def run(k,t,delay):
  try:
   time.sleep(max(0,delay)/1000);res[k]=go(k,f'mix9-{rnd}-both-{k}',t,nowait)
  except Exception as e:err.append(f'{k} {type(e).__name__} {e}')
 T=[threading.Thread(target=run,args=v)for v in (('app',app,gap),('web',web,-gap))]
 for t in T:t.start()
 for t in T:t.join()
 if err:print(err);sys.exit(1)
 a,w=res['app'],res['web']
 both=max(0,min(a['end'],w['end'])-max(a['start'],w['start']))
 save(OUT/f'mix9-{rnd}.json',dict(solo=solo,both=res,overlap=both))
 for k in ('app','web'):print(k,'solo',solo[k]['full'],'both',res[k]['full'],'x%.2f'%(res[k]['full']/solo[k]['full']))
 print('overlap ms',round(both))
if __name__=='__main__':main(*sys.argv[1:])
