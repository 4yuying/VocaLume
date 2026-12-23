"""Offline checks. Use Python 3.9+ with no external packages or authorization profile."""
from pathlib import Path
import csv, hashlib, json, sys, statistics as stats, zipfile, tempfile, subprocess
C=Path(__file__).resolve().parent;D=C.parents[1];R=D/'validation/語境六'
def digest(data):return hashlib.sha256(data).hexdigest()
def h(f):return digest(f.read_bytes())
def read(n):return json.loads((R/n).read_text())
def rows(n):return list(csv.reader((R/(n+'.tsv')).open(),delimiter='\t'))[1:]
def rootcheck():
 f=D/'語境六-SHA256SUMS.txt'
 if not f.exists():return
 lines=f.read_text().splitlines()
 for line in lines:
  want,name=line.split('  ',1)
  assert not Path(name).is_absolute() and '..'not in Path(name).parts
  assert h(D/name)==want,name
 print('本機清單',len(lines))
def freeze():
 stored=read('候選封存.json')
 for k,v in stored['items'].items():
  if not k.startswith('VLWeb471/'):assert h(D/k)==v,k
 match=read('同模型核對.json')
 assert stored['model']==match['desktop']==match['webgpu'] and match['bytes']==573126848
 for file in ['試題封存','盲評封存','評分封存']:
  for k,v in read(file+'.json')['items'].items():
   if not k.startswith('VLWeb471/'):assert h(D/k)==v,k
 times=[read(n+'封存.json')['time']for n in ['候選','試題','盲評','評分']]
 assert times==sorted(times) and len(set(times))==4
 print('封存順序和綁定檔通過')
def patch(full=False):
 refs=read('修補核對.json')
 with zipfile.ZipFile(R/'研究基線與修補後原始碼.zip')as z:
  assert z.testzip() is None
  for f,p in refs.items():
   if p['before']:assert digest(z.read('study5/'+f))==p['before']
   assert digest(z.read('study6/'+f))==p['after']
  if full:
   dest=Path(sys.argv[sys.argv.index('--apply')+1]).resolve()
   assert dest.is_dir()
   # Only write inside an exclusive disposable copy. The caller keeps it.
   tmp=Path(tempfile.mkdtemp(prefix='study6-verify-',dir=dest))
   for f,p in refs.items():
    if p['before']:
     assert not Path(f).is_absolute() and '..'not in Path(f).parts
     cut=tmp/f;cut.parent.mkdir(parents=True,exist_ok=True)
     cut.write_bytes(z.read('study5/'+f))
   for pf in ['獨立研究.patch','研究測試.patch']:
    for flags in [['--check'],[]]:subprocess.run(['git','apply','--whitespace=error',*flags,str(R/pf)],cwd=tmp,check=True)
   for f,p in refs.items():assert h(tmp/f)==p['after']
   print('重新套用通過',tmp)
 print('修補前後指紋',len(refs))
