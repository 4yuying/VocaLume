"""Create separate research-only measured helpers and prove the original app byte equality."""
from bridgebuild import *
from trial7 import digest,lines
def traced(code):
 code=replace(code,'static void require(bool good) {',(Q/'trace-prompt.inc').read_text()+'\nstatic void require(bool good) {')
 return replace(code,'        // Cache only the static leading template, never user text.',"""        promptAudit(job,s,q.id,(int)q.prompt.size());
        // Cache only the static leading template, never user text.""")
def prepare(tag,parent):
 assertlab()
 assert re.fullmatch('ui-[a-z0-9-]+',tag)and re.fullmatch('ui-[a-z0-9-]+',parent)
 base=X/parent;out=X/tag
 src=(base/'VocaLume.app').resolve().parent
 project=(src/'source-project').read_text()
 code=(EX/project/'desktop-app/scripts/plamo-page.mm').read_text()
 assert sha(base/binfile)==(base/'.ready').read_text()
 helper=native('trace-'+tag,traced(code))
 if not out.exists():
  out.mkdir()
  duplicate(base/'extension',out/'extension')
  duplicate(src/'VocaLume.app',out/'VocaLume.app')
  assert (out/binfile).resolve()==out/binfile
  shutil.copyfile(helper,out/binfile)
  sp.run(['codesign','--force','--sign','-','--timestamp=none',str(out/'VocaLume.app')],env=env(),check=True)
  write(out/'source-project',project)
  write(out/'.ready',sha(helper))
 sp.run(['codesign','--verify','--strict',str(out/'VocaLume.app')],env=env(),check=True)
 assert sha(out/A/'app.asar')==sha(base/A/'app.asar')and sha(out/binfile)==sha(helper)
 assert readapp(out)==readapp(base)and (out/'source-project').read_text()==project
 for file in (base/'extension').rglob('*'):
  if file.is_file():assert sha(out/file.relative_to(base))==sha(file)
 print('Verified',tag,sha(out/binfile),flush=True)
def audits(label):
 return [dict(id=int(i),lane=int(lane),tokens=int(n),source=src,context=ref if ref!='-'else '',terms=int(terms))for i,lane,n,src,ref,terms in lines(X/'runs'/(label+'-prompt.tsv'))]
def verify(label):
 data=read(X/'runs'/(label+'.json'))
 rows=audits(label)
 assert len(rows)>1 and rows[0]['source']==digest('はい。')and all(r['source']!='-'for r in rows)
 direct=[int(i) for _,stage,i,*_ in lines(X/'runs'/(label+'-native.tsv'))if stage=='receive']
 assert direct==[r['id']for r in rows]
 wire=data['headingAudit']['rows']
 assert all(any(r['source']==m['textHash'] and r['context']==m['headingHash']for m in wire)for r in rows if r['context'])
 return rows
if __name__=='__main__':
 for s in sys.argv[1:]:
  if ':'in s:prepare(*s.split(':'))
  else:
   a=verify(s)
   print(s,len(a),sum(bool(t['context']) for t in a),sum(t['terms'] for t in a))
