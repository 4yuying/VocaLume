"""Verify both modes using the unmodified comparator. A tab switch persists the mode."""
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'context7'))
from lab7 import X,sha,replace,duplicate,assertlab
from functional7 import runner
from run7 import launch

def harness():
 assertlab()
 src=runner()
 out=X/('controls7-'+sha(Path(__file__))[:12])
 previous=(src/'suites.mjs').read_text()
 at="    await shot('replace'+width)"
 new=replace(previous,at,"""    job.swapped=await command('state')
    if (job.initial.display!=='bilingual'||job.state.display!=='bilingual'||job.swapped.display!=='replace')
      throw Error('Unexpected display state')
    await shot('replace'+width)
    // Restore the official extension's display preference for the next profile tab.
    await command('swap')
    await wait(400)
    job.next=await command('state')
    if(job.next.display!=='bilingual')throw Error('Next tab would not use bilingual display')""")
 if not out.exists():
  duplicate(src,out)
  (out/'suites.mjs').write_text(new)
 assert (out/'suites.mjs').read_text()==new
 for file in src.rglob('*'):
  if file.is_file()and file.name!='suites.mjs':assert sha(file)==sha(out/file.relative_to(src))
 return out

if __name__=='__main__':
 result=launch(sys.argv[1]+'-sak-layout','sak','layout',extra={'VL_REAL_LAYOUT':'1','SHOTS':'1'},js=harness())
 for p in result['pages'][:3]:
  assert p['initial']['display']==p['state']['display']==p['next']['display']=='bilingual'
  assert p['swapped']['display']=='replace'
  print(p['overflow'][1],p['metrics']['coverage'],len(p['diff']))
