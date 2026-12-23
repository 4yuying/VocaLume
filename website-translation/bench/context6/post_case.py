"""New synthetic challenge for a guard regression. Do not score these as blind material."""
from lab import *
from measure import tsv
HERE=Path(__file__).resolve().parent
def wire(arm):
 code="""import{readFileSync} from 'node:fs'
 import{protectNames}from './extension/translation-guards.mjs'
 console.log(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(s=>protectNames(s,[],[],true).text)))"""
 return json.loads(sp.check_output(['node','--input-type=module','-e',code],input=json.dumps(read(HERE/'additional.json')[1]['paras']),cwd=B/arm,env=env(),text=True))
def test():
 check()
 rows=[['版本','段','原文','送入模型前文字','原生雜湊吻合','譯文','譯文仍含假名','姓名保留','完整並還原']]
 english=[]
 for n in ['candidate','lexicalb']:
  k='post-'+n
  marker=B/'runs'/(k+'-ok')
  path=B/'runs'/(k+'.json')
  if not path.exists():
   try:
    result=run(k,n,'dev',app='window3',strict=False,inputs=HERE/'additional.json')
    marker.write_text(n)
   except AssertionError:
    # Keep the intermediate failure for comparison, never mark it successful.
    if n!='lexicalb' or not path.exists():raise
    result=read(path)
    assert result['pages'][2]['state']['failed'] and not result.get('error')
    print('Incomplete browser-only trial, retained',k)
  else:result=read(path)
  eng,jp=result['pages'][1:3]
  english.append([x['value']for x in eng['rows']])
  readings=wire(n);hashes=[q['textHash']for q in result['headingAudit']['rows']]
  for idx,(before,r)in enumerate(zip(readings,jp['rows'][1:])):
   names=['田中様','高橋さん','木村様']
   ok=hashlib.sha256(before.encode()).hexdigest() in hashes
   assert ok,(idx,before)
   actual=r['value']
   kept=[s for s in names if s in r['orig']]
   other=actual
   for s in kept:other=other.replace(s,'')
   rows.append([n,idx+1,r['orig'],before,ok,actual,bool(re.search('[ぁ-ヿ]',other)),all(s in actual for s in kept) if kept else '',r['ms'] is not None and not jp['diff']])
  print(n,len(readings),'verified hashes',flush=True)
 tsv(B/'artifacts/獨立詞界驗證.tsv',rows)
 print('English control differences, title included',sum(a!=b for a,b in zip(*english)))
 tsv(B/'artifacts/詞界英文對照.tsv',[['原文','修正前','修正後']]+[[a,b,c]for a,b,c in zip([read(HERE/'additional.json')[0]['title']]+read(HERE/'additional.json')[0]['paras'],*english)])
if __name__=='__main__':test()
