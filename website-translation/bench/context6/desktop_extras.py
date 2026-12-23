from variants import *
def custom(name,s,other):
 if name=='plamo-3-prompt.ts' and 'sense' in other:
  line='    parts.push(tokens(`${tag}context${msg}`), options.pageHeading)\n'
  s=change(s,line,line+(C/'sense.inc').read_text())
 if 'wide' in other:
  from wide_ts import edit
  s=edit(name,s,other)
 return s
