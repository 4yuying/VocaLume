"""Glossary ablations using literal PFML3 entries, never part of the held-out material."""
from attribution import *
from polarity import allitems
def prompt(text,prev='',pair=None):
 t=direct.parts(text,'ja',prev)
 if pair:
  a,b=pair
  assert a in text and a!=text
  t[-5:-5]=[[direct.TAG+'glossary',True],['<|plamo:index|>',True],[a,False],['<|plamo:item|>',True],[b,False]]
 return t
def examples():
 for lang,first,prior,s in allitems():
  if lang!='ja':continue
  if '方に' in s and '入って'in s:
   yield '分類',s,prior,[('方','那個'),('方には','那個裡面'),('方','那一個')]
  if 'ものでは' in s:
   term=s.split('もの')[-1].rstrip('。')
   yield '否定',s,prior,[(term,'並不是'),(term,'並非'),('もの'+term,'並不是')]
 for name,verb,obj,_ in cases[:9]:
  for act,target in [('届けに来て','送來'),('見せに来て','拿來給我看')]:
   for subj in ['', '私が']:
    s=f'{name}が{subj}{verb}{obj}を{act}くれました。'
    yield '作者'+('反例'if subj else''),s,'',[(act,target),(act+'くれました',target),(act+'くれました',target+'給我' if target=='送來'else'特地'+target)]
def run(label):
 before=ready(2);start=now()
 assert sha(M)==modelsha and (X/'ui-packed/.ready').read_text()==sha(X/'ui-packed'/binfile)
 rows=[['題','類別','原文','前文','來源詞','提示','譯文','耗時μs','最低間距']]
 with Decoder(label,root=X/'ui-packed',lanes=4)as model:
  for i,(kind,text,prev,options) in enumerate(examples(),1):
   for ctx in (['',prev]if prev else ['']):
    for pair in [None]+options:
     row=model.batch([prompt(text,ctx,pair)])[0]
     assert row['status']=='done'
     rows.append([i,kind,text,ctx,*(pair or ['','']),row['value'],row['elapsed_us'],row['metrics'][5]])
   if i%10==0:print('Development',i,flush=True)
 tsv(Y/'開發'/(label+'.tsv'),rows)
 save(X/'runs'/(label+'-load.json'),dict(before=before,after=observe(),start=start,end=now()))
 print('Measured',len(rows)-1,flush=True)
if __name__=='__main__':run(sys.argv[1])
