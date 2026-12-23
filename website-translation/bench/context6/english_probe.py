"""Controlled English PFML3 checks. This program uses the original development set only."""
from direct import *
from extra_room import room
def probe():
 label='en-source-check'
 target=R/'英文來源語言與前文.tsv'
 rows=[['篇','段','原文','輸入語言','前文','原始輸出','本機推論 μs','請求編號']]
 memo={}
 check()
 before=room(3,native=True)
 with Model('ntiming',label) as model:
  for j,x in enumerate([a for a in article_set() if a['lang']=='en']):
   for i,src in enumerate(x['paras']):
    prev=x['paras'][i-1]if i else ''
    last=re.split(r'(?<=[.!?])\s+',prev)[-1]
    for srcopt in [True,False]:
     for head in list(dict.fromkeys(['',prev,last])):
      entry=parts(src,'en',head,srcopt)
      id=str(entry)
      if id not in memo:memo[id]=model.batch([entry])[0]
      val=memo[id]
      assert val['status']=='done'and val['value']
      rows.append([j+1,i+1,src,'en' if srcopt else '未指定',head,val['value'],val['elapsed_us'],val['id']])
 after=sample()+budget()
 save(B/'runs/en-source-check-load.json',dict(before=before,after=after))
 tsv(target,rows)
 print(len(memo),'development requests. Before and after swap-out',before[-1][-1],after[-1])
if __name__=='__main__':probe()
