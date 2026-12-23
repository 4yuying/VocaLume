"""The reusable context-free lead can legitimately hit TranslationMemo.
Exercise cold requests between independent fixtures using the public on/off switch.
Keep duplicate text and the same running session inside the cross-tab case."""
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'context7'))
from functional7 import runner
from run7 import launch
from lab7 import X,duplicate,replace,sha,assertlab
def proof():
 assertlab()
 src=runner()
 target=X/('controls7-'+sha(Path(__file__))[:12])
 trigger="      console.log(kind,'ok')"
 block="""      // Both pages are closed. Reset only this profile's in-memory translations.
      // The default target, exclusions and all 15 assertions remain intact.
      await worker.evaluate(()=>chrome.storage.local.set({translationEnabled:false}))
      await wait(250)
      await worker.evaluate(()=>chrome.storage.local.set({translationEnabled:true}))
      await wait(250)
"""
 original=(src/'fitness.mjs').read_text()
 new=replace(original,trigger,block+trigger)
 if not target.exists():
  duplicate(src,target)
  (target/'fitness.mjs').write_text(new)
 assert (target/'fitness.mjs').read_text()==new and new.replace(block,'')==original
 for f in src.rglob('*'):
  if f.is_file() and f.name!='fitness.mjs':assert sha(f)==sha(target/f.relative_to(src))
 return target
if __name__=='__main__':
 js=proof()
 if len(sys.argv)>1:
  result=launch(sys.argv[1]+'-private','ui-proof7','private',extra={'VL_REAL_LAYOUT':'1'},js=js)
  assert len(result['pages'])==15
  print('Privacy controls',len(result['pages']))
