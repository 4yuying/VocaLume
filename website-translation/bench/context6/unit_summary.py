"""Save assertion totals and build outcomes. Keep paths and terminal coloring out."""
from measure import *
def main():
 rows=[['範圍','項目','總數','通過','失敗','跳過','原始紀錄 SHA256','處理']]
 def parse(title,test,file,comment):
  text=re.sub(r'\x1b\[[0-9;]*m','',file.read_text())
  if test=='桌面單元測試':
   passed=int(re.search(r'Tests\s+(\d+) passed',text)[1]);assert 'failed'in text.lower()or 'passed'in text
   n=passed;skipped=failed=0
  elif test=='DOM 隱私':
   g=re.search(r'privacy controls (\d+) \[\]',text);assert g
   n=passed=int(g[1]);skipped=failed=0
  else:
   n,passed,failed,skipped=[int(re.search(r'(?:ℹ |# )'+s+r' (\d+)',text)[1])for s in ['tests','pass','fail','skipped']]
   assert n==passed+failed+skipped
  rows.append([title,test,n,passed,failed,skipped,sha(file),comment])
 d=B/'logs'
 parse('第六輪','缺測試環境的第一趟',d/'reader-candidate.log','未包含舊測試所需的 beta.yml，補入相同來源檔案後重測')
 for client,desk,tag in [('candidate','sensewide3','第六輪'),('lexicalc','lexicalc','兩端詞界修正')]:
  root=B/'build'/('desktop-'+desk)
  assert all((root/(n+'-ok')).read_text().strip()=='ok'for n in ('build','tsc','pack'))
  parse(tag,'桌面單元測試',root/'test-local.log','型別、建置、封裝均完成')
  for k,t in [('reader-full','閱讀器'),('localization','在地化'),('grid','DOM 隱私')]:
   parse(tag,t,d/(k+'-'+client+'.log'),'獨立副本')
 for key,tag,msg in [('lexical-initial','早期詞界','真正的姓名與普通名詞相鄰時漏保護，淘汰'),('lexicalB','詞界比對','正規表示式通過，後續真實擴充仍有兩段未完稿'),('lexical3-initial','兩端詞界修正','測試把一般詞庫當成強制鎖詞，分開檢查兩種預期後重測'),('lexical3-confirmed','兩端詞界修正','獨立核對輸入、姓名還原、譯文驗證與使用者指定詞')]:
  parse(tag,'詞界與保留字',d/(key+'.log'),msg)
 tsv(R/'測試與編譯.tsv',rows)
 print('Unit records',len(rows)-1)
if __name__=='__main__':main()
