"""Round 12's final candidate: pack12.py plus the fast word table (words/). Same tokens, see words/compare.cpp."""
import sys
from pathlib import Path
H=Path(__file__).resolve().parent
sys.path.insert(0,str(H))
import pack12
from pack12 import pack8,assemble8
S='desktop-app/scripts/'
import subprocess
inner=subprocess.run
def linked(cmd,*a,**k):
 if isinstance(cmd,list)and 'clang++'in cmd and str(cmd[-1]).endswith('/plamo-page'):cmd=[cmd[0],cmd[1],'-I'+str(H/'words'),*cmd[2:]]
 return inner(cmd,*a,**k)
subprocess.run=linked
quick=pack12.option
def option(flags):
 files=quick(flags)
 for n in('plamo-page.mm','plamo-words.h'):files[S+n]=(H/'words'/n).read_text()
 return files
pack8.option=assemble8.option=option
if __name__=='__main__':
 action,*a=sys.argv[1:]
 if action=='build':pack8.runtime8(a[0],a[1:])
 elif action=='source':print(pack8.source(a))
