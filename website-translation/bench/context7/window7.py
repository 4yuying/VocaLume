"""Only change admission for text that the existing reader has already scheduled."""
from build7 import *
def window(size=4,widePage=False,short=False,refill=False,solo=False):
 c=contents('content.js')
 assert size in (2,3,4)
 c=replace(c,'Only already-queued English paragraphs may fill the extra slots.', 'Only already-queued article text may fill the extra slots.')
 c=replace(c,'queue[0].initial && !jumped && !urgent.length ? 3 : 2;',('!jumped'if widePage else 'queue[0].initial && !jumped')+f' && !urgent.length ? {size} : 2;')
 c=replace(c,'while ((running < 4 && urgent.length)',f'while ((running < {max(4,size+1)} && urgent.length)')
 c=replace(c,"!priority && direction === 'en-zh' && settings.desktop && page.mode === 'bilingual' &&","!priority && ['en-zh', 'ja-zh'].includes(direction) && settings.desktop && page.mode === 'bilingual' &&")
 if refill:
  c=replace(c,"if (element.matches('p')) page.lead = true;", """if (!page.lead && element.matches('p')) {
        // pump() in the promise finalizer runs before the first paragraph is painted.
        // Recheck eligibility immediately after that first final paint.
        page.lead = true;
        pump();
      }""")
 if short:
  c=replace(c,"((owner?.matches('p') && (part.length >= 60 || (direction === 'ja-zh'","""((owner?.matches('p') && (part.length >= 60 ||
           (settings.desktop && direction === 'en-zh' && !settings.glossary.length && !glossary.length &&
            part.length >= 10 && owner.matches('article > p, article > section > p') &&
            !owner.querySelector('input,button,textarea,a,[contenteditable]')) ||
           (direction === 'ja-zh'""")
 if widePage:
  c=replace(c,"owner?.matches('main > article > p, main > article > h1') && parts.length === 1 &&","""owner?.matches(':is(article,article > section) > :is(p,h1,h2,h3)') && parts.length === 1 &&
        !owner.querySelector('input,button,textarea,a,[contenteditable]') && !prose &&
        !owner.closest('[role],[aria-live],[contenteditable],form,aside,nav,footer,blockquote,[class*="chat" i],[class*="comment" i],[itemprop="comment"]') &&""")
  c=replace(c,"part.length >= 10 && part.length <= 59 && owner?.matches('main > article > h1')","part.length >= 10 && part.length <= 230 && owner?.matches(':is(article,article > section) > :is(h1,h2,h3)')")
 if solo:
  i=c.index("        // Dispatch the visible lead immediately.")
  j=c.index("        // A decoder slot",i)
  c=c[:i]+'''        // The visible lead starts immediately, without waiting for a pairing partner.
'''+c[j:]
  i=c.index('!priority && (follower || (settings.desktop')
  j=c.index(' && page.run === run',i)
  c=c[:i]+'!priority && follower'+c[j:]
 return c
def options():
 return {
  'width':dict(),
  'fill':dict(refill=True),
  'flow':dict(refill=True,widePage=True),
  'flow3':dict(size=3,refill=True,widePage=True),
  'quick':dict(refill=True,widePage=True,short=True),
  'solo':dict(refill=True,widePage=True,short=True,solo=True),
  'dual3':dict(size=3,refill=True,widePage=True,short=True),
 }
if __name__=='__main__':
 for name in sys.argv[1:]:
  opt=options()[name];base='four'
  runtime(name,base,{'content.js':window(**opt)})
