"""Round 10 candidates: round 9 plus names.py. Earlier rounds are imported unchanged."""
import sys
from pathlib import Path
H=Path(__file__).resolve().parent
sys.path.insert(0,str(H.parent/'context9'))
import pack9
from pack9 import pack8,assemble8
sys.path.insert(0,str(H))
import names
nine=pack9.option
def option(flags):
 files=nine(flags)
 for f in {f for f,_,_ in names.EDITS}:files.setdefault(f,pack8.original(f))
 return names.apply(files)
pack8.option=assemble8.option=option
if __name__=='__main__':
 action,*a=sys.argv[1:]
 if action=='build':pack8.runtime8(a[0],a[1:])
 elif action=='source':print(pack8.source(a))
 elif action=='export':pack8.export(a[0],a[1],a[2:])