def whole():
 assert __debug__
 rootcheck()
 freeze();patch('--apply'in sys.argv)
 with zipfile.ZipFile(R/'實機證據.zip')as z:
  assert z.testzip() is None
  def raw(name):return json.loads(z.read('VLWeb471/study6/'+name+'.json'))
  for name,want in read('盲評封存.json')['items'].items():
   if name.startswith('VLWeb471/'):assert digest(z.read(name))==want
  code=raw('sealed/key');actual=rows('逐句對照');points=rows('事前要點');anonymous=rows('匿名逐句');marks=rows('匿名評分')
  assert len(marks)==len(actual)==len(points)==len(anonymous)==len(code['order'])==36
  langs=['en','ja'];roles=['base','candidate','sak'];labels=['第五輪','第六輪','Sakutto 1.15.2']
  scores={(lang,n):[0,0,0]for lang in langs for n in roles}
  out={}
  for role,key in code['runs'].items():
   obs=raw('runs/'+key);out[role]=[row for pg in obs['pages']for row in pg['rows']if row['prose']]
   assert len(out[role])==36 and not obs.get('errors') and set(obs['network'])=={'https://example.invalid/fixture'}
   assert all(p['metrics']['coverage']==p['metrics']['total']==10 and not p['diff'] for p in obs['pages'])
  for i,(a,p,b,m,order)in enumerate(zip(actual,points,anonymous,marks,code['order'])):
   assert a[:6]==b[:6]==p and sorted(order)==roles and a[0]==m[0]==str(i+1)
   assert a[1]==langs[int(i>=18)] and a[-1]==m[-1]
   identical={}
   for j,n in enumerate(roles):
    txt,first,second,natural=a[6+j*4:10+j*4];where=order.index(n)
    assert out[n][i]['orig']==p[3] and txt==out[n][i]['value']==b[6+where]
    mark=m[where+1];assert first+second+natural==mark and len(mark)==3 and set(mark)<=set('01')
    assert identical.setdefault(txt,mark)==mark
    result=scores[p[1],n]
    result[0]+=int(first)+int(second);result[1]+=int(natural);result[2]+=int(first==second=='1')
  for lang,brand,*nums in rows('盲評總分'):assert scores[lang,roles[labels.index(brand)]]==list(map(int,nums))
  print('匿名對照與得分 36 × 3',scores)
  plan=raw('sealed/speed')
  assert len(plan)==9
  matrix=read('候選封存.json')['speed']
  assert all(sorted(x)==roles for x in matrix)and all(sorted(x)==roles for x in zip(*matrix))
  table={r[3]:r for r in rows('正式逐趟')}
  assert len(table)==9
  speed={n:[]for n in roles}
  for i,(num,role,key)in enumerate(plan):
   assert role==matrix[i//3][i%3] and num==i//3+1
   record=raw('sealed/'+key+'-ok');assert record['ok']and record['uncontaminated']
   assert record['sha']==digest(z.read('VLWeb471/study6/runs/'+key+'.json'))
   load=raw('runs/'+key+'-load')
   assert len(load['before'])>=5 and all(x[1]<430 and x[2]==1 and x[3]==0 for x in load['before'][-5:])
   assert load['during']and all(x[2]==1 and x[3]==0 for x in load['during'])
   results=raw('runs/'+key);p=results['pages']
   assert not results.get('errors') and set(results['network'])=={'https://example.invalid/fixture'} and 'Chrome/145.' in results['ua']
   assert len(p)==8 and len(p[3]['rows'])==44 and len({str(r['k'])for r in p[3]['rows']})==44
   for page in p[:6]:
    assert not page['diff'] and page['metrics']['coverage']==page['metrics']['total']==len(page['rows'])
    assert all(x['ms']is not None and x['value'] and x['value']!=x['orig'] and not x['value'].endswith('…')and x['lines']<=1 and not x['clipped'] for x in page['rows'])
    assert all(x['ms']==x['trace'][-1][0]for x in page['rows'])
    assert page['metrics']['full']==max(x['ms']for x in page['rows'])
   ph={name:t for t,name in results['phases']};startup=ph['companion ready']-ph['launch app']if role!='sak'else None
   values=[ph.get('launch app',ph['launch browser'])-ph.get('profile check',0),startup,ph['browser ready']-ph['launch browser'],p[0]['start']-results['clock']+p[0]['metrics']['first']]
   values += [p[0]['metrics'][x]for x in ['first','screen','full']]
   for page in p[1:4]:
    start=next(x['ms']for x in page['rows']if x['prose']and x['visible'])
    screen=max(x['ms']for x in page['rows']if x['visible'])
    body=max(x['ms']for x in page['rows']if x['prose'])
    full=max(x['ms']for x in page['rows'])
    values += [start,screen,full-start,body,full]
   values += [p[4]['metrics']['full'],p[5]['metrics']['full'],p[6]['ms'],p[7]['ms']]
   assert values==[float(s) if s!=''else None for s in table[key][4:]],key
   speed[role].append(values)
  for index,line in enumerate(rows('正式中位數')):
   for j,role in enumerate(roles):
    col=[x[index]for x in speed[role]]
    if None in col:assert not line[j+1]
    else:assert stats.median(col)==float(line[j+1])
  print('低負載交錯 9 趟、長頁 396 個位置和各項中位數通過')
  for label in ['v6','prev','sak']:
   test=raw('runs/check-'+label+'-layout')
   assert [j['overflow'][1]for j in test['pages'][:3]]==[320,390,1140]
   if label=='v6':
    for j in test['pages'][:3]:
     assert len(j['positions'])==13 and not j['diff']and all(x['parallel']and not x['intersects'] for x in j['positions'])
     assert all(x['value']and not x['clipped']for x in j['replaced']+j['rows'])
  private=raw('runs/check-v6-private')['pages']
  assert len(private)==15 and all(x['excluded'] and not x['state']['failed']for x in private)
  assert len(raw('runs/check-v6-scroll')['pages'][0]['values'])==58
  print('版位、隱私、快速捲動通過')
if __name__=='__main__':
 whole()
 from extra_checks import extra
 extra(Path(sys.argv[sys.argv.index('--apply')+1]).resolve() if '--apply'in sys.argv else None)
 if (R/'詞界後測/獨立盲測/評分封存.json').exists():
  from verify_confirm import check
  check()
 if (R/'詞界後測/單路回退/單雙路逐句.tsv').exists():
  from fallback_checks import check as verify_fallback
  verify_fallback(Path(sys.argv[sys.argv.index('--apply')+1]).resolve() if '--apply'in sys.argv else None)
