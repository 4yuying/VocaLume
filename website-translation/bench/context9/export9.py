"""Patches for both candidates from sources only: UI2 -> candidate and round 7 -> candidate."""
import sys
from pathlib import Path
import pack9
from pack9 import pack8
out=pack8.D/'validation/語境九'/sys.argv[1];out.mkdir(parents=True,exist_ok=True)
for f in 'BC':
 first,last,current=pack8.triplet([f])
 for name,a,b in [(f'修補-{f}.patch',first,current),(f'第七至九輪-{f}.patch',last,current)]:
  s=pack8.make(a,b,out/name);print(name,len(s['paths']),s['sha256'])
