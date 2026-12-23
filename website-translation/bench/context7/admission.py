"""Compare loss of the first free slot and use of secondary article blocks.
Dispatch only jobs already admitted by the reader. Do not read neighbouring text."""
from lab7 import replace
def tune(c,opts):
 if 'resume' in opts:
  c=replace(c,'      const separate = !job.wide || !page.lead;',"""      // The first completion releases its job before the browser paints.
      // A queued follower that can already join the same article need not
      // block the rest of the group until its own translation has finished.
      const separate = !job.wide || (!page.lead && !followsParagraph(job.owner));""")
  c=replace(c,'  function pump() {',"""  function followsParagraph(owner) {
    const previous = owner?.previousElementSibling;
    return !!(owner?.matches('article > p, article > section > p') && previous?.matches('p') &&
      page.blocks.has(previous));
  }
  function pump() {""")
  c=replace(c,"""        const previous = owner?.previousElementSibling;
        const follower = page.lead || (settings.desktop && page.mode === 'bilingual' &&
          owner?.matches('article > p, article > section > p') && previous?.matches('p') &&
          page.blocks.has(previous) && (direction === 'en-zh' || direction === 'ja-zh'));""","""        const follower = page.lead || (settings.desktop && page.mode === 'bilingual' &&
          followsParagraph(owner) && (direction === 'en-zh' || direction === 'ja-zh'));""")
 if 'side' in opts:
  c=replace(c,'    const key = JSON.stringify([direction, local, source, glossary, prose, heading]);',"""    // A current, standalone label may use a separate decoder sequence.
    // It provides no context and cannot join live, form or selection work.
    const label = !priority && !local && !prose && !heading && settings.desktop &&
      ['en-zh','ja-zh'].includes(direction) && !settings.glossary.length && !glossary.length &&
      page.mode === 'bilingual' && source.length >= 10 && source.length <= 230 &&
      owner?.matches('article > blockquote, article > figure > figcaption, aside > :is(h2,h3,h4), aside > :is(ol,ul) > li, body > footer > p, main > :is(p,h1,h2,h3)') &&
      owner.childNodes.length === 1 && owner.firstChild.nodeType === 3 &&
      !owner.closest('[role],[aria-live],form,[contenteditable],[data-private],[data-sensitive],nav,[class*="chat" i],[class*="comment" i],[id*="chat" i],[id*="comment" i],[itemprop="comment"]');
    const key = JSON.stringify([direction, local, source, glossary, prose, heading]);""")
  c=replace(c,"""          !priority && follower && page.run === run && location.href === page.route && page.blocks.size >= 8 &&
          ((owner?.matches('p')""","""          !priority && follower && page.run === run && location.href === page.route && page.blocks.size >= 8 &&
          ((label && parts.length === 1 && !excerpt && !settings.glossary.length && settings.desktop && owner.childNodes.length === 1) ||
          (((owner?.matches('p')""")
  c=replace(c,'''[itemprop="comment"]') ? run : undefined, excerpt);''','''[itemprop="comment"]'))) ? run : undefined, excerpt);''')
  c=replace(c,"""      }, priority, owner, part.length,
        !priority && ['en-zh', 'ja-zh'].includes(direction)""","""      }, priority, owner, part.length,
        (label && parts.length === 1) ||
        !priority && ['en-zh', 'ja-zh'].includes(direction)""")
 return c
