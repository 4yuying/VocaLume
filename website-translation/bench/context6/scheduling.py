def mod(s,b,a):
 assert s.count(b)==1,b
 return s.replace(b,a)
def scheduleVariant(t,c,schedule):
 if schedule in ('short','all','joint','leadall','leadtitle','lead2'):
  c=mod(c,"settings.desktop && direction === 'ja-zh' && !settings.glossary.length && !glossary.length &&\n            part.length >= 10 && part.length <= 56 && owner?.matches('main > article > h1')", """settings.desktop && ['ja-zh', 'en-zh'].includes(direction) && !settings.glossary.length && !glossary.length &&
            part.length >= 10 && part.length <= 59 && owner?.matches('main > article > h1')""")
 if schedule in ('tiny','all','joint','leadall','lead2'):
  c=mod(c,"(direction === 'ja-zh' && !glossary.length && part.length >= 24)","(direction === 'ja-zh' && !glossary.length && (part.length >= 24 || (part.length >= 12 && settings.desktop && !settings.glossary.length && owner.matches('main > article > p') && !owner.querySelector('a,button,input,textarea'))))")
  c=mod(c,"source.length >= (direction === 'ja-zh' ? 24 : 60)","source.length >= (direction === 'ja-zh' ? 12 : 60)")
 if schedule in ('head','joint'):
  c=mod(c,"const job = queue.shift();", """// One visible title may use the last available slot next to
    // a body paragraph. Keep every block and its cancellation ID separate.
    if (!jumped && page.lead && settings.desktop && page.mode === 'bilingual' &&
        queue.length > 1 && queue[0].initial && queue[0].owner?.matches('main > article > p')) {
      const index = queue.findIndex((x, i) => i > 0 && i < 4 && x.initial && x.visible && x.owner?.matches('h1') &&
        x.owner.parentElement === queue[0].owner.parentElement);
      if (index > 0) {
        const [title] = queue.splice(index, 1);
        burst += title.cost;
        return title;
      }
    }
    const job = queue.shift();""")
 if schedule in ('leadall','leadtitle','leadin','lead2'):
  eligible="""(follower || (settings.desktop && page.mode === 'bilingual' && page.blocks.get(owner)?.initial &&
            !settings.glossary.length && !glossary.length && !prose && parts.length === 1 &&
            (direction === 'en-zh' || direction === 'ja-zh') && owner?.matches('main > article > p') &&
            !owner.querySelector('input,button,textarea,a,[contenteditable]')))"""
  c=mod(c,'!priority && follower && page.run === run','!priority && '+eligible+' && page.run === run')
 if schedule=='lead2':
  c=mod(c,"const job = queue.shift();","""if (page.lead && !jumped && queue.length > 1 && queue[0].initial && queue[0].owner?.matches('main > article > p')) {
      const index = queue.findIndex((x, i) => i > 0 && i < 3 && x.initial && x.visible && x.owner?.matches('h1') && x.owner.parentElement === queue[0].owner.parentElement);
      if (index > 0) return queue.splice(index, 1)[0];
    }
    const job = queue.shift();""")
 if schedule=='pack':
  c=mod(c,'const job = queue.shift();',"""// Balance the final two independent lanes by text size, within
    // one visible group. Do not pre-empt a jump or a new viewport.
    if (page.lead && settings.desktop && page.mode === 'bilingual' && !jumped && queue.length > 1 &&
        queue[0].initial && queue[0].visible && queue[0].owner?.matches('main > article > p')) {
      const head = queue[0];
      let index = 0;
      for(let i = 1; i < Math.min(4, queue.length); i++) {
        const x = queue[i];
        if (!x.initial || !x.visible || x.rank !== head.rank || x.owner?.parentElement !== head.owner.parentElement || !x.owner.matches('p')) break;
        if (x.cost > queue[index].cost) index = i;
      }
      if (index > 0) {
        const [next] = queue.splice(index, 1);
        burst += next.cost;
        return next;
      }
    }
    const job = queue.shift();""")
 return t,c
