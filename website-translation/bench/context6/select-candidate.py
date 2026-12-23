"""Materialize and check one isolated extension and reuse the already sealed desktop build."""
from lab import *
import runpy
from pilot import one
def select(name):
 assert name in ['mixed','article','heading']
 from native import variant,instrument
 prepared=runpy.run_path(str(C/'match-study.py'))['create'](name)
 assert (B/'runs'/('window-'+name+'-ok')).exists()
 out=B/'candidate'
 if not out.exists():
  out.mkdir()
  sp.run(['cp','-cR',str(prepared/'extension'),str(out/'extension')],check=True)
  (out/'VocaLume.app').symlink_to('../window3/VocaLume.app')
  (out/'.study6').write_text(name)
 assert (out/'.study6').read_text()==name
 for f in (prepared/'extension').rglob('*'):
  if f.is_file():assert sha(f)==sha(out/f.relative_to(prepared))
 assert (out/'VocaLume.app').resolve()==B/'window3/VocaLume.app'
 assert sha(out/helper)==sha(B/'build/wide3/plamo-page')
 assert (B/'build/wide3/plamo-page.mm').read_text()==instrument(variant('wide3'))
 assert sha(out/A/'app.asar')==sha(B/'build/desktop-sensewide3/local-pack/Contents/Resources/app.asar')
 print('CANDIDATE',name,sha(out/'extension/reader/content.js')[:16],flush=True)
def test():
 for suffix in ['','-b']:one('candidate','candidate','window3',suffix)
if __name__=='__main__':
 check()
 select(sys.argv[1])
 if 'test' in sys.argv:test()
