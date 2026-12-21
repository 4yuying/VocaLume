"""Retain preplanned trio S3 as observed. One separate run only, under unchanged settings."""
from compare import *
extra=q/'extra'
check(clock)
assert len([x for x in read(clock/'3-sak.json')['activity']if x[2]])==3
extra.mkdir()
for n,h in read(bundle)['timing'].items():
 (extra/n).parent.mkdir(exist_ok=True)
 shutil.copyfile(clock/n,extra/n)
 assert sha(extra/n)==h
save(extra/'before.json',{'reason':'Third Sakutto had concurrent processes. Single supplementary observation only, without overwriting any result.','frozen':sha(bundle),'report':sha(clock/'3-sak.json')})
r=collect(extra,'4-sak','sak','timing')
print('supplement',[(p['name'],p['metrics']['first'],p['metrics']['full'],p['metrics']['coverage'])for p in r['pages']],r['activity'])
