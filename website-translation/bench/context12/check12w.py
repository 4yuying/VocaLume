"""All suites on the round 12 source."""
import sys
import pack12w
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'context10'))
import check9
from check9 import *
if __name__=='__main__':
 flag,rnd=sys.argv[1:];q=pack8.source([flag])
 r=sp.run(['node','--test',str(Path(__file__).resolve().parents[1]/'context10/names.test.mjs')],env=dict(toolenv(q),EXT=str(q/'extension')),capture_output=True,text=True)
 print('names',r.returncode);assert not r.returncode,r.stdout[-2000:]
 check9.run(flag,rnd)
