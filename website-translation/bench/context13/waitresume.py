"""Resume only unstarted timings under the original project's 5-sample gate if custom gate times out."""
from final13 import *
import trial13
def original(n):
    # The project's standard preflight. Do not change its limits.
    print('waiting for existing five-sample gate',flush=True)
    return z.quiet(5)
if __name__=='__main__':
    verify()
    trial13.gate=original
    for n,seq in enumerate(plan2,1):
        for arm in seq:
            k=f'lane13-f{n}{arm}'
            if (X/f'runs/{k}-load.json').exists():continue
            assert not (X/f'logs/{k}.log').exists(),k
            launch(k,arm)
