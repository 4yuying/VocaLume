from measure import *
from layout import summarize
def run():
 rows=[['測次','擴充','桌面','開發題正文','完稿','裁切','還原差異','實際送到 App 的前文','解碼器前文','頁面雙路','本機解碼']]
 for n,web,app in [('candidate','第六輪','第六輪'),('legacy','第五輪','第六輪'),('oldapp','第六輪','第五輪'),('solo','第六輪','第六輪，停用雙路')]:
  for suffix in ['','-b']:
   key='dev-'+n+suffix
   assert (B/'runs'/(key+'-ok')).exists()
   r=read(B/'runs'/(key+'.json')); p=r['pages'][1:3]
   assert not r['errors'] and not r.get('error') and set(r['network'])=={'https://example.invalid/fixture'}
   passages=[x for a in p for x in a['rows'] if x['prose']]
   done=sum(x['ms'] is not None and bool(x['value']) and not x['value'].endswith('…') for x in passages)
   clips=sum(bool(x['clipped']) for x in passages)
   diff=sum(len(q['diff'])for q in r['pages'])
   assert len(passages)==done==18 and not clips and not diff
   count=sum(bool(x['headingHash']) for x in r['headingAudit']['rows'])
   refs=sum('reference ja true'in m or 'reference en true'in m for _,m in r['phases'])
   paired=any('paired-capable' in m for _,m in r['phases'])
   direct=any('decoder=direct' in m for _,m in r['phases'])
   assert paired==(n!='solo') and direct and refs==(count if paired else 0)
   rows.append([key,web,app,len(passages),done,clips,diff,count,refs,paired,direct])
 tsv(R/'舊版與本機回退.tsv',rows)
 tests=[['項目','結果','細節']]
 def rec(name,ok,comment):
  tests.append([name,'通過' if ok else '未過',comment])
  assert ok,name
 def loadrun(mode):
  key='check-v6-'+mode
  assert (B/'runs'/(key+'-ok')).exists()
  r=read(B/'runs'/(key+'.json'))
  assert not r['errors'] and not r.get('error') and set(r['network'])=={'https://example.invalid/fixture'} and not r['headingAudit']['invalid']
  return r
 comp=loadrun('compat')
 for p in comp['pages']:
  name=p['name']
  if name=='across':rec('跨段選取',p['complete'] and p['before']==p['restored'],p['html'])
  elif name=='input':
   rec('編輯中不覆寫',p['edited']=='我已修改原稿，請保留這段。' and p['disabled']=='我保留自己的訊息。' and p['left']==0,'編輯與關閉翻譯時均保留使用者內容')
   rec('聊天新增內容',p['resumed']>0 and any('等'in x for x in p['newChat']),'、'.join(p['newChat']))
  else:
   ok=p['restored'] and not p['left'] and p['state']['failed']==0 and p['state']['done']==p['state']['total'] and p['extent'][0]==p['extent'][1]
   if name=='custom':ok=ok and all('青葉會館'in m for m in p['result'])
   label={'english':'英文文章','equipment':'借用和金融','charts':'圖說和樂團','inline':'行內連結與保留字','custom':'使用者詞庫','back':'重新開啟'}[name]
   rec(label,ok,' ／ '.join(p['result']))
 rec('總開關阻擋',comp['off'].get('error')=='TRANSLATION_DISABLED','擴充收到停用狀態')
 inter=loadrun('interrupt')
 rec('跨分頁取消',inter['shared'] and all(inter['offSame']) and inter['noReplay'] and inter['draft']=='Keep this draft.','雙路運作中關閉，兩頁原文與草稿保留，重開無舊請求回放')
 rec('跨路由更新',len(inter['route'])==1 and len(inter['back'])==1,'各有一份新譯文')
 scroll,dyn=loadrun('scroll')['pages']
 rec('快速捲動',len(scroll['values'])==58 and all(x['count']==1 for x in scroll['values'])and not scroll['status']['failed'] and scroll['restored'],'58 個位置各一份譯文，重新還原')
 rec('動態替換',len(dyn['display'])==1 and not dyn['state']['failed'],dyn['original']+' → '+dyn['display'][0])
 privacy=loadrun('private')['pages']
 rec('原生通訊隱私',len(privacy)==15 and all(x['excluded'] and not x['state']['failed']for x in privacy),'不同分頁使用相同正文和不同前文，核對雜湊。雙語和替換均未送出混合區塊中的測試私密內容')
 grid=read(B/'runs/privacy-grid-candidate.json')
 rec('DOM 前文檢查',len(grid)==78 and all(x['pass']for x in grid),'78 組合成網頁，包括遮擋、不可見、敏感與不連續段落')
 tsv(R/'隱私逐項.tsv',[['區段','項目','通過','前文 SHA256','原生請求','說明']]+[['原生',x['name'],bool(x['excluded']),x.get('heading')or '',x['requests'],'完整復原'if x.get('restored')else '']for x in privacy]+[['DOM',x['name'],x['pass'],'','',str(x['actual'] or '')]for x in grid])
 tsv(R/'功能驗證.tsv',tests)
 print(len(tests)-1,'control groups,',len(privacy),'native,',len(grid),'DOM')
if __name__=='__main__':run()
