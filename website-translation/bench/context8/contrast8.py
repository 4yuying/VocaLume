"""Minimal semantic pairs independent of the anonymous articles.
Glossaries are a diagnostic ablation only. The fixture is never read at runtime.
"""
from experiment import *
def cases():
 data=rows(N/'contrasts.tsv')
 assert len(data)==33
 for no,row in enumerate(data[1:],1):
  lang,kind,pattern,s1,t1,s2,t2,near,point=row
  assert lang==('en'if no<=16 else'ja') and s1!=s2 and t1!=t2 and pattern.count('{}')==1
  for letter,(source,term) in zip('ab',[(s1,t1),(s2,t2)]):
   current=pattern.format(source)
   assert current.count(source)==1 and current!=source and current.endswith('.'if lang=='en'else'。')
   yield f'L{no:02d}{letter}',lang,kind,current,source,term,near,point

def build(s,lang,prev,pair=None):
 pr=direct.parts(s,lang,prev)
 if pair:
  source,target=pair
  assert source in s
  pr[-5:-5]=[[direct.TAG+'glossary',True],['<|plamo:index|>',True],[source,False],['<|plamo:item|>',True],[target,False]]
 return pr

def measure(label):
 assertlab()
 assert re.fullmatch('[a-z0-9-]+',label) and not (Z/'開發'/(label+'.tsv')).exists()
 assert sha(ROOT/binfile)==(ROOT/'.ready').read_text() and sha(M)==modelsha
 before=ready(3);started=now()
 detail=[['題','語言','類別','核對','原文','前文','詞','詞義','原文組','前句組','原文與詞庫','前句與詞庫']]
 records=[['題','條件','請求','譯文','詞元','批次時間μs','最低間距','同路複核','複核變更']]
 with Decoder(label,ROOT,lanes=4,flag='f16')as model:
  for k,lang,kind,s,source,term,prev,point in cases():
   prs=[build(s,lang,c,pair)for pair in (None,(source,term))for c in ('',prev)]
   replies=model.batch(prs)
   assert all(t['status']=='done'and t['value'].strip()for t in replies)
   detail.append([k,lang,kind,point,s,prev,source,term,*[v['value']for v in replies]])
   for name,v in zip(detail[0][-4:],replies):
    records.append([k,name,v['id'],v['value'],v['pieces'],v['elapsed_us'],v['metrics'][5],v['metrics'][7],v['metrics'][8]])
   if len(records)%64==1:print(k,len(records)-1,'translations',flush=True)
 assert len(records)==257
 out=Z/'開發'/(label+'.tsv')
 tsv(out,detail);tsv(out.with_name(label+'-記錄.tsv'),records)
 save(out.with_name(label+'-環境.json'),dict(time=started,end=now(),before=before,after=observe(),kv='f16',
       model=modelsha,helper=sha(ROOT/binfile),program=sha(Path(__file__)),data=sha(out),input=sha(N/'contrasts.tsv')))
if __name__=='__main__':
 assert len(list(cases()))==64
 if len(sys.argv)>1:measure(sys.argv[1])
