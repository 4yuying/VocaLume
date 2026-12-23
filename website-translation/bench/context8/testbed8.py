"""Use UI2 and a clean copy of the licensed test profile for every shot.
The comparator and VocaLume packages are never changed by the driver.
"""
from experiment import N,Z,CONTROL
import run8 as existing
from run8 import *
import hashlib
normal_harness=existing.uiharness

def uiharness():
 assertlab()
 previous=normal_harness()
 key=hashlib.sha256((sha(Path(__file__))+sha(previous/'run.mjs')).encode()).hexdigest()[:12]
 target=X/('harness-ui8-'+key)
 for file in previous.rglob('*'):
  if not file.is_file():continue
  name=file.relative_to(previous)
  assert not file.is_symlink()
  body=file.read_text()
  if name==Path('run.mjs'):
   # A stalled storage.read was observed twice in round 7. Only guard the
   # preflight read. There is no test article, translation or score at this point.
   line,=[line for line in body.splitlines()if line.strip().startswith('report.settings=await worker.evaluate(')]
   assert 's.context===true' in line and 'chrome.permissions.getAll()' in line
   statement=line.strip().removeprefix('report.settings=await ')
   body=replace(body,line,"""  let preflight
  try {
   report.settings=await Promise.race([
     """+statement+""",
     new Promise((_,reject)=>{
       preflight=setTimeout(()=>reject(new Error('Settings did not respond during preflight')),90000)
     })
   ])
  } finally { clearTimeout(preflight) }
  if(report.settings.at(-1)!==false)throw Error('Unexpected context preference')""")
  write(target/name,body)
 return target

def quiet(n):
 assert n==5
 accumulated=[]
 while True:
  history=ready(n)
  accumulated.extend(history)
  if all(v[9]>=55 for v in history[-n:]) and history[-1][6]+history[-1][7]>=3200 and supply()=='交流電':return accumulated
  print('Waiting for memory and power before startup.',flush=True)
  time.sleep(5)

def launch(label,arm,mode='speed',source=None,formal=False,solo=False,kv='f16',extra=None,js=None):
 driver=js or uiharness()
 assert driver.resolve().is_relative_to(X)
 if not formal:return existing.launch(label,arm,mode,source,False,solo,kv,extra,driver)
 assert js is None and not extra and not solo and mode in ('blind','speed')
 saved=existing.ready
 try:
  existing.ready=quiet
  result=existing.launch(label,arm,mode,source,True,False,kv,None,driver)
  return result
 finally:existing.ready=saved
