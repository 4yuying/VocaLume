"""Offline diagnostics on synthetic development articles. Never run this against an external page."""
from probe import *
def scenarios(a,i):
 lang=a['lang'];pp=a['paras'];p=pp[i-1]if i else '';topic=pp[0]if i else ''
 previous=' '.join(pp[max(0,i-2):i])
 title=a['title']+('。'if lang=='ja'else'.')
 past=pp[:i]
 if lang=='ja':
  actor=next((q for q in reversed(past)if re.search(r'(?:[一-龥]{2,}|[ァ-ヺー]{2,}|私たち|私)(?:が|は|たちが|たちは)',q)),p)
 else:
  actor=next((q for q in reversed(past)if re.match(r'(?:A|An|The|Our|Two|Several) ',q)),p)
 return [('原文',''), ('近鄰',p), ('起點',topic), ('雙段',previous), ('題名',title), ('主語',actor)]
def run(label):
 assertlab()
 before=ready(2)
 with Decoder(label)as model:
  rows=[['篇','段','語言','方案','來源','譯文','耗時μs','tokens','最低間距','前文']]
  for j,a in enumerate(read(Q/'development.json')+read(Q/'development-b.json'),1):
   for i,s in enumerate(a['paras']):
    seen={}
    for name,c in scenarios(a,i):
     if c not in seen:
      row=model.batch([direct.parts(s,a['lang'],c)])[0]
      assert row['status']=='done'
      seen[c]=row
     r=seen[c]
     rows.append([j,i+1,a['lang'],name,s,r['value'],r['elapsed_us'],r['pieces'],r['metrics'][5],c])
   print('Dev',j,len(rows)-1,flush=True)
  tsv(Y/'開發'/(label+'.tsv'),rows)
 save(X/'runs'/(label+'-load.json'),dict(before=before,after=observe(),end=now()))
if __name__=='__main__':run(sys.argv[1])
