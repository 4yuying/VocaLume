"""Post-speed functional tests and one counterbalanced pressure rerun.
Never start while the original sequence is running."""
from trial13 import *
from controls import layout
def main():
    for _ in range(130):
        if (X/'runs/lane13-r3P-load.json').exists():break
        time.sleep(3)
    else:raise SystemExit('Awaiting completion of earlier trials')
    verify()
    for arm in 'PQS':launch('lane13-replay'+arm,arm,'blind')
    for arm in 'PQS':layout(arm,'a')
    # Keep all results. One diagnostic repeat of the first order, recorded separately.
    if max(r[2] for r in read(X/'runs/lane13-r1Q-load.json')['during'])>1:
        for arm in plan[0]:launch('lane13-extra'+arm,arm)
if __name__=='__main__':main()
