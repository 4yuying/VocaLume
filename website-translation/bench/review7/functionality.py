"""Recheck exported product evidence. All inputs are from local synthetic documents."""
from pathlib import Path
from collections import Counter
from checks import read,h,table
from paired import put
from replay import markers
import re,sys,hashlib

def privacy(folder,case,r):
 controls=(Path(__file__).resolve().parents[1]/'context6/controls/fitness.mjs').read_text()
 def fixture(n):
  return re.search(r"const "+n+r"='([^']+)'",controls)[1]
 def digest(t):return hashlib.sha256(t.encode()).hexdigest()
 a,b,target=[digest(fixture(n))for n in ('previous','other','target')]
 secret=fixture('secret')
 never={digest(fixture(k))for k in ('placeholder','secret','password')}
 never.add(digest(fixture('prefix')+secret))
 never.add(digest(re.search("kind==='sensitive'\\?'([^']+)'",controls)[1]))
 records=r['headingAudit']['rows']
 prompts=table(folder/(case+'-prompt.tsv'))
 coded={(row[3],row[4])for row in prompts}
 assert not any(h in never for pair in coded for h in pair)
 assert (target,a) in coded and (target,b) in coded
 assert not any(v[k] in never for v in records for k in ('textHash','headingHash'))
 cursor=0
 for case in r['pages']:
  name=case['name'];group=records[cursor:cursor+case['requests']]
  cursor+=case['requests']
  if name.startswith('private-'):
   assert len(group)==1 and not group[0]['headingHash']
   continue
  heading=a if name in ('allowed','other-tab')else b if name=='other-context'else None
  assert [v['headingHash']for v in group if v['textHash']==target]==[heading],name
  forbidden={a} if name in ('hidden','private','editor','sensitive','covered','other-context') else set()
  if name!='other-context':forbidden.add(b)
  assert not any(v[key]in forbidden for v in group for key in ('textHash','headingHash')),name
 assert cursor==len(records)
 return len(records),len(prompts)

