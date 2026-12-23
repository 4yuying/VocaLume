"""Round 13. Real functional/interleaved diagnostics, not a substitute for round 10's release test."""
from pathlib import Path
import sys, time, json, statistics, os
H=Path(__file__).resolve().parent
sys.path.insert(0,str(H.parent/'context12'))
import speed12 as z
from speed12 import run8,profile12,X,D,sha,read
P=D/'validation/語境十三'
TAGS={'P':'ui-e8-port13-quick','Q':'ui-e8-quick-c','S':'sak','C':'ui-e8-named-c'}
plan=['QPS','PSQ','SQP']
def gate(n):
    hist=[]
    for i in range(100):
        v=z.observe();hist.append(v)
        if i%16==0:print('load',v,flush=True)
        if len(hist)>=3 and all(s[1]<360 and s[2]==1 and s[3]==0 and s[5]>10000 for s in hist[-3:]) and len(set(k[-1] for k in hist[-3:]))==1 and v[9]>=50 and sum(v[6:8])>=3900 and run8.supply()=='交流電':return hist
        time.sleep(2)
    raise RuntimeError('waiting for quiet host')
def verify():
    z.assertlab()
    assert sha(z.M)==z.modelsha
    assert read(z.W/'sak/manifest.json')['version']=='1.15.2'
    for tag in 'PQ':
        root=X/TAGS[tag];z.ui_verify(root)
        for f in [z.binfile,z.A/'app.asar']:
            assert sha(root/f)==sha(X/TAGS['Q']/f)
    assert z.run8.env()['PLAYWRIGHT_BROWSERS_PATH']==str(X/'browsers')
def launch(key,arm,mode='speed'):
    tag=TAGS[arm];load=X/f'runs/{key}-load.json';out=X/f'runs/{key}.json'
    src=D/'validation/語境十/birch/文章輸入.json' if mode=='blind' else None
    if not load.exists():
        if out.exists():raise RuntimeError('incomplete '+key)
        run8.ready=gate
        run8.launch(key,tag,mode,src,False,False,'f16',None,profile12.harness12())
    d=read(load); assert d['arm']==tag and d['mode']==mode and d['status']==0
    r=run8.check(read(out),arm=='S',mode)
    z.fixture_check(r,mode)
    if arm!='S':
        from prompt_audit import verify
        verify(key)
    print(key, 'pressure',max(x[2] for x in d['during']), 'other', max(x[3] for x in d['during']),flush=True)
if __name__=='__main__':
    verify()
    if sys.argv[1]=='speed':
        for i,arms in enumerate(plan,1):
            for arm in arms:launch('lane13-r'+str(i)+arm,arm)
    if sys.argv[1]=='replay':
        for arm in sys.argv[2]: launch('lane13-replay'+arm,arm,'blind')
