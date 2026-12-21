"""Precommitted full rotation on a new path after the interruption. Do not change the frozen manifests or old trials."""
import compare as c
from lab import *
old=c.clock
assert (old/'2-sak.json').is_file() and 'Timeout' in read(old/'2-sak.json')['error']
assert read(old/'2-contrast.json')['pages'][3]['metrics']['coverage']<44
c.check(old)
fresh=q/'rotation'
if not fresh.exists():
 observer(fresh)
 for v in ('before.json','order.json'):shutil.copyfile(old/v,fresh/v)
c.clock=fresh
c.check(fresh)
print('Same frozen inputs and order. New isolated rotation.',flush=True)
c.timing()
(q/'finished').touch(exist_ok=False)
