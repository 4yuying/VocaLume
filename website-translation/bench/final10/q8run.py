"""Runs the frozen q8.py. Its fixture check leaves formal.B and stages.B on an older study folder before
the row is read, so the folder is set again on each read. Timing and checks are unchanged.
usage: q8run.py STUDY [ROUNDS]"""
import sys,runpy
from pathlib import Path
H=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(H/'context10'))
import trial10,trial8
sys.modules['trial9'].Study9=trial10.Study10
trial8.reference()
import formal,stages
values=formal.values
def fixed(key):
 formal.B=stages.B=trial10.X
 return values(key)
formal.values=fixed
sys.argv=['q8.py',*sys.argv[1:]]
runpy.run_path(str(H/'context9/q8.py'),run_name='__main__')
