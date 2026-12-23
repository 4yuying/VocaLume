"""Read-only checks for real development trials (fully synthetic articles)."""
from trial7 import *
arms=['ui-packed','ui-v6','sak','ui-grammar','ui-count','ui-chain','ui-joined']
def dev(prefix,tags):
 rows=[['篇組','段','語言','原文',*tags]]
 hits=[['篇組','段','引擎','已送前文','前文段','同組','詞庫','原文','譯文']]
 run=[['測次','處理成功','頁數','正文','壓力','其他推論','實測 UI','負載紀錄 SHA256','原始結果 SHA256']]
 different=[['篇組','測試','英前文','日前文','英不同譯文','日不同譯文','英不同段','日不同段']]
 for doc in [1,2,3]:
  source=Q/['development.json','development-b.json','development-c.json'][doc-1]
  src=[s for p in read(source)for s in p['paras']]
  translations=[]
  for tag in tags:
   label=f'd{doc}{prefix}-{tag}'
   fp=X/'runs'/(label+'.json');lp=X/'runs'/(label+'-load.json')
   state=read(lp);assert state['input']==sha(source) and state['arm']==tag and not state['status']
   r=check(read(fp),tag=='sak','blind')
   fixture_check(r,'blind')
   content=[x for p in r['pages']for x in p['rows'][1:]]
   assert [row['orig']for row in content]==src
   pressure,other=[max(i[n]for i in state['during'])for n in (2,3)]
   run.append([label,True,len(r['pages']),len(content),pressure,other,r.get('ui',{}).get('version','1.15.2'),sha(lp),sha(fp)])
   results=[row['value']for row in content]
   translations.append(results)
   requests=r.get('headingAudit',{}).get('rows',[])
   counts=[0,0];diff=[[],[]]
   for n,(original,value) in enumerate(zip(src,results)):
    same=[a for a in requests if a['textHash']==digest(original)]
    c=next((a['headingHash']for a in same if a['headingHash']),None)
    idx=next((j+1 for j,p in enumerate(src)if digest(p)==c),None) if c else None
    assert not idx or (idx-1)//9==n//9 and idx<n+1
    hits.append([doc,n+1,tag,bool(c) if same else None,idx,any(a['group']for a in same)if same else None,any(a['terms']for a in same)if same else None,original,value])
    counts[n//18]+=bool(c)
    if translations[0][n]!=value:diff[n//18].append(n+1)
   different.append([doc,tag,*(['','']if tag=='sak'else counts),*map(len,diff),*[','.join(map(str,l))for l in diff]])
  for i,original in enumerate(src):rows.append([doc,i+1,'en'if i<18 else'ja',original,*[v[i]for v in translations]])
 for filename,data in [('開發題',rows),('前文',hits),('實機核對',run),('差異',different)]:
  tsv(Y/'開發'/(prefix+'-'+filename+'.tsv'),data)
 print(len(run)-1,'runs',len(hits)-1,'translated paragraphs')
if __name__=='__main__':dev(sys.argv[1],sys.argv[2:]or arms)
