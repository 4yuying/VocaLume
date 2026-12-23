"""Round 9's evidence, q8 and export tools on the round 10 study.
usage: tool10.py evidence NAME PART | q8 NAME [ROUNDS] | export NAME"""
import sys
from pathlib import Path
import runpy
H=Path(__file__).resolve().parent
sys.path.insert(0,str(H))
op,*a=sys.argv[1:]
if op=='export':
 import pack10
 s=(H.parent/'context9/export9.py').read_text().replace("語境九","語境十");assert '語境十'in s
 sys.argv=['export',*a];exec(compile(s,'export10','exec'),dict(__name__='__main__'))
else:
 import trial10
 sys.modules['trial9'].Study9=trial10.Study10
 sys.argv=[op,*a];runpy.run_path(str(H.parent/'context9'/({'evidence':'evidence9.py','q8':'q8.py'}[op])),run_name='__main__')
