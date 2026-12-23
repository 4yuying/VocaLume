"""Portable recomputation of the sealed supplemental trial. Requires no model."""
from pathlib import Path
import csv, json, hashlib, zipfile, re
D=Path(__file__).resolve().parents[2]
R=D/'validation/語境六';P=R/'詞界後測/獨立盲測'
def digest(data):return hashlib.sha256(data).hexdigest()
def table(path):return list(csv.reader((P/(path+'.tsv')).open(),delimiter='\t'))
def check():
 assert __debug__
 with zipfile.ZipFile(R/'實機證據.zip')as z:
  def load(name):return json.loads(z.read('VLWeb471/study6/'+name+'.json'))
  instants=[]
  for label in ['候選','試題','盲評','評分']:
   rec=json.loads((P/(label+'封存.json')).read_text())
   instants.append(rec['time'])
   for name,sha in rec['items'].items():
    if name.startswith('VLWeb471/'):
     if label=='候選':continue
     data=z.read(name)
    else:
     assert not Path(name).is_absolute()and '..'not in Path(name).parts
     data=(D/name).read_bytes()
    assert digest(data)==sha,name
  assert instants==sorted(instants)and len(set(instants))==4
  assert instants[0]>json.loads((R/'評分封存.json').read_text())['time']
  revised=P/'外接執行紀錄.json'
  if revised.exists():
   condition=json.loads(revised.read_text())
   assert instants[1]<condition['time']<instants[2]and condition['outputsBeforeRevision']==0
   for file,want in condition['items'].items():
    assert not Path(file).is_absolute()and '..'not in Path(file).parts and digest((D/file).read_bytes())==want
  codes=load('sealed-lexical/order')
  orig=table('題目');anon=table('匿名逐句')[1:];answers=table('匿名評分')[1:];rows=table('逐句對照')[1:];shown=table('解盲對照')[1:]
  assert len(orig)==len(anon)==len(answers)==len(rows)==len(codes['order'])==len(shown)==36
  systems=['candidate','lexicalc','sak'];brands=['第六輪','兩端詞界修正','Sakutto 1.15.2']
  assert sorted(codes['runs'])==systems
  translations={};summary={(lang,n):[0,0,0]for lang in ('en','ja')for n in systems}
  for engine,label in codes['runs'].items():
   data=load('runs/'+label)
   if revised.exists():
    monitor=load('runs/'+label+'-load')
    assert monitor['externalHome'] and len(monitor['before'])>=5 and len(monitor['during'])>0
    gates=monitor['before'][-5:]
    assert all(r[1]<330 and r[2:4]==[1,0]and r[5]>=128 and r[8]>=1000 and r[9]>=60 and r[6]+r[7]>=4300 and r[-1]==gates[0][-1] for r in gates)
    assert max(gates[0][5]-r[5]for r in gates)<=6
   assert not data['errors'] and not data.get('error') and set(data['network'])=={'https://example.invalid/fixture'}
   if engine=='sak':assert data['backend']['backend']=='webgpu' and not data['backend']['gpuFallback']
   else:assert not data['requests'] and not data['headingAudit']['invalid'] and 'org.jtl.companion' in data['native']['started']
   assert len(data['pages'])==4
   assert all(p['metrics']['total']==p['metrics']['coverage']==10 and not p['diff'] for p in data['pages'])
   translations[engine]=[r for p in data['pages']for r in p['rows']if r['prose']]
   assert len(translations[engine])==36
  for i,(s,a,m,line,key) in enumerate(zip(orig,anon,answers,rows,codes['order'])):
   assert sorted(key)==systems and shown[i]==[str(i+1),*key]
   assert a[0]==line[0]==m[0]==str(i+1)and a[1:6]==line[1:6]==s and m[-1]==line[-1]
   assert s[0]==('en'if i<18 else 'ja')
   same={}
   for j,which in enumerate(systems):
    idx=key.index(which);mark=m[idx+1]
    assert re.fullmatch('[01]{3}',mark)
    item=translations[which][i]
    assert item['orig']==s[2]and int(item['k'])==i+1
    raw=item['value']
    assert raw==a[6+idx]==' '.join(item['verbatim'].split())and raw and not raw.endswith('…')and not item['clipped']
    assert item['ms']==item['trace'][-1][0]and same.setdefault(raw,mark)==mark
    assert line[6+4*j:10+4*j]==[raw,*mark]
    tally=summary[s[0],which]
    one,two,natural=map(int,mark)
    tally[0]+=one+two;tally[1]+=natural;tally[2]+=int(one+two==2)
  result=table('得分')[1:];assert len(result)==6
  for l,n,*v in result:assert summary[l,systems[brands.index(n)]]==list(map(int,v))
  print('獨立新題 36 段、108 份評分與原始顯示內容全部吻合',summary)
if __name__=='__main__':check()
