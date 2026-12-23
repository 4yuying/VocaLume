"""Development work only. Same model and isolated decoder as the on-device helper."""
from lab7 import *
reference()
import direct
class Decoder(direct.Model):
 def __init__(self,label,root=X/'old',lanes=2,flag='f16'):
  assertlab()
  self.name='nfour' if lanes==4 else 'nthree'if lanes==3 else 'two';self.seq=0;self.label=label
  self.log=(X/'logs'/(label+'.log')).open('xb')
  self.p=sp.Popen([str(root/binfile),str(M),str(root/libs),flag],stdin=sp.PIPE,stdout=sp.PIPE,stderr=self.log,env=dict(env(),VL_PAGE_LANES=str(lanes)))
  first=self.p.stdout.readline().split()
  assert first and first[0]==b'ready' and (lanes==2 or int(first[4])==lanes),(label,first)
def run(label):
 root=Y/'開發';out=root/(label+'.tsv');assert not out.exists() and sha(M)==modelsha
 before=ready(2);start=now()
 with Decoder(label)as model:
  rows=[['篇','段','語言','方案','來源','譯文','耗時μs','tokens','最低間距']]
  for j,art in enumerate(read(Q/'development.json'),1):
   text=art['paras'];lang=art['lang']
   for i,s in enumerate(text):
    prev=text[i-1] if i else ''
    lead=text[0] if i>=2 else ''
    opts=[('標準','',True,'zh-hant'),('前文',prev,True,'zh-hant'),('主題',lead,True,'zh-hant'),('自動','',False,'zh-hant'),('自動前文',prev,False,'zh-hant'),('簡中','',True,'zh-hans'),('簡中前文',prev,True,'zh-hans')]
    seen={}
    for name,c,attr,target in opts:
     key=c,attr,target
     if key not in seen:
      row=model.batch([direct.parts(s,lang,c,attr,target)])[0]
      assert row['status']=='done'
      seen[key]=row
     r=seen[key]
     rows.append([j,i+1,lang,name,s,r['value'],r['elapsed_us'],r['pieces'],r['metrics'][5]])
   print('story',j,len(rows)-1,flush=True)
 tsv(out,rows)
 save(X/'runs'/(label+'-load.json'),dict(before=before,after=observe(),start=start,end=now()))
if __name__=='__main__':run(sys.argv[1])
