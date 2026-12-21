"""Compact masked reading view. Preserve all columns, reference same-row duplicates only."""
from review import masked,sys
for i,r in enumerate(masked(),1):
 if int(sys.argv[1])<=i<=int(sys.argv[2]):
  print(i,r[1],r[2],r[3],sep=' ｜ ')
  for j,v in enumerate(r[4:]):print('①②③④'[j],v if v not in r[4:4+j] else '同'+'①②③④'[r[4:].index(v)])
