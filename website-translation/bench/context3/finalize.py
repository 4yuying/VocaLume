"""Isolated copies of the factorial build. Do not edit any prior research arm."""
from lab import *
def make():
 # Both copies share the same binary, title ordering and queue. Keep the
 # filtering of prose names for context, not when grouping independent work.
 for ref in (False,True):
  dest=q/('contrast' if ref else 'final')
  subprocess.run(['cp','-cR',str(variant('tail1' if ref else 'tail0')),str(dest)],check=True)
  p=dest/'reader/content.js'
  s=p.read_text()
  a="direction === 'ja-zh' && !prose && !glossary.length && part.length >= 24"
  assert s.count(a)==1
  s=s.replace(a,"direction === 'ja-zh' && !glossary.length && part.length >= 24")
  if ref:
   # The earlier reference policy for English, and the JA context ablation.
   s=s.replace("const excerpt = follower && page.run === run","const excerpt = (direction === 'ja-zh' ? follower : page.lead) && page.run === run")
   s=s.replace("previous?.matches('p') &&\n          page.blocks.has(previous) && (direction === 'en-zh' || direction === 'ja-zh'));","previous?.matches('p') &&\n          page.blocks.has(previous) && direction === 'ja-zh');")
   assert s.count("page.blocks.has(previous) && direction === 'ja-zh'")==1
  p.write_text(s)
  assert '!settings.glossary.length && !glossary.length && !prose' in s
  subprocess.run(['node','--check',str(p)],check=True)
  assert len([x for x in dest.rglob('*')if x.is_file()and not x.name.startswith('.')])==298
if __name__=='__main__':make()
