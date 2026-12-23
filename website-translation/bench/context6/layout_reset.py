"""Record actual modes. A swap in the official extension also affects the next tab."""
from lab import *
from variants import change
from layout import summarize
def run_layout():
 check()
 code=(C/'harness/suites.mjs').read_text()
 code=change(code,"    await shot('replace'+width)", """    job.swapped=await command('state')
    if (job.initial.display!=='bilingual'||job.state.display!=='bilingual'||job.swapped.display!=='replace')
      throw Error('Unexpected display state')
    await shot('replace'+width)
    await command('swap')
    await wait(400)
    job.next=await command('state')
    if (job.next.display!=='bilingual')throw Error('Next tab would not use bilingual display')""")
 path=B/('layout-'+hashlib.sha256(code.encode()).hexdigest()[:12])
 if not path.exists():
  shutil.copytree(harness(),path)
  (path/'suites.mjs').write_text(code)
 assert (path/'suites.mjs').read_text()==code
 key='check-sak-reset-layout'
 marker=B/'runs'/(key+'-ok')
 if not marker.exists():
  obs=run(key,'sak','layout',app='base',strict=False,extra={'VL_REAL_LAYOUT':'1','SHOTS':'1'},runner=path)
  for row in obs['pages'][:3]:
   assert row['initial']['display']==row['state']['display']==row['next']['display']=='bilingual'
   assert row['swapped']['display']=='replace'
  marker.write_text(sha(B/'runs'/(key+'.json')))
 assert marker.read_text()==sha(B/'runs'/(key+'.json'))
 summarize([('base','check-prev-layout'),('candidate','check-v6-layout'),('sak',key)],'同模式')
if __name__=='__main__':run_layout()
