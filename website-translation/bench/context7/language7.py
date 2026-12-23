"""Compare reference selection and edit policy independently."""
from packets import *
from admission import tune
def refine(options=(),layout='calm',original=None):
 s=(original or selected(layout)).copy()
 t=s['text-tools.js']
 assert set(options)<=set('chain grammar count isolate clause contrast resume side'.split()),options
 s['content.js']=tune(s['content.js'],options)
 if 'contrast'in options:
  t=replace(t,'(?:ではなく|一方|しかし|ところが|[一二三四両]人|彼ら|彼女)','(?:ではなく|一方|しかし|ところが|むしろ|それに対して|反対に|逆に|[一二三四両]人|彼ら|彼女)')
 if 'isolate'in options:
  sig="    if (!current || ageCondition(current, direction)) return '';"
  t=replace(t,sig,sig+r"""
    // In a negative nominal predicate, a preceding positive description can
    // cause the decoder to repeat its polarity. Keep pairing independent.
    if (direction === 'ja-zh' && /(?:た|だ)(?:もの|物)では(?:ない|なかった|ありません|ありませんでした)。$/u.test(current)) return '';""")
 if 'clause'in options:
  sig='  function eligibleLead(node, blocks, run, direction) {'
  t=replace(t,sig,(Q/'clause.inc').read_text()+'\n'+sig)
  t=replace(t,'eligibleLead, refersBack,','eligibleLead, articleAllowed, articleSense, refersBack,')
  s['content.js']=replace(s['content.js'],'    const glossary = T.readingTerms(source, direction, context, user, figure);',"""    let glossary = T.readingTerms(source, direction, context, user, figure);
    if (direction === 'ja-zh' && !priority && settings.desktop && extensionOn &&
        page.mode === 'bilingual' && owner && !figure && !glossary.length && !settings.glossary.length &&
        owner.firstChild?.nodeType === 3 && owner.firstChild.nodeValue.trim() === source && T.articleAllowed(owner)) {
      glossary = T.articleSense(source, direction);
    }""")
 if 'chain'in options:
  sig='  function englishReference(prev, blocks, run, current, excerpt) {'
  t=replace(t,sig,(Q/'topic-link.inc').read_text()+'\n'+sig+'''
    const priorTopic = topicReference(prev, blocks, run, current, excerpt);
    if (priorTopic) return priorTopic;''')
 if 'grammar'in options:
  sig='  // Only polish an eligible final paragraph.'
  t=replace(t,sig,(Q/'fluency.inc').read_text()+'\n'+sig)
  t=replace(t,'    value = physicalTerms(value, source, direction);','    value = physicalTerms(value, source, direction);\n    value = proseStructure(value, source, direction);')
 if 'count'in options:
  t=replace(t,'第[一二三四五六七八九十0-9]+[座個間處條]?','第[一二三四五六七八九十0-9]+[座個間處條家臺張所]?')
  t=replace(t,'閱讀[室區])(?=[。，、；或及和與等]|$)','閱讀[室區])(?=[。，、；或及和與等]|的(?:空間|地點|場所|場地|用地|位置)(?:[。，、；]|$)|$)')
 return {**s,'text-tools.js':t}
def add(tag,opts,base='pack4',layout='calm'):deploy(tag,base,layout,web=refine(opts,layout))
if __name__=='__main__':
 for spec in sys.argv[1:]:
  name,*args=spec.split(':')
  add(name,*([args[0].split('-'),*args[1:]]if args else[[]]))
