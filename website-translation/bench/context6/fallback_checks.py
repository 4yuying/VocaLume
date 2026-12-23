"""Verify the independent single-path regression from raw browser records and source files."""
from pathlib import Path
import sys,zipfile,hashlib,csv,io,subprocess,tempfile,json,re
C=Path(__file__).resolve().parent;D=C.parents[1];R=D/'validation/語境六';P=R/'詞界後測/單路回退'
def h(b):return hashlib.sha256(b).hexdigest()
def check(folder=None,write=False):
 assert __debug__
 info=json.loads((P/'開發修正封存.json').read_text())
 for name,digest in info['items'].items():
  assert not Path(name).is_absolute() and '..'not in Path(name).parts
  assert h((D/name).read_bytes())==digest
 with zipfile.ZipFile(P/'單路前後原始碼.zip')as z,zipfile.ZipFile(P.parent/'詞界前後原始碼.zip')as prior:
  files=[k[len('proposed/'):]for k in z.namelist()if k.startswith('proposed/')]
  assert len(files)==4 and len(z.namelist())==8
  if folder:tmp=Path(tempfile.mkdtemp(prefix='verify-single-',dir=folder))
  for f in files:
   assert not Path(f).is_absolute()and '..'not in Path(f).parts
   if 'proposed/'+f in prior.namelist():assert z.read('proposed/'+f)==prior.read('proposed/'+f)
   assert z.read('proposed/'+f)!=z.read('fallback/'+f)
   if folder:
    p=tmp/f;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(z.read('proposed/'+f))
  assert h(z.read('fallback/extension/background.js'))==info['reader']
  if folder:
   for flags in [['--check'],[]]:
    subprocess.run(['git','apply','--whitespace=error',*flags,str(P/'單路修正.patch')],check=True,cwd=tmp)
   for f in files:assert (tmp/f).read_bytes()==z.read('fallback/'+f)
 with zipfile.ZipFile(R/'實機證據.zip')as z:
  def raw(k):return json.loads(z.read('VLWeb471/study6/runs/'+k+'.json'))
  # Keep the first, mismatched protocol and require separate checks for each mode.
  bad=raw('devlex-fallback-interrupt-v0')
  assert 'assert.ok(report.shared)'in bad['error']and not bad['shared']
  table=[['條件','段','原文','修正前','修正後','有差異','修正前多餘假名','修正後多餘假名','受保護稱謂']]
  checks=[['測次','驗證內容','結果']]
  for k in ['solo','paired','interrupt','interruptSingle','private','compat','layout','scroll']:
   key='devlex-fallback-'+k+('-v1'if k=='interrupt'else'-v0')
   r=raw(key)
   assert not r.get('errors')and not r.get('error')and set(r['network'])=={'https://example.invalid/fixture'}
   assert 'org.jtl.companion'in r['native']['started']and not r['headingAudit']['invalid']
   haspair=any('Model phase page-batch'in item for _,item in r['phases'])
   assert haspair==(k in ('paired','interrupt'))
   p=r['pages']
   if k in ('paired','solo'):
    prior=raw('devlex-'+k+'-v0')
    assert len(p)==6 and p[3]['name']=='long' and len(p[3]['rows'])==44
    for pg in p:
     assert not pg['diff']and pg['metrics']['coverage']==pg['metrics']['total']==len(pg['rows'])
     assert all(row['value'] and not row['value'].endswith('…') and not row['clipped']and row['ms']is not None and row['lines']<=1 for row in pg['rows'])
    labels=['田中様','高橋さん','木村様']
    for i,lang in [(1,'英文'),(2,'日文')]:
     a,b=[[row for row in j['pages'][i]['rows']if row['prose']]for j in [prior,r]]
     assert len(a)==len(b)==9
     changes=oldbad=newbad=names=0
     for nr,(before,after)in enumerate(zip(a,b),1):
      orig=before['orig'];assert orig==after['orig']
      old=before['value'];new=after['value']
      term=next((s for s in labels if s in orig),'')
      if term:
       assert new.count(term)==old.count(term)==1;names+=1
      def kana(x):return bool(re.search('[ぁ-ヿ]',x.replace(term,'') if term else x))
      changes+=int(old!=new);oldbad+=int(kana(old));newbad+=int(kana(new))
      table.append([('單路' if k=='solo'else'雙路')+lang,nr,orig,old,new,old!=new,kana(old),kana(new),term])
     count=6 if k=='solo'and i==2 else 0
     assert (changes,oldbad,newbad,names)==(count,count,0,3 if i==2 else 0)
    test='英日各 9 段、三處稱謂、44/44 長頁、快取與原文還原'
   elif k.startswith('interrupt'):
    assert r['shared']==haspair and all(r['offSame']) and r['noReplay']and r['draft']=='Keep this draft.'
    assert r['before'][0]['done']<r['before'][0]['total']
    assert len(r['route'])==len(r['back'])==1 and '博物館'in r['route'][0][1] and '圖書館'in r['back'][0][1]
    test='雙分頁執行中停用、未送出輸入、重新啟用與站內換頁'
   elif k=='private':
    assert len(p)==15 and all(x['excluded']and not x['state']['failed']for x in p)
    test='15 項語境來源與隱私檢查'
   elif k=='compat':
    assert all(x['restored']and not x['left']and x['state']['done']==x['state']['total']and not x['state']['failed']for x in p if x['name']not in ('input','across'))
    assert all('青葉會館'in v for v in next(x for x in p if x['name']=='custom')['result'])
    assert all(x['complete']and x['before']==x['restored'] for x in p if x['name']=='across')
    assert r['off'].get('error')=='TRANSLATION_DISABLED'
    assert all(x['edited']=='我已修改原稿，請保留這段。'and x['disabled']=='我保留自己的訊息。'and x['left']==0 and x['resumed']>0 for x in p if x['name']=='input')
    test='自訂詞庫、輸入、跨段選取及總開關'
   elif k=='layout':
    assert all(len(x['rows'])==13 and not x['diff']and all(y['parallel']and not y['intersects']for y in x['positions'])and all(y['value']and not y['clipped']for y in x['replaced']+x['rows']) for x in p[:3]) and p[3]['complete']and p[3]['restored']==p[3]['before']
    test='三種寬度、雙語與替換、選取浮窗'
   else:
    assert len(p[0]['values'])==58 and p[0]['restored']and len(p[1]['display'])==1 and not p[1]['state']['failed']
    test='58 個位置與動態改文'
   checks.append([key,test,'通過'])
  for name,rows in [('單雙路逐句',table),('單路與交叉檢查',checks)]:
   buf=io.StringIO(); csv.writer(buf,delimiter='\t',lineterminator='\n').writerows(rows)
   f=P/(name+'.tsv')
   if write and not f.exists():f.write_text(buf.getvalue())
   assert buf.getvalue()==f.read_text()
 print('單路修正、36 項前後對照、兩次 44/44、單雙路跨頁取消及八組迴歸通過')
if __name__=='__main__':check(Path(sys.argv[sys.argv.index('--apply')+1])if '--apply'in sys.argv else None,'--write'in sys.argv)
