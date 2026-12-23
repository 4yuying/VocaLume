"""Apply a verified v1.15.2 text planner to a fresh VocaLume UI2 research tree.

The v7 dictionary is the only mutation target. Use batch=False to isolate the
sentence planner. body=True additionally permits constrained article siblings.
"""
from pathlib import Path
from textwrap import indent

HERE = Path(__file__).resolve().parent
TEXT = 'extension/reader/text-tools.js'
CONTENT = 'extension/reader/content.js'
CLIENT = 'extension/reader-background.mjs'
BACK = 'extension/background.js'


def part(name):
    return (HERE / (name+'.inc')).read_text(encoding='utf-8').rstrip()+'\n'


def once(s, key, replacement):
    if s.count(key) != 1:
        raise ValueError('Expected exactly one match for '+key[:100])
    return s.replace(key, replacement)


def apply(files, batch=True, body=False):
    if body and not batch:
        raise ValueError('body requires batch')
    text = files[TEXT]
    client = files[CONTENT]
    if 'const sakutto = ' in text:
        raise ValueError('Sakutto planner already installed')
    helpers = indent(part('planner'),'  ')+'\n'+part('sizing')
    names = 'articlePieces, joinArticle, '
    if batch:
        # Reuse the same location and real glyph safeguards as v7. Extract
        # two functions without weakening any existing article predicate.
        text = once(text,"  function articleAllowed(owner) {", "  function eligiblePage() {")
        a = text.index('  function eligiblePage() {')
        m = text.index(" ||\n        !owner?.matches(", a)
        text = text[:m]+");\n  }\n  function articleAllowed(owner) {\n    return eligiblePage() && !("+text[m+len(' ||\n        '):]
        a = text.index("    for (let el = node;", text.index("  function readableParagraph("))
        m = text.index("    return entry.source;", a)
        area = text[a:m].replace("return '';","return false;")
        text = text[:a]+"""    return visibleReference(node, text) ? entry.source : '';
  }
  function visibleReference(node, text) {
"""+area+"    return true;"+text[m+len("    return entry.source;"):]
        helpers += '\n'+part('budget')
        if body:
            # The queue already excludes every assigned heading. At dispatch,
            # do not invent a heading for a context-free short paragraph that
            # never requested one. Re-check when the original length permits it.
            helpers = once(helpers, "        articleHeading(owner, blocks, direction, run)) return false;",
              "        (source.length >= (direction === 'ja-zh' ? 12 : 28) && articleHeading(owner, blocks, direction, run))) return false;")
        names += 'lineBatch, acceptLines, safeLabel, safeShortBody, '
    text = once(text,'  function readerParts(',helpers+'\n  function readerParts(')
    text = once(text,'fluentProse, readerParts,','fluentProse, '+names+'readerParts,')
    client = once(client,'      const parts = owner || priority ?',"""      const article = owner && !priority && !local && !glossary.length && !settings.glossary.length &&
        settings.desktop && page.mode === 'bilingual' && ['en-zh','ja-zh'].includes(direction) &&
        owner.matches('article > p, article > section > p') && !prose && !source.includes('<i');
      const parts = article ? T.articlePieces(source, direction) : owner || priority ?""")
    client = once(client,'.then(results => results.join(','.then(results => article ? T.joinArticle(results) : results.join(')
    if batch:
        client = once(client,'  function pump() {',part('queue').replace('__BODY_SELECTOR__',', article > p, article > section > p' if body else '')+'\n  function pump() {')
        client = once(client, '      const separate = !job.wide || (!page.lead && !followsParagraph(job.owner));',"""      const pack = takeLines(job);
      const separate = !pack && (!job.wide || (!page.lead && !followsParagraph(job.owner)));""")
        client = once(client, '      job.run().then(job.resolve, job.reject).finally(() => {',"""      const pending = pack ? sendLines(pack).catch(error => {
        for (const member of pack.jobs) member.reject(error);
      }) : job.run().then(job.resolve, job.reject);
      pending.finally(() => {""")
        client = once(client,'size = 120, wide = false)','size = 120, wide = false, pack)')
        client = once(client,'{run, resolve, reject, owner, wide, cost:', '{run, resolve, reject, owner, wide, pack, cost:')
        client = once(client,'    const key = JSON.stringify([direction, local, source, glossary, prose, heading]);',"""    const pack = owner && !priority && !local && !heading && !prose && !glossary.length && !settings.glossary.length
      ? lineRequest(owner, source, direction, generation, run) : undefined;
    const key = JSON.stringify([direction, local, source, glossary, prose, heading, ...(pack ? [run, pack.id] : [])]);""")
        client = once(client,'part.length <= 420 && !glossary.length && !settings.glossary.length)))',
          'part.length <= 420 && !glossary.length && !settings.glossary.length, parts.length === 1 ? pack : undefined)))')
        files[CLIENT] = once(files[CLIENT],"    if (message?.type === 'reader-local-recovery') {",part('dispatch')+"    if (message?.type === 'reader-local-recovery') {")
        files[BACK] = once(files[BACK]," if(local==='recover-lead'){",part('local')+" if(local==='recover-lead'){")
    files[TEXT] = text
    files[CONTENT] = client
    return files
