from lab import *
def change(text,before,after):
 assert text.count(before)==1, before
 return text.replace(before,after)
def clone(which,original='base'):
 assert re.fullmatch('[a-z][a-z0-9]+',which)
 out=B/which
 if out.exists():
  assert (out/'.study6').read_text()==original
 else:
  sp.run(['cp','-cR',str(B/original),str(out)],check=True)
  (out/'.study6').write_text(original)
 return out
def context(t,c,policy):
 inc=(C/'context.inc').read_text()
 if policy in ('cue','focus','broad','linked'):
  cue=(C/'cue.inc').read_text()
  if policy=='focus':cue=cue.split('    if ((excerpt.match')[0]+"    return '';\n"
  if policy=='broad':cue=cue.split('    // A discourse')[0]+'    return excerpt;\n'
  if policy=='linked':cue=cue.split('    // A discourse')[0]+'    // Only a repeated content word makes a new link.\n    if ((excerpt.match'+cue.split('    if ((excerpt.match')[-1]
  inc=change(inc,'    // POLICY\n    return excerpt;\n',cue)
 if policy in ('anchor','group','combined','sense','safe'):
  extra=(C/'anchor.inc').read_text()
  if policy in ('sense','safe'):
   extra=extra.replace('わけで|限らな|限りませ|ではなく|','ではなく|')
   extra=extra.replace('    // An explicit link', '''    // Prefer an article's explicit subject for a return, unless the closer topic is financial.
    if (/(?:返却|返す|返し)/u.test(current)) {
      if (/(?:返済|融資|貸し?付|銀行|借入|借金|債務|ローン|利息|金利|代金|料金|現金|支払|お金|円|返金|保証金)/u.test(excerpt)) return excerpt;
      if (/(?:貸し?出|借り|レンタル)/u.test(subject)) return subject;
    }
    // An explicit link''')
  if policy=='group':
   extra=extra.split('    let first = prev;')[0]+"""    const prior = prev.previousElementSibling;
    const sentence = readableParagraph(prior, blocks, run, direction);
    if (!sentence) return excerpt;
    const two = previousExcerpt(sentence, direction) + excerpt;
    return two.length <= 56 ? previousExcerpt(two, direction) : excerpt;
"""
  inc=change(inc,'    // POLICY\n    return excerpt;\n',extra)
 if policy=='tail':
  inc=change(inc,'    // POLICY\n    return excerpt;',"""    if (typeof Intl.Segmenter !== 'function') return '';
    if (!breakers.has('ja')) breakers.set('ja', new Intl.Segmenter('ja', {granularity:'sentence'}));
    const last = breakers.get('ja').segment(excerpt).containing(excerpt.length - 1);
    return last ? previousExcerpt(last.segment.trim(), direction) : '';""")
 a=t.index('  function articleHeading(');b=t.index('\n  }',a)+4
 t=t[:a]+inc.rstrip()+t[b:]
 c=change(c,"entry.state = 'busy'; entry.source = source; page.pending++;","entry.state = 'busy'; entry.source = source; entry.run = page.run; page.pending++;")
 assert c.count('T.articleHeading(owner, page.blocks, direction)')==2
 c=c.replace('T.articleHeading(owner, page.blocks, direction)','T.articleHeading(owner, page.blocks, direction, run)')
 c=change(c,'const heading = settings.desktop && extensionOn && !priority &&',"const heading = settings.desktop && extensionOn && !priority && page.mode === 'bilingual' &&")
 if policy!='guard':
  c=change(c,"(direction === 'ja-zh' && T.refersBack(source))","direction === 'ja-zh'")
 return t,c
def make(which,policy=None,original='base',schedule=None,width=None,protected=False,mode=None):
 out=clone(which,original)
 def src(n):return B/original/'extension/reader'/n
 t,c=src('text-tools.js').read_text(),src('content.js').read_text()
 if policy:t,c=context(t,c,policy)
 if policy in ('combined','tw','sense','safe'):
  before='    return value.replace(/(仍然|'
  t=change(t,before,(C/'tw.inc').read_text()+before)
 if schedule:
  from scheduling import scheduleVariant
  t,c=scheduleVariant(t,c,schedule)
 if policy=='safe':
  from privacy_rules import tighten
  t,c=tighten(t,c)
 if protected:
  from page_checks import protect
  c=protect(c)
 if width:
  from wide_ts import web
  c=web(c,width)
 if mode:
  from matching import language
  c=language(c,mode)
 for name,txt in [('text-tools.js',t),('content.js',c)]:
  path=out/'extension/reader'/name
  if path.read_text()!=txt:
   assert path.read_bytes()==src(name).read_bytes()
   path.write_text(txt)
  sp.run(['node','--check',str(path)],check=True)
 return out
if __name__=='__main__':
 for name in sys.argv[1:]:make(name,name)
