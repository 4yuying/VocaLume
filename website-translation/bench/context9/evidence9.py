"""Round 9 tables. Runs round 8's evidence code unchanged except for the four roles."""
import sys
from pathlib import Path
import trial9
from trial9 import H,Study9
s=(H.parent/'context8/evidence8.py').read_text()
def once(a,b):
 global s
 assert s.count(a)==1,(s.count(a),a);s=s.replace(a,b)
once("NAMES={'v7':'第七輪 UI2 F16','f16':'移植桌面 UI2 F16','web':'移植瀏覽器 WebGPU','sak':'Sakutto 1.15.2'}","NAMES={'v7':'A 第七輪','b':'B Sakutto 移植','c':'C 混合','sak':'D Sakutto 1.15.2'}")
once("chosen=st.fixed()['primary']","st.fixed();chosen='c'")
once("zip(groups['f16'],groups['web'])","zip(groups['b'],groups['c'])")
once("'桌面和瀏覽器同輪差異次數'","'B 和 C 同輪差異次數'")
once("print('Desktop vs browser output differences'","print('B vs C output differences'")
once("st=Study(sys.argv[1])","st=Study9(sys.argv[1])")
sys.modules['trial8'].Y=trial9.R9
exec(compile(s.replace("from trial8 import *","from trial8 import *\nfrom trial9 import Study9"),'evidence9','exec'),dict(__name__='__main__',__file__=str(H.parent/'context8/evidence8.py')))
