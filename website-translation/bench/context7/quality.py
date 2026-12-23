"""Article-only edits applied after the local decoder and its validation have completed."""
from strategy import *
def reader(web,voice=True,meaning=True,referenceMode='near',english=False):
 t=contents('text-tools.js'); c=web
 if voice:
  t=replace(t,"  function articleHeading(owner, blocks, direction, run) {\n    if (!run || location.protocol", "  function articleAllowed(owner) {\n    return !(location.protocol")
  t=replace(t,"owner.closest('article')?.querySelector(privateArea)) return '';","""owner.closest('article')?.querySelector(privateArea));
  }
  function articleHeading(owner, blocks, direction, run) {
    if (!run || !articleAllowed(owner)) return '';""")
  t=replace(t,'  // Only remove adjacent duplicate function words', (Q/'voice.inc').read_text()+'\n  // Only remove adjacent duplicate function words')
  t=replace(t,'function fluentProse(value, source, direction) {','function fluentProse(value, source, direction, report = false) {')
  t=replace(t,'    // Taiwan phrase conversion',"""    if (direction === 'ja-zh') value = omitAddedSpeaker(value, source, report);
    // Taiwan phrase conversion""")
  t=replace(t,'articleHeading, refersBack, fluentProse,','articleHeading, refersBack, reportedAction, fluentProse,')
  c=replace(c,'return T.fluentProse(value, source, direction);',"""const report = direction === 'ja-zh' && value.includes('我') && T.reportedAction(owner, page.blocks, run);
      return T.fluentProse(value, source, direction, report);""")
 if meaning:
  t=replace(t,'  // Only remove adjacent duplicate function words', (Q/'meaning.inc').read_text()+'\n  // Only remove adjacent duplicate function words')
  t=replace(t,'    // Taiwan phrase conversion',"""    if (direction === 'en-zh') value = englishProse(value, source);
    // Taiwan phrase conversion""")
 if english:
  t=replace(t,'  function articleHeading(owner, blocks, direction, run) {',(Q/'reference.inc').read_text()+'\n  function articleHeading(owner, blocks, direction, run) {')
  t=replace(t,"    if (!excerpt || direction !== 'ja-zh') return excerpt;","""    if (direction === 'en-zh') return englishReference(prev, blocks, run, current, excerpt);
    if (!excerpt || direction !== 'ja-zh') return excerpt;""")
 if referenceMode in ('near','nearTime'):
  t=replace(t,'    if (/(?:ではなく|一方|しかし|ところが|[一二三四両]人|彼ら|彼女)/u.test(current)) return excerpt;',"""    // A demonstrative object or a contrast normally points to the
    // adjacent paragraph, even if the section starts with a broader topic.
    if (refersBack(current) || /(?:ではなく|一方|しかし|ところが|[一二三四両]人|彼ら|彼女)/u.test(current)) return excerpt;""")
 if referenceMode=='nearTime':
  t=replace(t,'    if (/(?:[「」『』]|まで|以来|以降|以前|前後|この間|その間|その後|そのあと|それから|その前|この前|その時|直後|直前)/u.test(current)) return \'\';',"""    if (/(?:[「」『』]|以来|以降|以前|前後|この間|その間|その後|そのあと|それから|その前|この前|その時|直後|直前)/u.test(current)) return '';
    if (current.includes('まで')) {
      // A destination, unlike a time boundary, can safely use a nearby referent.
      return /(?:駅|港|入口|出口|学校|交差点|停留所|会場|公園|終点|店|工場|現場|広場|橋|建物)まで(?:歩|走|行|来|向か|戻|運|送)/u.test(current) ? excerpt : '';
    }""")
 if voice or meaning:
  t=replace(t,"  // Only remove adjacent duplicate function words in a plain, final\n  // editorial translation. Do not rewrite quoted speech or glossaries.","  // Only polish an eligible final paragraph. Preserve speech and glossaries.")
 return {'content.js':c,'text-tools.js':t}
def option(name):
 return {'en':dict(voice=False,referenceMode='base'),'jp':dict(meaning=False,referenceMode='base'),'basic':dict(referenceMode='base'),'near':dict(),'nearTime':dict(referenceMode='nearTime'),'both':dict(referenceMode='nearTime',english=True)}[name]
def choose(which,layout='calm'):
 return reader(burst(**changeopts(layout)),**option(which))
if __name__=='__main__':
 for name in sys.argv[1:]:runtime('quality-'+name,'four',choose(name))