def analyse(folder,case,records):
 r=read(folder/(case+'.json'));load=read(folder/(case+'-load.json'))
 assert load['status']==0 and not load['formal'] and not r.get('error') and not r['errors']
 assert set(r['network'])=={'https://example.invalid/fixture'} and 'Chrome/145.'in r['ua']
 if r['kind']=='vl':
  assert r['ui']['version']==r['ui']['popup']['version']=='4.7.2'
  style=r['ui']['renderer']
  assert style['padding']>=34 and style['current'] and style['appUI'] and '12px'in style['inset']
  assert not r['headingAudit']['invalid'] and not r['requests'] and 'org.jtl.companion'in r['native']['started']
 else:assert r['kind']=='sak' and r['backend']['backend']=='webgpu' and not r['backend']['gpuFallback']
 def add(c,result):
  records.append([case,load['arm'],c,result])
 pages={v['name']:v for v in r['pages']}
 if not case.endswith('-layout'):assert len(pages)==len(r['pages'])
 if case.endswith('-compat'):
  assert set(pages)=={'english','equipment','charts','inline','custom','back','across','input'}
  for key,v in pages.items():
   if key=='input':
    assert v['left']==0 and v['resumed']>0 and v['edited']=='我已修改原稿，請保留這段。'and v['disabled']=='我保留自己的訊息。'
    assert any('等'in s for s in v['newChat'])and re.search('[ぁ-ヿ]',v['draft'])
    assert all(n[-1]==s for n,s in zip(v['fields'],['fixture','Search here']))
    add(key,'編輯與停用保留草稿，重新開啟後能翻新聊天訊息')
   elif key=='across':
    assert v['complete'] and v['before']==v['restored']
    add(key,'跨段選取兩段原位，完整還原')
   else:
    assert v['restored'] and v['left']==v['state']['failed']==0 and v['extent'][0]==v['extent'][1]
    assert v['state']['total']==v['state']['done']>0
    if key=='custom':assert all('青葉會館'in x for x in v['result'])
    if key=='inline':assert 'XL-37'in v['result'][1] and '<a href="#route">' in v['html'] and '<strong>' in v['html']
    add(key,str(v['state']['done'])+' 項還原，無殘留及水平溢出')
  assert r['off']['error']=='TRANSLATION_DISABLED'
  add('總開關','停用時拒絕新請求')
 elif case.endswith('-private'):
  assert len(pages)==15
  nw,nd=privacy(folder,case,r)
  add('實際傳送核對',str(nw)+' 筆傳送與 '+str(nd)+' 筆模型輸入摘要，跨頁前文各自配對')
  for k,v in pages.items():
   assert v['excluded']
   if k.startswith('private-'):assert v['restored'] and v['state']['done']==1 and not v['state']['failed']
   else:assert bool(v['heading'])==(k in ('allowed','other-tab','other-context'))
   add(k,'使用本頁允許的前文'if v.get('heading') else '排除受保護或不合格內容')
  assert pages['other-tab']['heading']!=pages['other-context']['heading']
 elif case.endswith('-interrupt'):
  assert r['shared']and r['noReplay']and r['offSame']==[True,True]and r['draft']=='Keep this draft.'
  assert r['route'][0][0]==r['back'][0][0]==len(r['back'])==len(r['route'])==1
  assert '圖書館'in r['back'][0][1] and '博物館'in r['route'][0][1] and not re.search('車站|預約|週一',r['route'][0][1])
  add('分頁與取消','並行解碼中關閉兩頁，兩頁還原、草稿保留、重啟無重播')
  add('頁內換址','新頁只留新譯文')
 elif case.endswith('-scroll'):
  s=pages['scroll'];items=s['values'];d=pages['dynamic']
  assert s['restored'] and s['status']['failed']==0 and len(items)==len({v['id']for v in items})==58
  assert all(v['count']==1 and re.search('[一-龯]',v['translation'])and not v['translation'].endswith('…') for v in items)
  assert len(d['display'])==1 and d['display'][0] and '…'not in d['display'][0]
  add('快速捲動','58/58，每格只顯示一次，還原成功')
  add('動態原文','只有最後的完整譯文')
 elif case.endswith('-solo'):
  markers(r);assert len(pages['long']['rows'])==44 and load['solo']
  assert not any('Model phase page-batch'in x for t,x in r['phases'])
  add('單路本機回退','八個測項，長頁 44/44')
 elif case.endswith('-miss'):
  assert len(pages)==19
  for k,v in pages.items():
   q=v['proof'];ok=k in ('recover','delayed','japanese')
   assert q['retries']==int(ok or k in ('double','inflight'))
   assert q['count']<=1
   if k not in ('guard-change','guard-glossary'):assert q['count']==int(ok)
   if ok:assert v['requests']==1 and v['status']['failed']==0 and v['status']['total']==v['status']['done'] and q['value']
   elif k=='guard-glossary':assert q['retries']==0
   elif k!='guard-route':assert v['requests']==0
   if k in ('deny','double'):assert v['status']['failed']==1
   add(k,'重試 '+str(q['retries'])+' 次，完整譯行 '+str(q['count']))
 elif case.endswith('-layout'):
  assert [x['name']for x in r['pages']]==['layout']*3+['across']
  assert [x['overflow'][1] for x in r['pages'][:3]]==[320,390,1140]
  for page in r['pages'][:-1]:
   a=page['rows'];z=page['replaced'];g=page['positions']
   assert len(a)==len(g)==len(z)==13 and len({v['k'] for v in a})==13
   assert all(x['k']==y['k']==w['k'] for x,y,w in zip(a,g,z))
   add(str(page['overflow'][1])+' px','有譯文 %d，保留原文 %d，還原差異 %d'%(sum(bool(v['value'])for v in a),sum(v['orig']==v['source']for v in a),len(page['diff'])))
 else:raise ValueError(case)
 s=load['during']
 power=load.get('power',['未記錄','未記錄'])
 return [case,load['arm'],len(r['pages']),load['status'],max(x[2]for x in s),max(x[3]for x in s),power[0],power[-1],h(folder/(case+'.json'))]

def make(p,source,keys):
 dest=p/'功能'
 overview=[['測次','版本','情境頁數','程序狀態碼','記憶體壓力峰值','其他推論峰值','起點','終點','測試 SHA256']]
 records=[['測次','版本','項目','核對內容']]
 for k in keys:
  assert re.fullmatch('[a-z0-9-]+',k)
  overview.append(analyse(source,k,records))
  print(k,'OK',len(records)-1)
 put(dest/'功能分項.tsv',records);put(dest/'功能驗證.tsv',overview)

if __name__=='__main__':
 assert __debug__
 p=Path(sys.argv[1]);source=p/'原始觀測'
 keys=sorted({k for which,k,*_ in table(source/'測試摘要.tsv')[1:]if which=='功能'})
 assert keys
 make(p,source,keys)
