"""Small, independently toggled changes. Preserve the old reader's scope in every arm."""
from quality import *
def tighten(t):
 a=t.index('    const past = /')
 b=t.index('    // Mark temporal proximity',a)
 t=t[:a]+r'''    const past = /^(?:I|we|you|he|she|it|they|people|visitors|workers|residents|students|children|families|customers|volunteers|(?:the|my|our|their|his|her|this|these|those|local|many|some) (?:[a-z]+ ){0,3}(?:teachers?|visitors?|residents?|customers?|students?|volunteers?|children|parents?|families|members?|people|workers?|passengers?|passersby|owners?|drivers?|shops?|stations?|post offices?|offices?|schools?|museums?|libraries|library|markets?|teams?|staff|clubs?|family|company|factory|council|department|hotels?|theat(?:re|er)s?|towns?|villages?)) used to (?:be|have|do|go|make|come|run|meet|start|end|open|close|work|play|live|collect|pay|use|stop|put|travel|leave|keep|sell|buy|bring|take|walk|get|offer|carry|deliver|return|move|receive|share|hold|visit|call|give|provide|wait|send|serve|spend|eat|drink|stay|drive|need|allow|grow|require|rely|build|practice|practise|watch|read|wear|host|place|write|teach|ride|own|look|attend|store)\b/iu;
    if (past.test(source) && !/\b(?:am|is|are|was|were|be|been|being|get|gets|got|getting|not|never|once|now|currently|still|today|which|that|who|but|whereas|although|while)\b|,/iu.test(source.replace(/used to (?:be|get)\b/iu,'used to')) &&
        !/(?:以前|從前|之前|過去|曾|一度|當時|原本|原先|早先|早年|當年|以往|往常|向來|一直|那時|起初|習慣|用來|用於|被用|用途|現在|目前|如今|不再|將會|那年|當初|從來|先前|原來|從那|昔日|往日|往昔)/u.test(value)) {
      value = '以前，' + value;
    }
'''+t[b:]
 # Keep all photography guards in the same helper.
 a=t.index('    if (/\\bdevelop')
 b=t.index('    if (/\\b(?:twice',a)
 return (t[:a]+t[b:]).replace('Physical delivery versus land, and photographic development versus cinema.', 'Physical delivery versus land.')
def variants(angles=(),layout='calm'):
 web=choose('both',layout)
 t=tighten(web['text-tools.js']);c=web['content.js']
 marker='  // Only polish an eligible final paragraph.'
 polish='    // Taiwan phrase conversion'
 if 'age'in angles:
  t=replace(t,marker,(Q/'bounds.inc').read_text()+'\n'+marker)
  t=replace(t,polish,'    value = preserveAge(value, source, direction);\n'+polish)
  t=replace(t,'    if (!current) return \'\';\n    const original = readableParagraph(prev, blocks, run, direction);',"    if (!current || ageCondition(current, direction)) return '';\n    const original = readableParagraph(prev, blocks, run, direction);")
 if 'place'in angles:
  t=replace(t,marker,(Q/'precision.inc').read_text()+'\n'+marker)
  t=replace(t,polish,'    value = physicalTerms(value, source, direction);\n'+polish)
 if 'compact'in angles:
  c=replace(c,"source.length >= (direction === 'ja-zh' ? 12 : 60)",r"""(source.length >= (direction === 'ja-zh' ? 12 : 60) ||
        (direction === 'en-zh' && source.length >= 28 &&
         /\b(?:their|his|her|its|that|those|this|these|them|then|ones|others|the same|instead|another|former|latter|he|she|they|it|too|either)\b/iu.test(source)))""")
 if 'shift'in angles:
  t=replace(t,'    const nearby = words(excerpt);',r'''    const shift = /\bnow\b/iu.test(current) && !/\b(?:from now|until now|now that|by now|then|now and then)\b/iu.test(current);
    const nearby = words(excerpt);''')
  t=replace(t,r"""    if (!targets.length || targets.some(w => nearby.has(w))) return excerpt;""",r"""    if (!shift && (!targets.length || targets.some(w => nearby.has(w)))) return excerpt;""")
  t=replace(t,'      const earlier = words(complete);',r"""      if (shift && /\b(?:used to|in the past|previously|formerly|last year)\b/iu.test(complete)) return complete;
      const earlier = words(complete);""")
  t=replace(t,'(?:the|their|its|these|those|same|another)\\b','(?:the|their|its|these|those|same|another|now)\\b')
 if 'topic'in angles:
  # Detect a change from one concrete topic to another, e.g. a different profession.
  t=replace(t,'    const subject = previousExcerpt(blocks.get(first).source, direction);',r'''    if (/(?:氏|者|士|学生|職員|先生|選手|運転手|係|店主|市|町|部|社|組合|協会|委員会|子ども|子供|住民|会員|部員|一行|ら|たち)(?:が|は|も)/u.test(original)) return excerpt;
    const subject = previousExcerpt(blocks.get(first).source, direction);''')
 return {'content.js':c,'text-tools.js':t}
def flags(tag):return tag.split('-') if tag!='tight' else []
def stage(names,helper='four',layout='calm'):
 for t in names:
  runtime('angle-'+t,helper,variants(flags(t),layout))
if __name__=='__main__':stage(sys.argv[1:])
