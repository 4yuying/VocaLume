"""Resource checks for the follow-up only. Never used to change formal timings."""
from lab import *
def room(n=3,native=False):
 # These tests read previously launched executables and use only the external
 # study volume for mutable profiles. A small system disk calls for additional
 # RAM & swap controls. Never start new binaries, build, or score speed here.
 assert W.is_mount()and str(Path(os.environ['TMPDIR']).resolve()).startswith(str(W)+'/')
 series=[];good=0
 while good<n:
  v=sample()+budget();series.append(v)
  assert shutil.disk_usage(W).free//2**20>3500
  base=v[1]<360 and v[2]==1 and v[3]==0 and v[5]>=200 and v[8]>=900 and v[9]>=55
  no_swap=len(series)<2 or v[-1]==series[-2][-1]
  room_for_run=v[6]+v[7]>=(2900 if native else 4300)
  good=good+1 if base and no_swap and room_for_run else 0
  if good==n:return series
  if len(series)>=15:raise RuntimeError('Not enough headroom for the additional test '+str(v[5:]))
  time.sleep(5)
