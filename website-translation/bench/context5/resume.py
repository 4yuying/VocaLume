"""Resume the same frozen plan after a startup that produced no test pages. Never replace a completed time."""
import compare as c
from lab import *
def resume():
 old=c.clock
 assert (q/'stall.json').exists()
 failed=read(old/'1-sak.json')
 assert failed.get('error')and not failed['pages'] and (old/'1-candidate-usage.json').is_file()
 archive=R/'啟動中斷';archive.mkdir(exist_ok=True)
 c.check(old)
 for p in [q/'stall.json',old/'1-sak.json',old/'1-sak.log',old/'order.json',old/'before.json',old/'1-candidate.json']:
  if not (archive/p.name).exists():shutil.copyfile(p,archive/p.name)
  assert sha(archive/p.name)==sha(p)
 fresh=q/'continuation'
 if not fresh.exists():
  observer(fresh)
  for v in ['before.json','order.json','1-candidate.json','1-candidate-usage.json']:shutil.copyfile(old/v,fresh/v)
 c.clock=fresh
 c.check(fresh)
 assert sha(old/'1-candidate.json')==sha(fresh/'1-candidate.json')
 c.timing()
 (q/'all-done').touch(exist_ok=False)
if __name__=='__main__':resume()
