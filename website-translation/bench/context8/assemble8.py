"""Every variant starts from the sealed seventh-round website source on UI2."""
from experiment import *
from stream8 import BASE,SCRIPT,change
from build7 import runtime
from functional7 import inject
import re

CONTENT='extension/reader/content.js'
TEXT='extension/reader/text-tools.js'
def load(role='candidate'):
 assert role in ('candidate','UI2')
 root=BASE.parent/role
 return {p.relative_to(root).as_posix():p.read_text() for p in root.rglob('*')if p.is_file()and not p.name.startswith('.')}

def guard(content):
 pin='  function automaticPageAllowed(node, text) {'
 content=replace(content,'node.closest(restrictedBlock) || restrictedText.test(text)','node.closest(restrictedBlock) || privateText(text)')
 content=replace(content,"if (css.display === 'none' || css.visibility !== 'visible' || css.contentVisibility === 'hidden' ||",
    "if (concealedText(el, css) || css.display === 'none' || css.visibility !== 'visible' || css.contentVisibility === 'hidden' ||")
 return replace(content,pin,(N/'privacy.inc').read_text()+'\n'+pin)

def option(flags):
 assert len(set(flags))==len(flags)and set(flags)<={'guard','mix','fair','pfml','plan','lines','body','noctx','selective','neighbors'},flags
 files=load()
 if 'guard'in flags:files[CONTENT]=guard(files[CONTENT])
 if 'pfml'in flags:
  from pfml.transform import apply as prompt
  files=prompt(files)
 if 'plan'in flags:
  from planport.transform import apply as plan
  files=plan(files,batch='lines'in flags,body='body'in flags)
 if 'noctx'in flags:
  files[CONTENT]=replace(files[CONTENT],'const heading = settings.desktop && extensionOn','const heading = false && settings.desktop && extensionOn')
 if 'neighbors'in flags:
  assert {'body','plan','lines','guard'}<=set(flags)
  from groups8 import neighbors
  neighbors(files)
 if 'selective'in flags:
  from selective8 import adjust
  files[TEXT]=adjust(files[TEXT])
 if 'mix'in flags:files[SCRIPT.as_posix()]=change(files[SCRIPT.as_posix()])
 if 'fair'in flags:
  from fair8 import fair
  fair(files)
 return files

def sandbox(flags):
 assertlab()
 files=option(flags)
 folder=Path(tempfile.mkdtemp(prefix='source8-',dir=X/'tmp'))
 for k,v in files.items():write(folder/k,v)
 return folder

def web(tag,flags,parent=CONTROL,fault=False):
 assertlab()
 assert re.fullmatch('ui-e8-[a-z0-9-]+',tag) and not tag==parent
 files=option(flags)
 assert not 'mix'in flags,'The mixed native prototype requires its own binary.'
 assert (X/parent/'.ready').is_file()
 previous=load()
 assert set(k for k in files if previous.get(k)!=files[k])<={CONTENT,TEXT}
 changes={Path(k).name:files[k]for k in (CONTENT,TEXT)}
 if fault:
  assert 'fault'in tag
  changes=inject(changes)
 root=runtime(tag,parent,changes)
 for name,payload in changes.items():assert payload==(root/'extension/reader'/name).read_text()
 for item in ('popup.js','popup.css','popup.html','manifest.json','offscreen.js'):
  assert sha(root/'extension'/item)==sha(X/'ui2/work/extension'/item)
 assert (root/'VocaLume.app').resolve()==(X/parent/'VocaLume.app').resolve()
 return root

def quick(flags):
 scope=sandbox(flags)
 for k in (CONTENT,TEXT):
  sp.run(['node','--check',str(scope/k)],check=True,env=env())
 for tests in (Q/'linguistic-tests.cjs',Q/'grammar-tests.cjs',Q/'clause-tests.cjs',N/'scope-tests.cjs'):
  if tests.name=='scope-tests.cjs'and 'guard'not in flags:continue
  sp.run(['node',str(tests),str(scope)],check=True,env=env())
 print('Website checks OK for',flags,flush=True)
if __name__=='__main__':
 action,*params=sys.argv[1:]
 if action=='quick':quick(params)
 elif action=='web':web(params[0],params[1:])
 else:raise ValueError(action)
