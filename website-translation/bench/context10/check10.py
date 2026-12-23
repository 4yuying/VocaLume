"""Round 9 suites plus the name tests, on the round 10 source."""
import sys,os
from pathlib import Path
import pack10
from pack10 import pack9
import check9
from check9 import *
if __name__=='__main__':
 flag,rnd=sys.argv[1:];q=pack8.source([flag])
 r=sp.run(['node','--test',str(Path(__file__).with_name('names.test.mjs'))],env=dict(toolenv(q),EXT=str(q/'extension')),capture_output=True,text=True)
 print('names',r.returncode);assert not r.returncode,r.stdout[-2000:]
 (D/'validation/語境九/開發').mkdir(exist_ok=True)
 check9.run(flag,rnd)
