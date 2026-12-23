"""Round 10, the last confirmation. Round 9's protocol, roles, gate, scoring and rule are
imported unchanged. Only the folder, the frozen file list and the old-question check grow."""
import sys,unicodedata
from pathlib import Path
H10=Path(__file__).resolve().parent
sys.path.insert(0,str(H10.parent/'context9'))
import trial9
from trial9 import *
T.Y=trial9.R9=D/'validation/語境十'
CEDAR=D/'validation/語境九/cedar'
nine=trial9.sources9
def sources10(tags):return nine(tags)+packet(H10)+packet(D/'bench/review9')+packet(D/'bench/review7')+[CEDAR/n for n in ('候選封存.json','新文章.tsv','匿名評分.tsv','逐句對照.tsv','分數.tsv')]
trial9.sources9=sources10
class Study10(Study9):
 def fixed(self,heavy=False):
  f=super().fixed(heavy)
  if not heavy:
   for k,s in f['items'].items():
    if k.startswith('source/bench/context10/'):assert sha(D/k[7:])==s,k
  return f
 def material(self):
  old=unicodedata.normalize('NFKC',(CEDAR/'新文章.tsv').read_text()).casefold()
  assert not any(unicodedata.normalize('NFKC',v[3]).casefold()in old for v in lines(self.source)[1:])
  super().material()
trial9.Study9=Study10
if __name__=='__main__':
 name,op,*a=sys.argv[1:]
 assert op in ('freeze','material','hide','view','expand','seal','reveal','batch','fixed')
 getattr(Study10(name),op)(*a)
