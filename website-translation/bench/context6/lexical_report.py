"""Report the guard experiment separately, including the unsuccessful extension-only version."""
from post_case import wire
from measure import *
out=R/'詞界後測'
def get(prefix):
 valid=sorted((B/'runs').glob(prefix+'-v*-ok'))
 if not valid:return None
 key=valid[-1].name[:-3];assert sha(B/'runs'/(key+'.json'))==valid[-1].read_text()
 return key
def report():
 cases=[('正式候選','candidate','post-candidate'),('僅改擴充，已淘汰','lexicalb','post-lexicalb'),
        ('兩端一致','lexicalc',get('devlex-paired')),('新擴充配原桌面','lexicalc',get('devlex-old')),('原擴充配新桌面','candidate',get('devlex-reader')),('停用雙路','lexicalc',get('devlex-solo'))]
 records=[['測次','條件','英文正文完稿','英文與候選譯文不同','日文正文完稿','日文含多餘假名','稱謂保留','指紋驗證','還原差異']]
 detail=[['條件','段','原文','送入桌面端的文字','通訊雜湊吻合','完稿','正文含多餘假名','稱謂','完整保留稱謂','最終譯文','顯示 ms','曾有暫譯']]
 names=['田中様','高橋さん','木村様']
 english=[]
 for name,arm,key in cases:
  if not key:continue
  r=read(B/'runs'/(key+'.json'))
  assert not r.get('errors')and not r.get('error')and not r['headingAudit']['invalid']and set(r['network'])=={'https://example.invalid/fixture'}
  en,ja=r['pages'][1:3];enRows=[x for x in en['rows']if x['prose']];jaRows=[x for x in ja['rows']if x['prose']]
  assert len(enRows)==len(jaRows)==9
  english.append([name]+[x['value']for x in enRows])
  dif=sum(x!=y for x,y in zip(english[-1][1:],english[0][1:]))
  hashes={q['textHash']for q in r['headingAudit']['rows']}
  done=remains=kept=match=0
  for i,(row,s)in enumerate(zip(jaRows,wire(arm))):
   ok=hashlib.sha256(s.encode()).hexdigest() in hashes;match+=ok
   value=row['value'];final=bool(value and row['ms']is not None and not value.endswith('…'))
   done+=final;person=next((t for t in names if t in row['orig']),'')
   seen=value.count(person)==1 if person else ''
   kept+=int(bool(seen))
   left=bool(re.search('[ぁ-ヿ]',value.replace(person,'') if person else value))
   remains+=left
   detail.append([name,i+1,row['orig'],s,ok,final,left,person,seen,value,row['ms'],any(v.endswith('…')for t,v in row['trace'])])
  assert match==9
  if name=='兩端一致':assert (done,remains,kept)==(9,0,3)
  records.append([key,name,sum(bool(x['value'])for x in enRows),dif,done,remains,kept,match,len(ja['diff'])+len(en['diff'])])
  print(records[-1])
 tsv(out/'修正逐項.tsv',detail);tsv(out/'修正總表.tsv',records)
 tsv(out/'英文對照.tsv',[['原文']+[a[0]for a in english]]+[[s,*answers]for s,answers in zip(read(C/'additional.json')[0]['paras'],zip(*[a[1:]for a in english]))])
def qa():
 rows=[['測次','項目','結果']]
 for kind in ['compat','private','interrupt','scroll','layout']:
  key=get('check-lex-'+kind)
  if not key:continue
  r=read(B/'runs'/(key+'.json'));p=r['pages']
  if kind=='private':
   passed=len(p)==15 and all(x['excluded']and not x['state']['failed']for x in p)
  if kind=='compat':
   passed=all(x['restored'] and not x['left']and x['state']['done']==x['state']['total'] and not x['state']['failed'] and (x['name']!='custom'or all('青葉會館'in v for v in x['result'])) for x in p if x['name']not in ('input','across'))
   passed=passed and all(x['complete']and x['before']==x['restored'] for x in p if x['name']=='across')
   passed=passed and r['off'].get('error')=='TRANSLATION_DISABLED'
   passed=passed and all(x['edited']=='我已修改原稿，請保留這段。'and x['disabled']=='我保留自己的訊息。'and x['left']==0 and x['resumed']>0 for x in p if x['name']=='input')
  if kind=='interrupt':passed=r['shared'] and all(r['offSame']) and r['noReplay'] and r['draft']=='Keep this draft.'
  if kind=='scroll':passed=len(p[0]['values'])==58 and p[0]['restored']and len(p[1]['display'])==1 and not p[1]['state']['failed']
  if kind=='layout':
   passed=all(len(x['rows'])==13 and not x['diff']and all(y['parallel']and not y['intersects'] for y in x['positions']) and all(y['value']and not y['clipped']for y in x['replaced']+x['rows']) for x in p[:3])and p[3]['complete'] and p[3]['restored']==p[3]['before']
  rows.append([key,kind,bool(passed)])
  print(rows[-1])
 tsv(out/'延伸驗證.tsv',rows)
if __name__=='__main__':report();qa()
