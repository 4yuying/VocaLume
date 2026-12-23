"""New supplementary blind study. No use of primary identity keys or marks."""
from trial import bind,check_frozen,rng,defaultdict
from measure import *
from follow_lab import relaunch,verify_clone
P=R/'詞界後測/獨立盲測'
Z=B/'sealed-lexical'
roles=['candidate','lexicalc','sak']
names=['第六輪','兩端詞界修正','Sakutto 1.15.2']
def stamp(name,files,**kw):
 save(P/(name+'封存.json'),dict(time=dt.datetime.now(dt.timezone.utc).isoformat(),items=bind(files),**kw))
def snapshots():
 files=[C/f for f in ['confirm.py','confirm.md','lexical2.py','lexical3.py','lexical3.test.mjs','rules.md','trial.py','follow_lab.py','extra_room.py','lab.py']]
 files+=[R/'候選封存.json',R/'評分封存.json',P.parent/'詞界修正.patch',P.parent/'詞界前後原始碼.zip']
 files+=[B/'lexrun'/x for x in [A/'app.asar',helper,A.parent/'Info.plist',Path('VocaLume.app/Contents/MacOS/VocaLume')]]
 files+=[f for f in (B/'lexicalc/extension').rglob('*')if f.is_file()and not f.name.startswith('.')and 'tests'not in f.parts]
 return files
def freeze():
 assert not (P/'題目.tsv').exists()and not Z.exists()
 check_frozen();verify_clone()
 P.mkdir(parents=True,exist_ok=True);Z.mkdir()
 order=roles.copy();rng.shuffle(order)
 stamp('候選',snapshots(),order=order)
 print('Locked supplemental candidates',sha(P/'候選封存.json'))
def validate():
 a=read(P/'候選封存.json')
 assert a['items']==bind(snapshots()) and sorted(a['order'])==roles
 return a
def data(path):
 return list(csv.reader(path.open(),delimiter='\t'))
def questions():
 validate()
 q=data(P/'題目.tsv');assert len(q)==36 and all(len(r)==5 for r in q)
 olds=[f.read_text()for f in C.parent.glob('context*/articles.json')]+[f.read_text()for f in [C/'development.json',C/'development-b.json',C/'additional.json',C/'harness/input.json']]
 assert len(set(x[2]for x in q))==36
 assert all(not any(r[2]in o for o in olds)and r[3]!=r[4]and all(s and s.strip()==s and not re.search('[<>\\n]',s) for s in r)for r in q)
 blocks=[]
 for i in range(4):
  v=q[i*9:i*9+9];lang,title=v[0][:2];assert lang==('en'if i<2 else'ja')and all(x[:2]==[lang,title] for x in v)
  if i>=2:
   assert sum(bool(re.search('様(?:子|式|相|態|々|変わり)',x[2]))for x in v)==1
   assert sum(bool(re.search('(?:さん|様(?!子|式|相|態|々|変わり))',x[2]))for x in v)==1
  blocks.append(dict(lang=lang,title=title,paras=[x[2]for x in v]))
 save(P/'articles.json',blocks)
 stamp('試題',[P/v for v in ['題目.tsv','articles.json','候選封存.json']])
 print('Locked new questions',sha(P/'試題封存.json'))
def readq():
 assert read(P/'試題封存.json')['items']==bind([P/v for v in ['題目.tsv','articles.json','候選封存.json']])
 return data(P/'題目.tsv')
def payload(key):
 return [Z/'order.json',P/'匿名逐句.tsv',P/'試題封存.json']+[B/'runs'/(name+'.json') for name in key['runs'].values()]
def collect():
 assert not (Z/'order.json').exists()
 check_frozen();verify_clone()
 order=validate()['order'];q=readq()
 values={};runs={}
 for web in order:
  app={'candidate':'window3','lexicalc':'lexrun','sak':'base'}[web]
  label,r=relaunch('confirm-'+web,web,app,'blind',P/'articles.json',strict=True)
  runs[web]=label
  assert len(r['pages'])==4 and all(not p['diff']and len(p['rows'])==p['metrics']['coverage']==10 for p in r['pages'])
  values[web]=[x for p in r['pages'] for x in p['rows'] if x['prose']]
  assert len(values[web])==36
 key=dict(order=[],runs=runs)
 tab=[['段','語言','標題','原文','要點一','要點二','甲','乙','丙']]
 for i,pt in enumerate(q):
  code=roles.copy();rng.shuffle(code);key['order'].append(code)
  row=[i+1,*pt]
  for n in code:
   item=values[n][i]
   assert item['orig']==pt[2]and item['value']and item['value']==' '.join(item['verbatim'].split())and item['ms']is not None and int(item['k'])==i+1 and not item['value'].endswith('…')
   row.append(item['value'])
  tab.append(row)
 save(Z/'order.json',key)
 tsv(P/'匿名逐句.tsv',tab)
 stamp('盲評',payload(key))
 print('36 independent rows anonymized')
def scores():
 q=readq();an=data(P/'匿名逐句.tsv')[1:];m=data(P/'匿名評分.tsv')[1:]
 assert len(q)==len(an)==len(m)==36
 for i,(orig,question,row)in enumerate(zip(q,an,m)):
  same={}
  assert len(row)==5 and row[0]==str(i+1)==question[0]and orig==question[1:6]
  for text,mark in zip(question[-3:],row[1:4]):
   assert re.fullmatch('[01]{3}',mark)and same.setdefault(text,mark)==mark,(i+1,'identical text or invalid mark')
 return an,m
def scorelinks():return [P/k for k in ['匿名評分.tsv','匿名逐句.tsv','盲評封存.json']]
def seal():
 scores()
 f=read(P/'盲評封存.json')['items']
 for f1 in [Z/'order.json',P/'匿名逐句.tsv',P/'試題封存.json']:
  assert set(bind([f1]).items())<=set(f.items())
 stamp('評分',scorelinks())
 print('Scores sealed',sha(P/'評分封存.json'))
def reveal():
 assert read(P/'評分封存.json')['items']==bind(scorelinks())
 an,m=scores();key=read(Z/'order.json');assert read(P/'盲評封存.json')['items']==bind(payload(key))
 table=[['段','語言','標題','原文','要點一','要點二',*[s+t for s in names for t in ['譯文','要點一','要點二','自然度']],'說明']]
 totals=defaultdict(lambda:[0,0,0])
 for idx,(row,marks,order)in enumerate(zip(an,m,key['order'])):
  line=row[:6];assert sorted(order)==roles
  for r,n in zip(roles,names):
   j=order.index(r);a,b,c=map(int,marks[1+j]);line.extend([row[6+j],a,b,c])
   v=totals[row[1],n];v[0]+=a+b;v[1]+=c;v[2]+=int(a+b==2)
  table.append(line+[marks[-1]])
 tsv(P/'逐句對照.tsv',table)
 tsv(P/'得分.tsv',[['語言','版本','語意 /36','自然 /18','兩項全通過 /18']]+[[*a,*v]for a,v in totals.items()])
 tsv(P/'解盲對照.tsv',[['段','甲','乙','丙']]+[[i+1,*v]for i,v in enumerate(key['order'])])
 print(dict(totals))
if __name__=='__main__':
 for action in sys.argv[1:]:
  assert action in ['freeze','questions','collect','seal','reveal']
  globals()[action]()
