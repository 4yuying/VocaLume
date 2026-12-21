"""Supplement only for interstitial content collection. No changes to timing or sealed browser logic."""
import trial as t
from trial import *
assert __debug__
work=Path(link.read_text())
runner=work/'run.mjs';copy=work/'content-no-process-name-wait.mjs'
def pending():
 if public.exists() or len(list(work.glob('*.log')))!=2:raise SystemExit('保留正常輪次')
pending()
assert sum((work/(s+'.json')).is_file()for s in read(work/'order.json'))==2
src=runner.read_text()
gate='while(loadavg()[0]>45||(!functional&&competing()))'
assert src.count(gate)==1 and sha(runner)==read(bundle)['blind']['run.mjs']
with copy.open('x')as f:f.write(src.replace(gate,'while(loadavg()[0]>45)'))
assert copy.read_text().replace('while(loadavg()[0]>45)',gate)==src
assert read(work/'before.json')['frozen']==sha(bundle)
save(work/'content-gate.json',{'script':sha(Path(__file__)),'original':sha(runner),'alternative':sha(copy),'gate':'Only for last non-timed collection. Require normal memory and 16 s of stable, negligible process CPU including speech and Metal. Check the unchanged trial and fixture hashes. Do not relaunch completed groups.'})
def seconds(s):
 a=s.split(':')
 return sum(float(v)*60**i for i,v in enumerate(reversed(a)))
def idle(timing=False):
 assert not timing
 samples=[]
 while True:
  pending()
  lines=subprocess.check_output(['/bin/ps','-A','-o','pid=,pcpu=,time=,comm='],text=True,errors='replace').splitlines()
  rows=[l.split(None,3)for l in lines if l.strip()]
  cpu=sum(float(r[1])for r in rows)
  busy=[r for r in rows if re.search(r'/VocaLume$|plamo-(?:metal|page)$|/haas-ja/speech$|llama-(?:cli|server)$|worker-pairs|qemu|virtualmachine|Virtualization|ollama_runner|MLX.*[Tt]ranslate',r[-1],re.I)]
  normal=int(subprocess.check_output(['/usr/sbin/sysctl','-n','kern.memorystatus_vm_pressure_level']))==1
  okay=cpu<500 and normal and shutil.disk_usage(W).free>2*1024**3 and shutil.disk_usage('/').free>700*1024**2
  idleProcesses=all(re.search(r'/VocaLume$|plamo-(?:metal|page)$|/haas-ja/speech$',r[-1]) and float(r[1])<1 for r in busy)
  current={r[0]:seconds(r[2])for r in busy}
  if not (okay and idleProcesses) or (samples and current.keys()!=samples[-1].keys()):samples=[]
  if okay and idleProcesses:samples.append(current)
  if len(samples)>=9:
   delta=[round(current[k]-samples[-9][k],3)for k in current]
   if all(x<=.085 for x in delta):
    save(work/'launch-condition.json',dict(sampleSeconds=16,stable=len(current),cpuSeconds=sorted(delta),memoryNormal=normal))
    return
  time.sleep(2)
t.idle=idle
# Only substitute the startup gate in a byte-checked copy. The original
# launcher and this one both use exclusive file creation before launching.
code=inspect.getsource(t.run)
assert code.count("str(work/'run.mjs')")==1
exec(code.replace("str(work/'run.mjs')","str(work/'content-no-process-name-wait.mjs')"),t.__dict__)
try:t.main('blind')
except Exception as e:
 import traceback
 print(type(e).__name__,[t.lineno for t in traceback.extract_tb(e.__traceback__)])
 sys.exit(1)
