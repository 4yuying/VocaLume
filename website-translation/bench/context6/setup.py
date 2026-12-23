"""Bootstrap from local authorized study-5 files. Never copy a real browser profile."""
from lab import *
def setup():
 assert W.is_mount() and W.resolve()==W and os.uname().machine=='arm64'
 for p in ['study5/choice','study5/plamo-page.mm','study4/desktop-app','study4/extension','node_modules/playwright','tmp','metal-duo/headers','sak','sak.zip','officialBase','upstream/bench/pages/long-article.html']:
  assert (W/p).exists(),p
 assert not B.exists(),'Use the intact study6 folder or an independent, empty test volume.'
 B.mkdir()
 for p in ['home','logs','tmp','upstream','build','runs','artifacts']:(B/p).mkdir()
 for src,dst in [('study5/choice','base'),('study4/desktop-app','desktop-app'),('study4/extension','extension')]:
  sp.run(['cp','-cR',str(W/src),str(B/dst)],check=True)
 for name in ('content.js','text-tools.js'):
  f=Path('extension/reader')/name
  shutil.copyfile(B/'base'/f,B/f)
 shutil.copyfile(W/'study5/plamo-page.mm',B/'desktop-app/scripts/plamo-page.mm')
 check();harness()
 print('Local study copy verified. Original app, model and profile unchanged.')
if __name__=='__main__':setup()
