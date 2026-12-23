"""After the sealed reveal, compare passage-level reference delivery and position."""
from trial import *
def run():
 assert (R/'評分封存.json').is_file()and (R/'逐句對照.tsv').is_file()
 key=read(S/'key.json')
 # A source span may be replaced with a name token between the reader and the
 # socket. Reproduce the actual guard for all inputs instead of guessing a hash.
 sources=[a[3] for a in check_questions()]
 cmd="import {protectNames} from './extension/translation-policy.mjs';\n import {readFileSync} from 'node:fs';\n const data=JSON.parse(readFileSync(0,'utf8'));\n console.log(JSON.stringify(data.map(s=>protectNames(s,[]).text)));"
 guards=[['版本','段','原文','傳入文字','SHA256','原生端同一指紋']]
 audit=[['組別','語言','後續段數','App 收到前文','解碼器實際前文','正文數','完稿','保留原文','譯文分行','重複行','裁切','還原差異']]
 details=[['組別','段','語言','類型','原文','譯文','保留原文','譯行數','最終顯示 ms','裁切','前文所在段']]
 for n in ROLE:
  r=read(B/'runs'/(key['runs'][n]+'.json'));active=[]
  if n!='sak':
   tagged=json.loads(sp.check_output(['node','--input-type=module','-e',cmd],input=json.dumps(sources),cwd=B/n,text=True,env=env()))
  for lang,num in [('en',0),('ja',2)]:
   seen=0;refs=0;body=[];diff=0
   for article in r['pages'][num:num+2]:
    prior={}
    diff+=len(article['diff'])
    for v in article['rows']:
     ref=''
     if v['prose']:
      body.append(v)
      if n!='sak':
       wire=tagged[int(v['k'])-1]
       matches=[x for x in r['headingAudit']['rows'] if x['textHash']==digest(wire)]
       if wire!=v['orig']:guards.append([mapping[n],v['k'],v['orig'],wire,digest(wire),len(matches)==1])
       assert len(matches)==1
       hh=matches[0]['headingHash']
       if hh:
        seen+=1
        ref=prior[hh][0] if hh in prior else '同篇前段末句'
        assert prior
        if hh not in prior:
         assert any(digest(text[end+1:].strip())==hh for _,text in prior.values() for end,ch in enumerate(text)if ch in '.!?。！？')
       prior[digest(v['orig'])]=(v['k'],v['orig'])
     details.append([mapping[n],v['k'],lang,'正文'if v['prose']else'標題',v['orig'],v['value'],v['orig']==v['source'],v['lines'],v['ms'],bool(v['clipped']),ref])
   assert len(body)==18 and not diff
   if n!='sak':
    refs=sum('reference '+lang+' true' in x for _,x in r['phases'])
    assert seen==refs,(n,lang,seen,refs)
   audit.append([mapping[n],lang,16,seen if n!='sak' else '',refs if n!='sak' else '',len(body),sum(x['ms']is not None for x in body),sum(x['orig']==x['source'] for x in body),sum(x['lines']==1 for x in body),sum(x['lines']>1 for x in body),sum(bool(x['clipped'])for x in body),diff])
 tsv(R/'姓名保護核對.tsv',guards);tsv(R/'盲測前文與版位.tsv',audit);tsv(R/'盲測含標題.tsv',details)
 print(audit[1:])
if __name__=='__main__':run()
