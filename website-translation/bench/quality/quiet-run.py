"""Do not modify any frozen code, prompts or settings. Observe only the next child process launch."""
import os, re, runpy, subprocess, sys, time
from pathlib import Path
BASE=Path(__file__).resolve().parent
W=Path(os.environ['W'])
assert W==Path('/Volumes/VLWeb471') and Path(os.environ['TMPDIR'])==W/'tmp'
assert len(sys.argv)==2 and sys.argv[1]=='run'
busy=re.compile(r'/VocaLume$|plamo-(?:metal|page)$|/haas-ja/speech$|llama-(?:cli|server)$|worker-pairs|qemu|virtualmachine|Virtualization|ollama_runner|MLX.*[Tt]ranslate',re.I)
def gate(event,payload):
 if event!='subprocess.Popen':return
 args=payload[1]
 if not isinstance(args,(list,tuple))or args[-1]!='blind3':return
 assert Path(args[1]).resolve()==BASE.parent/'run.sh'
 since=time.monotonic()
 while True:
  rows=subprocess.check_output(['/bin/ps','-A','-o','pcpu=,comm='],text=True,errors='replace').splitlines()
  occupied=sum(bool(busy.search(r))for r in rows)
  cpu=round(sum(float(r.split(None,1)[0])for r in rows if r.strip()))
  ram=subprocess.check_output(['/usr/bin/memory_pressure','-Q'],text=True)
  free=int(re.search(r'(\d+)%',ram)[1])
  if occupied or cpu>750 or free<20:since=time.monotonic()
  age=round(time.monotonic()-since)
  print(occupied,cpu,free,age,flush=True)
  if age>=25:break
  time.sleep(5)
sys.addaudithook(gate)
runpy.run_path(str(BASE/'three.py'),run_name='__main__')
