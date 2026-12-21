"""Numeric pressure samples only. No user application identifiers, arguments, page contents or profile paths."""
from lab import *
import re
rx=re.compile(r'/VocaLume$|plamo-(?:metal|page)$|/haas-ja/speech$|llama-(?:cli|server)$|worker-pairs|qemu|virtualmachine|Virtualization|ollama_runner|MLX.*[Tt]ranslate',re.I)
with (q/'logs'/('pressure-'+str(int(time.time()))+'.tsv')).open('x')as f:
 print('unix\tpressure\tCPU\texternal\tinternalFreeMB\tstudyFreeMB',file=f)
 for _ in range(720):
  rows=subprocess.check_output(['/bin/ps','-A','-o','pcpu=,comm='],text=True,errors='replace').splitlines()
  cpu=round(sum(float(r.split(None,1)[0]) for r in rows if r.strip()))
  pressure=int(subprocess.check_output(['/usr/sbin/sysctl','-n','kern.memorystatus_vm_pressure_level']))
  other=sum(bool(rx.search(r))and not any(str(p/'VocaLume.app/Contents/')in r for p in [q/'product',t.base]) for r in rows)
  print(int(time.time()),pressure,cpu,other,shutil.disk_usage('/').free//2**20,shutil.disk_usage(W).free//2**20,sep='\t',file=f,flush=True)
  if len(list((q/'clock').glob('?-*.log')))==9 and len(list((q/'clock').glob('?-*-usage.json')))==6 and len(list((q/'clock').glob('?-*.json')))==15:break
  time.sleep(5)
