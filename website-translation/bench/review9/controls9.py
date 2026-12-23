"""Functional acceptance for the frozen round 9 builds: round 8's controls, pinned browser copy.
Correctness only. Times from these runs are never reported."""
import os,sys
from pathlib import Path
H=Path(__file__).resolve().parents[1]/'context9'
os.environ.setdefault('TMPDIR','/Volumes/VLWeb7/tmp')
sys.path[:0]=[str(H),str(H.parent/'context8'),str(H.parent/'context7')]
import controls8,place9,run8,dev9
place9.use();run8.ready=dev9.lenient
if __name__=='__main__':
 bad=[]
 for key in sys.argv[3:]:
  try:controls8.run(sys.argv[1],sys.argv[2],[key])
  except Exception as e:bad.append(key);print('FAILED',key,type(e).__name__,str(e)[:300],flush=True)
 sys.exit(bool(bad))
