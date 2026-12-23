"""Independent functional checks in temporary profiles. No changes to an installation."""
from bridgebuild import *
from functional7 import exercise,runner
from trial7 import *
def mixed(label,tag):
 assertlab()
 assert tag.startswith('ui-') and (X/tag/'.ready').is_file()
 for name,app,ext in [('ui-backward',PR,X/tag),('ui-forward',X/tag,UI)]:
  out=X/name
  if not out.exists():
   out.mkdir()
   (out/'VocaLume.app').symlink_to((app/'VocaLume.app').resolve())
   duplicate(ext/'extension',out/'extension')
   write(out/'.ready',sha(app/binfile))
  assert sha(out/A/'app.asar')==sha(app/A/'app.asar') and sha(out/binfile)==sha(app/binfile)
  for f in ['reader/content.js','reader/text-tools.js','background.js','reader-background.mjs','popup.css']:
   assert sha(out/'extension'/f)==sha(ext/'extension'/f)
  exercise(label+'-'+name[3:],name,['compat'])
def render(label,tag):
 exercise(label,tag,['layout'])
def solo(label,tag):
 r=launch(label,tag,'speed',solo=True)
 fixture_check(r,'speed')
 assert len(r['pages'][3]['rows'])==44
 print('Verified single-channel local inference and all interactions')
def layout_report(dest,samples):
 reference()
 import layout
 layout.B=X
 tables={}
 def output(file,rows):
  name=file.name
  tsv(dest/name,rows)
  tables[name]=rows
 layout.tsv=output
 with contextlib.redirect_stdout(io.StringIO()):
  layout.summarize(samples,'實機')
 for r in tables['實機版位總表.tsv'][1:]:print(*r[:10],*r[12:18])
def run(label,tag,cases):
 for case in cases:
  try:
   if case=='mixed':mixed(label,tag)
   elif case=='solo':solo(label+'-solo',tag)
   elif case=='sak':render(label+'-sak','sak')
   elif case=='baseline':render(label+'-control',CONTROL)
   elif case in ['private','compat','scroll','interrupt','layout']:exercise(label,tag,[case])
   else:raise ValueError(case)
  except Exception as e:
   print('Needs review',label,case,type(e).__name__,str(e)[:100],flush=True)
if __name__=='__main__':
 run(sys.argv[1],sys.argv[2],sys.argv[3:])
