"""Round 11 candidates: round 10 plus early.py. Earlier rounds are imported unchanged."""
import sys
from pathlib import Path
H=Path(__file__).resolve().parent
sys.path.insert(0,str(H.parent/'context10'))
import pack10
from pack10 import pack8,assemble8
sys.path.insert(0,str(H))
import early
ten=pack10.option
def option(flags):
 files=ten(flags)
 for f in {f for f,_,_ in early.EDITS}:files.setdefault(f,pack8.original(f))
 return early.apply(files)
pack8.option=assemble8.option=option
if __name__=='__main__':
 action,*a=sys.argv[1:]
 if action=='build':pack8.runtime8(a[0],a[1:])
 elif action=='source':print(pack8.source(a))
 elif action=='export':pack8.export(a[0],a[1],a[2:])
