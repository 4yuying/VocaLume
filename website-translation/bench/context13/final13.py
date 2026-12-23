"""Anchor fix on the same Metal app path as Q. Recheck the live card and replay before timing."""
from trial13 import *
from controls import layout
TAGS['A']='ui-e8-port13-anchor'
plan2=['AQS','QSA','SAQ']
def go():
    verify()
    root=X/TAGS['A']
    assert (root/'VocaLume.app').resolve()==X/TAGS['Q']/'VocaLume.app'
    assert run8.env()['PLAYWRIGHT_BROWSERS_PATH']==str(X/'browsers')
    gate(3)
    profile12.base(TAGS['A'])
    layout('A','b')
    r=read(X/'runs/lane13-layoutbA.json')
    u=r['samePage']
    assert not u['overlap'] and u['closed'] and u['restored'] and u['end']['done']==u['end']['total']==4
    assert all(n['inside'] and not n['overlap'] and n['closed'] for n in r['icons'])
    launch('lane13-replayA','A','blind')
    for n,seq in enumerate(plan2,1):
        for arm in seq:
            k=f'lane13-f{n}{arm}'
            try:launch(k,arm)
            except RuntimeError:
                if not (X/f'runs/{k}-load.json').exists():raise
                print('Kept failure',k,flush=True)
                launch(k+'retry',arm)
if __name__=='__main__':
    for i in range(160):
        if (X/'runs/lane13-extraS-load.json').exists():break
        time.sleep(2)
    else:raise SystemExit('waiting for preceding run')
    go()
