from variants import change

def language(c,mode):
 assert mode in ('mixed','article','heading')
 a=c.index('        // The first paragraph remains unpaired.')
 b=c.index('        const previous =',a)
 c=c[:a]+"""        // Dispatch the visible lead immediately. Keep it solo in English.
        // In Japanese a second independent paragraph may join if already ready.
        // A decoder slot never grants permission to send any reference text.
"""+c[b:]
 c=change(c,"            (direction === 'en-zh' || direction === 'ja-zh') && owner?.matches(", "            direction === 'ja-zh' && owner?.matches(")
 if mode in ('article','heading'):
  c=change(c,"owner?.matches('main > article > p, main > article > h1') && parts.length === 1", """owner?.matches('article > p, article > h1') && !owner.closest('form,aside,nav,footer,blockquote,[role],[aria-live]') &&
        !owner.querySelector('input,textarea,a,button,[contenteditable]') && parts.length === 1""")
  c=change(c,'queue[0].initial && !jumped && !urgent.length','(queue[0].initial || queue[0].visible) && !jumped && !urgent.length')
 if mode=='heading':
  c=change(c,"'article > p, article > h1'","'article > p, article > :is(h1,h2,h3)'")
  c=change(c,"owner?.matches('main > article > h1')","owner?.matches('article > :is(h1,h2,h3)')")
 return c
