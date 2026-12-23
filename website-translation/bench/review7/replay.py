"""Independent verification of the final DOM, timing, sample gates and translation source."""
from pathlib import Path
from collections import defaultdict
from checks import locked,velocity,read,table,h
from paired import put
import sys,hashlib,re,statistics

def audit_source(p):
 d=p.parents[2]
 f=read(p/'候選封存.json')
 assert (d/'validation/語境七'/p.name).resolve()==p.resolve()
 assert h(d/'bench/review7/admit.py') in (p/'開發選擇.md').read_text()
 count=0
 for name,digest in f['items'].items():
  if name.startswith('source/'):
   file=d/name[7:]
  elif name.startswith('VLWeb7/harness-ui2-'):
   file=d/'bench/verified7'/name.split('/',1)[1]
   if not file.exists() and (Path('/Volumes/VLWeb7')/name.split('/',1)[1]).exists():file=Path('/Volumes/VLWeb7')/name.split('/',1)[1]
  else:continue
  assert file.is_file()and h(file)==digest,name
  count+=1
 assert count>45
 print(count,'study source, method and benchmark files verified')

def markers(r):
 for p in r['pages']:
  if 'metrics'not in p:continue
  rows=p['rows'];m=p['metrics']
  assert len({str(x['k'])for x in rows})==len(rows)==m['coverage']==m['total']
  assert not p['diff']
  for x in rows:
   assert not x['clipped'] and x['lines']<=1 and len(x['trace'])>=1
   assert x['verbatim'].strip()==x['value'].strip() or ' '.join(x['verbatim'].split())==x['value']
   assert x['trace'][-1]==[x['ms'],x['value']] and x['value'].strip()and x['value']!=x['orig']and not x['value'].endswith('…')
   assert re.search('[\u3400-\u9fff]',x['value'])
   if r['kind']=='vl':assert x['source']==x['orig'] and x['lines']==1
  first=next(x for x in rows if x['prose']and x['visible'])
  assert m['first']==first['ms']
  for key,prop in [('screen','visible'),('body','prose'),('full','orig')]:
   assert max(x['ms'] for x in rows if x[prop])==m[key]
  if p['name']=='long':
   assert len(rows)==44
   seen=defaultdict(set)
   for x in rows:seen[x['value']].add(x['orig'])
   if any(len(v)>1 for v in seen.values()):print('Review collisions between different sources',sum(len(v)>1 for v in seen.values()))

def gates(load):
 pre=load['before'][-5:];dur=load['during']
 assert len(pre)==5 and all(x[1]<360 and x[2]==1 and x[3]==0 and x[5]>1200 and x[9]>=48 for x in pre)
 assert len({x[-1]for x in pre})==1
 assert min(x[9] for x in pre)>=55 and pre[-1][6]+pre[-1][7]>=3200 and load['power'][0]=='交流電'
 assert load['formal'] and not load['solo']and load['status']==0 and dur and all(x[2]==1 and x[3]==0 for x in dur)

def reproduce(p):
 locked(p);velocity(p)
 f=read(p/'候選封存.json')
 files=p/'原始觀測'
 for cat,key,name,digest in table(files/'測試摘要.tsv')[1:]:
  assert h(files/name)==digest
 rows=[['測次','裝置','App 版本','標題列','箭頭位置','右留白','擴充版本','popup.css','popup.html','popup.js','通訊方式','送入頁面','壓力峰值','觀測時長秒']]
 per=table(p/'逐句對照.tsv')[1:]
 measured=table(p/'測速/逐趟.tsv')[1:]
 signal={r[3]:r for r in measured}
 datasets=[('blind',read(p/'盲測順序.json')),('speed',read(p/'測速/封存順序.json'))]
 for mode,plan in datasets:
  assert [x['role']for x in plan]==(f['blind']if mode=='blind'else sum(f['speed'],[]))
  for row in plan:
   k=row['label']
   assert row['accepted'] and row==read(files/'判定'/(k+'.json')) and row['mode']==mode
   log=files/(k+'-load.json');out=files/(k+'.json')
   assert row['sha']==h(out)and row['load']==h(log)
   for t,v in row['audit'].items():assert v==h(files/(k+'-'+t+'.tsv'))
   load=read(log);gates(load)
   r=read(out);markers(r)
   assert set(r['network'])=={'https://example.invalid/fixture'}and not r.get('error')and not r['errors']
   assert 'Chrome/145.'in r['ua']
   role=row['role'];arm=load['arm']
   assert arm=={'sak':'sak','v6':f['control']}.get(role,f['candidate'])
   if mode=='blind':
    assert load['input']==h(p/'文章輸入.json')
    content=[x for a in r['pages']for x in a['rows'][1:]]
    assert len(content)==len(per)==36
    idx={'v6':5,'f16':6,'sak':7}[role]
    for j,(x,v)in enumerate(zip(content,per),1):assert str(x['k'])==v[0]==str(j) and x['orig']==v[2]and x['value']==v[idx]
   else:
    a=r['pages'];assert len(a)==8
    v=signal[k]
    vals=[a[0]['metrics'][i]for i in ('first','screen','full')]
    for b in a[1:4]:
     m=b['metrics'];vals.extend([m['first'],m['screen'],m['full']-m['first'],m['body'],m['full']])
    vals.extend([a[4]['metrics']['full'],a[5]['metrics']['full'],a[6]['ms'],a[7]['ms']])
    assert list(map(int,v[8:]))==vals
   if role=='sak':
    assert r['kind']=='sak'and r['backend']['backend']=='webgpu' and not r['backend']['gpuFallback']
    assert r['settings'][:5]==['bilingual','zh-hant',True,'plamo-3-translate-0.8b-q4_k_m','in-browser']
    evidence=['']*8+['WebGPU']
   else:
    assert not r['requests'] and not r['headingAudit']['invalid'] and 'org.jtl.companion'in r['native']['started']
    ui=r['ui'];popup=ui['popup'];view=ui['renderer']
    assert ui['version']==popup['version']=='4.7.2'
    assert view['header']=='rgb(45, 45, 45)' and '12px'in view['inset'] and view['padding']>=34 and view['appUI'] and view['current']
    digests=[]
    for file in ('popup.css','popup.html','popup.js'):
     z=popup['files'][file]
     assert z==f['items']['VLWeb7/'+arm+'/extension/'+file]
     digests.append(z)
    evidence=[ui['version'],view['header'],view['inset'],view['padding'],popup['version'],*digests,'Native Messaging']
   dur=load['during']
   rows.append([k,arm,*evidence,len(r['network']),max(x[2]for x in dur),round((dur[-1][0]-dur[0][0])/1000,2)])
 put(p/'比較/正式介面與通訊核實.tsv',rows)
 print('All',len(rows)-1,'accepted observations verified against raw fixtures, UI, memory gates and final DOM')
if __name__=='__main__':
 assert __debug__
 p=Path(sys.argv[1]).resolve();audit_source(p);reproduce(p)
