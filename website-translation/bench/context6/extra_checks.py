"""Independent, portable checks for the supplementary rotation, display audit and word boundaries."""
import hashlib, json, statistics as stats, zipfile, tempfile, subprocess, csv
from pathlib import Path
R=Path(__file__).resolve().parents[2]/'validation/語境六'
def table(path):
 with (R/(path+'.tsv')).open() as f:
  return list(csv.reader(f,delimiter='\t'))
def digest(data):return hashlib.sha256(data).hexdigest()
def word_copy(folder):
 where=R/'詞界後測'
 patch=where/'詞界修正.patch'
 with zipfile.ZipFile(where/'詞界前後原始碼.zip')as arc:
  assert arc.testzip()is None
  edits=[s[7:] for s in arc.namelist()if s.startswith('study6/')]
  assert len(edits)==6 and all(not Path(s).is_absolute()and '..'not in Path(s).parts for s in edits)
  assigned=json.loads((R/'候選封存.json').read_text())['items']
  for f in edits:
   k='VLWeb471/study6/candidate/'+f
   if k in assigned:assert assigned[k]==digest(arc.read('study6/'+f))
   assert arc.read('study6/'+f)!=arc.read('proposed/'+f)
  if folder:
   tmp=Path(tempfile.mkdtemp(prefix='check-terms-',dir=folder))
   for f in edits:
    p=tmp/f;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(arc.read('study6/'+f))
   for flags in [['--check'],[]]:
    subprocess.run(['git','apply','--whitespace=error',*flags,str(patch)],check=True,cwd=tmp)
   for f in edits:assert (tmp/f).read_bytes()==arc.read('proposed/'+f)
   print('詞界補丁可獨立重建',tmp)
def extra(folder=None):
 word_copy(folder)
 with zipfile.ZipFile(R/'實機證據.zip')as z:
  def data(key):return z.read('VLWeb471/study6/'+key+'.json')
  def raw(key):return json.loads(data(key))
  names={'base':'第五輪','candidate':'第六輪','sak':'Sakutto 1.15.2'}
  rotations=raw('sealed/speed')+raw('sealed/supplement')
  assert [r[1]for r in rotations[9:]]==raw('sealed/supplement-order')['order']==[r[1]for r in rotations[:3]]
  tab=table('額外交錯逐趟')
  assert len(tab)==13
  heads=tab[0]
  med={(n,metric):nums for n,metric,*nums in table('額外交錯敏感度')[1:]}
  daily={b:[]for b in names}
  for i,((num,arm,label),row) in enumerate(zip(rotations,tab[1:])):
   item=raw('runs/'+label);audit=raw('runs/'+label+'-load')
   assert row[:3]==[str(num),names[arm],label]and not item.get('error')and not item['errors']
   assert set(item['network'])=={'https://example.invalid/fixture'}and 'Chrome/145.' in item['ua']
   if arm=='sak':assert item['backend']['backend']=='webgpu'and not item['backend']['gpuFallback']
   else:assert not item['requests']and 'org.jtl.companion'in item['native']['started']
   mark=raw('sealed/'+label+'-ok')
   assert mark['ok']and mark['uncontaminated']and mark['sha']==digest(data('runs/'+label))
   assert len(audit['before'])>=5 and max(x[1]for x in audit['before'][-5:])<430
   assert all(x[2:4]==[1,0]for x in audit['before'][-5:]+audit['during'])
   long=item['pages'][3]
   assert len(long['rows'])==long['metrics']['coverage']==44 and len(set(x['k']for x in long['rows']))==44
   for pg in item['pages'][:6]:
    assert not pg['diff'] and pg['metrics']['coverage']==pg['metrics']['total']==len(pg['rows'])
    for r in pg['rows']:
     assert r['value'].strip()==r['verbatim'].strip() and r['ms']==r['trace'][-1][0] and not r['clipped'] and r['lines']<=1
     assert r['value']and not r['value'].endswith('…')and r['value']!=r['orig']
     if arm!='sak':assert r['orig']==r['source']
   scores={}
   for kind,pg in zip(['英文','日文','長頁'],item['pages'][1:4]):
    start=next(x['ms']for x in pg['rows']if x['prose']and x['visible'])
    end=max(x['ms']for x in pg['rows'])
    for label2,value in [('首段',start),('後續',end-start),('全文',end),('首屏',max(x['ms']for x in pg['rows']if x['visible']))]:
     k=kind+label2
     assert value==float(row[heads.index(k)])
     scores[k]=value
   daily[arm].append(scores)
  for arm,group in daily.items():
   for k in group[0]:
    vals=[s[k]for s in group]
    assert [stats.median(vals[:3]),vals[-1],stats.median(vals)]==list(map(float,med[names[arm],k]))
  print('額外交錯實測、四趟中位數和 528 個長頁位置通過')
  aligned=table('同模式版位總表')[1:]
  assert len(aligned)==9
  for arm,tag in [('base','prev'),('candidate','v6'),('sak','sak-reset')]:
   pages=raw('runs/check-'+tag+'-layout')['pages']
   for w,pg in zip([320,390,1140],pages[:3]):
    rec=next(r for r in aligned if r[:2]==[names[arm],str(w)])
    assert pg['overflow'][1]==w and not pg['diff'] and pg['overflow'][2]=='Do not edit my draft.'
    assert len(pg['rows'])==len(pg['positions'])==len(pg['replaced'])==13
    if arm=='sak':
     assert pg['initial']['display']==pg['state']['display']==pg['next']['display']=='bilingual'
     assert pg['swapped']['display']=='replace'
    assert int(rec[4])==sum(x['orig']==x['source']for x in pg['rows'])
    assert int(rec[6])==sum(bool(x.get('intersects'))for x in pg['positions'])
    assert int(rec[7])==sum(bool(x['clipped'])for x in pg['rows'])
    assert rec[20]=='True'
   a=pages[-1]
   assert a['before']==a['restored']
   assert a['complete']or any('selection'in s[1]and len([line for line in s[-1].splitlines()if line.endswith('。')])>=2 for s in a['popup'])
  print('三種寬度的真實版位、顯示模式與浮窗選取通過')
  d=table('詞界後測/修正逐項')[1:]
  checks=table('詞界後測/修正總表')[1:]
  assert len(d)==9*len(checks)
  for key,name,*summary in checks:
   payload=raw('runs/'+key)
   assert not payload.get('errors') and not payload.get('error')
   trace={item['textHash']for item in payload['headingAudit']['rows']}
   jp=[r for r in payload['pages'][2]['rows']if r['prose']]
   proof=[r for r in d if r[0]==name]
   assert len(proof)==len(jp)==9
   for j,(rec,real)in enumerate(zip(proof,jp)):
    assert str(j+1)==rec[1]and real['orig']==rec[2]and real['value']==rec[9]
    assert digest(rec[3].encode())in trace and rec[4]=='True'
    assert bool(real['value']and real['ms']is not None)==(rec[5]=='True')
   assert int(summary[2])==sum(x[5]=='True'for x in proof)
   if name=='兩端一致':
    assert summary[2:]==['9','0','3','9','0']
    assert all(r[5:7]==['True','False']for r in proof)
    assert all(not r[7]or r[9].count(r[7])==1 for r in proof)
  print('詞界檢查保留失敗和完成案例，送達文字指紋相符')
if __name__=='__main__':extra()
