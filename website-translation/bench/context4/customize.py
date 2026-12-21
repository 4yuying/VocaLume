from pathlib import Path
import os
W=Path(os.environ['W']);C=Path(__file__).parent
root=W/'study4'
assert W==Path('/Volumes/VLWeb471')
def revise(name,*entries):
 p=root/name;s=p.read_text()
 for a,b in entries:
  assert s.count(a)==1,(name,a)
  s=s.replace(a,b)
 p.write_text(s)
# Preserve complete decoder startup checks. No experimental environment flags.
revise('desktop-app/src/main/extension-companion.ts',
 ("(excerpt && from === 'ja' ? 24 : 60)","(from === 'ja' ? 10 : 60)"))
# Same base as the prior final. Preserve short-paragraph admission and English context.
p=root/'extension/reader/content.js'
old=W/'study3/final/reader/content.js'
assert 'const follower = page.lead' in old.read_text()
p.write_bytes(old.read_bytes())
revise('extension/reader/content.js',
 ("    scanPage();\n  }\n  function readingRank", "    scanPage();\n"+(C/'dispatch.inc').read_text()+"  }\n  function readingRank"),
 ("!priority && owner?.matches('p') && follower && page.run === run && location.href === page.route && page.blocks.size >= 8 && (part.length >= 60 || (direction === 'ja-zh' && !glossary.length && part.length >= 24)) &&",
  """!priority && follower && page.run === run && location.href === page.route && page.blocks.size >= 8 &&
          ((owner?.matches('p') && (part.length >= 60 || (direction === 'ja-zh' && !glossary.length && part.length >= 24))) ||
           (settings.desktop && direction === 'ja-zh' && !settings.glossary.length && !glossary.length &&
            part.length >= 10 && part.length <= 56 && owner?.matches('main > article > h1') && !owner.querySelector('a,button,input,textarea'))) &&"""))
revise('extension/reader/text-tools.js',('    return previousExcerpt(original,direction);\n',(C/'topic.inc').read_text()))
