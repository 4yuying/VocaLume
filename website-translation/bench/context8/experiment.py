"""Context and source-language experiments on original development material.
Do not supply private or evaluation input. Each message is an independent PFML3 request.
All lab processes and scratch data run on the external volume.
"""
from pathlib import Path
import sys
N=Path(__file__).resolve().parent
sys.path.insert(0,str(N.parent/'context7'))
from probe import *
Z=D/'validation/語境八'
CONTROL='ui-proof7'
ROOT=X/CONTROL

def rows(p):
 with Path(p).open(encoding='utf8')as f:return list(csv.reader(f,delimiter='\t'))
def examples():
 pattern=rows(N/'signals.tsv')
 ids={r[0]:r[1:] for r in pattern[1:]}
 assert len(ids)==72 and len(pattern)==73
 for letter in 'de':
  docs=read(N/f'development-{letter}.json')
  assert [a['lang']for a in docs]==['en','en','ja','ja']
  for i,a in enumerate(docs):
   assert len(a['paras'])==9
   for n,s in enumerate(a['paras']):
    k=letter.upper()+str(i*9+n+1).zfill(2)
    cat,p,q=ids[k]
    yield k,a,n,cat,re.compile(p),re.compile(q)

def checks():
 fixtures=[s for k,d,i,*_ in examples()for s in [d['paras'][i]]]
 assert len(set(fixtures))==72
 roots=[D/'validation/語境五',R,Y]
 # Check new inputs against earlier test material, using source text only.
 for p in [*Q.glob('development*.json'),*C.glob('development*.json'),
           *[p for folder in roots for p in folder.rglob('新文章.tsv')]]:
  data=p.read_text()
  assert not any(s in data for s in fixtures),p
 for k,d,i,cat,p,q in examples():
  assert p.pattern and q.pattern and cat
  assert d['paras'][i].endswith('.'if d['lang']=='en'else'。')
 print('Independent development set',len(fixtures),flush=True)
def prompts(article,i):
 ps=article['paras'];lang=article['lang'];ja=lang=='ja';current=ps[i]
 near=ps[i-1]if i else ''
 first=ps[0]if i else ''
 title=article['title']+('。'if ja else'.')
 # These controls are diagnostics only. No page headings or other content
 # are extracted from a browser here, and no translated history is reused.
 neutral='記事の本文。'if ja else'An article.'
 local='台湾の読者向けの記事。'if ja else'An article for readers in Taiwan.'
 indirect='第三者による報告。'if ja else'A third-person report.'
 actor=next((s for s in reversed(ps[:i])
             if re.search(r'[\u4e00-\u9fffァ-ー]{2,}(?:の一人|ら|たち)?(?:は|が|も)' if ja else
             r'^(?:[Tt]he|[Aa]n?|[Ss]ome|[Ss]everal|[Mm]any|[Tt]wo)\b',s)),near)
 # Each ablation changes one factor relative to the plain or adjacent arm.
 for name,c,attr in [('原文','',True),('前句',near,True),('前段主語',actor,True),
                     ('首段',first,True),('題名',title,True),('文體',neutral,True),
                     ('地區',local,True),('視角',indirect,True),('自動','',False),
                     ('自動前句',near,False),('自動題名',title,False)]:
  yield name,c,attr,direct.parts(current,lang,c,attr)

def execute(label,plans,kind='提示'):
 assertlab()
 assert re.fullmatch(r'[a-z0-9-]{2,35}',label)
 target=Z/'開發'/(label+'.tsv')
 assert not target.exists() and not(X/f'logs/{label}.log').exists()
 assert sha(M)==modelsha and (ROOT/'.ready').read_text()==sha(ROOT/binfile)
 before=ready(3); start=now()
 book=[['題','語言','類型','方案','原文','語境','指明來源','譯文','線索一','線索二','詞元','批次完成μs','最小間距','請求','狀態']]
 nseen=0
 with Decoder(label,root=ROOT,lanes=4,flag='f16')as model:
  for k,a,i,cat,p,q in examples():
   s=a['paras'][i];lang=a['lang']
   variants=list(plans(a,i))
   assert len(variants)==len(set(v[0]for v in variants))
   key=lambda pr:json.dumps(pr,ensure_ascii=False)
   unique={key(pr):pr for _,_,_,pr in variants}
   unseen=list(unique);results={}
   for j in range(0,len(unseen),4):
    block=unseen[j:j+4]
    response=model.batch([unique[name]for name in block])
    assert len(response)==len(block)
    nseen+=len(response)
    for name,ans in zip(block,response):
     assert ans['status']=='done' and ans['value'].strip() and ans['id']>0
     results[name]=ans
   for name,c,attr,pr in variants:
    row=results[key(pr)];v=row['value']
    book.append([k,lang,cat,name,s,c,int(attr),v,int(bool(p.search(v))),int(bool(q.search(v))),row['pieces'],
                 row['elapsed_us'],row['metrics'][5],row['id'],row['status']])
   if (i+1)%9==0:print(kind,k,len(book)-1,'requests',nseen,flush=True)
 assert len(set(v[13]for v in book[1:]))==nseen
 tsv(target,book)
 meta=dict(time=start,end=now(),before=before,after=observe(),program=sha(Path(__file__)),data=sha(target),
     decoder=sha(ROOT/binfile),model=modelsha,kv='f16',purpose='development',requests=nseen,
     fixture={p.name:sha(p) for p in (N/'signals.tsv',*N.glob('development-?.json'))})
 save(X/f'runs/{label}-load.json',meta)
 save(Z/'開發'/(label+'-記錄.json'),meta)
 return target

def summary(p):
 data=rows(p)[1:]
 assert len(set((x[0],x[3])for x in data))==len(data)
 report=[['語言','方案','段數','線索出現數','同時出現','新增線索','消失線索','異於原文組','額外第一人稱','詞元數','詞元差']]
 def hit(row):return [int(row[j])for j in (8,9)]
 for lang in ['en','ja']:
  a=[v for v in data if v[1]==lang]
  base={v[0]:v for v in a if v[3]=='原文'}
  assert len(base)==36
  for name in dict.fromkeys(v[3]for v in a):
   b=[v for v in a if v[3]==name]
   assert {v[0]for v in b}==base.keys()
   changes=[x-y for r in b for x,y in zip(hit(r),hit(base[r[0]]))]
   report.append([lang,name,len(b),sum(sum(hit(r))for r in b),sum(all(hit(r))for r in b),
      changes.count(1),changes.count(-1),sum(r[7]!=base[r[0]][7]for r in b),sum('我'in r[7]for r in b),
      sum(int(r[10])for r in b),sum(int(r[10])-int(base[r[0]][10])for r in b)])
 tsv(p.with_name(p.stem+'-線索.tsv'),report)
 for row in report:print(*row)
if __name__=='__main__':
 checks()
 if len(sys.argv)>1:summary(execute(sys.argv[1],prompts))
