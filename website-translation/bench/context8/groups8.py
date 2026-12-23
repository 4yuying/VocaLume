"""Compare native independent sequences against bounded neighbouring SDK segments.
The latter must be visible, from the current paragraph group only, and already queued.
"""
from assemble8 import CONTENT,TEXT,replace
def neighbors(files):
 c=files[CONTENT]
 c=replace(c,'if (jobs.length >= 8 || !job.pack',"""if (jobs.length >= (first.initial ? 4 : 8) || !job.pack""")
 # Use the actual number of consecutive readable neighbours, not the number
 # found before the user scrolled. Never extend a group around a skipped node.
 c=replace(c,"    const plan = T.lineBatch(jobs.map(job => job.pack.text), first.pack.direction);", """    while (jobs.length > 1 && !lineCurrent(jobs[jobs.length - 1])) jobs.pop();
    const plan = T.lineBatch(jobs.map(job => job.pack.text), first.pack.direction);""")
 files[CONTENT]=c
 t=files[TEXT]
 start=t.index('  function safeShortBody(')
 end=t.index('\n  }',start)
 t=t[:start]+r"""  function safeShortBody(owner, source, blocks, run, direction) {
    // This request already passed the send-time no-glossary, no-quotation
    // and local-only checks. Apply the same strict reader as for context.
    return source.length >= 6 && !sensitive.test(source.normalize('NFKC')) &&
      !/[「」『』“”"<>@#\x60]/u.test(source) &&
      !/(?:さん|ちゃん|くん|さま|様|どの|氏)/u.test(source) &&
      (direction === 'ja-zh' ? /[。？！]$/u.test(source) : /[.!?]$/u.test(source)) &&
      articleAllowed(owner) && readableParagraph(owner, blocks, run, direction) === source;"""+t[end:]
 files[TEXT]=t
 return files
