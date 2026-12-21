"""One-use blind packets, 24 short-page paragraphs and 16 diagnostic paragraphs. Reports, title times and key stay off the public console."""
import json,secrets,hashlib,sys,os,subprocess
from pathlib import Path
D=Path(__file__).resolve().parents[2]
W=Path(os.environ['W'])
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def freeze():
 for kind,base in [('vl',W/'web-candidate9/candidate'),('heading',W/'quality-dev/heading1')]:
  ext=base/'extension'
  files=sorted(p for p in ext.rglob('*')if p.is_file()and not p.name.startswith('.'))
  assert len(files)==298
  app=base/'VocaLume.app/Contents'
  files+=[app/'MacOS/VocaLume',app/'Resources/app.asar',app/'Resources/bridge-scripts/bin/plamo-page']
  for p in files:yield [kind,str(p.relative_to(base)),sha(p)]
 sak=W/'sak'
 for p in sorted(sak.rglob('*')):
  if p.is_file() and not p.name.startswith('.'):yield ['sak',str(p.relative_to(sak)),sha(p)]
def save(path,obj):
 with path.open('x')as f:json.dump(obj,f,ensure_ascii=False,indent=1)
def read(p):return json.loads(p.read_text())
def packet(books,cols,diagnostic=False):
 rows=[['流水號','原文','①','②','③']]
 key={};titles=[];number=0
 start=4 if diagnostic else 0
 prefix='blind-diagnostic-' if diagnostic else 'blind-three-'
 for i,book in enumerate(books):
  for engine,report in cols.items():
   page=report['pages'][i+start]
   assert page['name']==prefix+str(i+1) and len(page['rows'])==1+len(book['paras'])
   head=page['rows'][0]
   assert head['k']=='h1' and head['orig']==book['title']
   titles.append([engine,i+1,head['orig'],head['verbatim'],head['ms'],page['metrics']])
  for j,text in enumerate(book['paras']):
   number+=1
   order=list(cols)
   secrets.SystemRandom().shuffle(order)
   key[number]=order
   row=[number,text]
   for name in order:
    rec=cols[name]['pages'][i+start]['rows'][j+1]
    assert rec['k']==str(number) and rec['orig']==text
    val=(rec['verbatim'] or '').replace('\r','').replace('\n','').replace('\t',' ')
    row.append(val)
   rows.append(row)
 assert number==(16 if diagnostic else 24) and len(cols)==3
 assert all(len(r)==5 and all(not set('\t\r\n').intersection(str(item))for item in r) for r in rows)
 return rows,titles,key
def preflight():
 manifest=D/'validation/三組候選凍結.json'
 src=D/'bench/quality/unseen24.json'
 diag=D/'bench/quality/diagnostic16.json'
 books=read(src);extra=read(diag)
 assert [b['lang']for b in books]==['en','en','ja','ja'] and all(len(b['paras'])==6 for b in books)
 assert [b['lang']for b in extra]==['en','en'] and all(len(b['paras'])==8 for b in extra)
 hashes=(D/'validation/三組文章事前雜湊.txt').read_text().splitlines()
 assert sha(src)==hashes[0].split()[0] and sha(manifest)==hashes[1].split()[0]
 assert sha(diag)==(D/'validation/三組長文事前雜湊.txt').read_text().split()[0]
 assert list(freeze())==read(manifest)
 return src,diag,manifest
def check_format():
 # Memory-only check with placeholder tokens, no study text or study keys.
 from unittest.mock import patch
 def mock(i,n):return dict(title='T'+str(i),paras=['t'+str(i)+'-'+str(j)for j in range(n)])
 sets=[[mock(i,6)for i in range(4)],[mock(i+4,8)for i in range(2)]]
 cols={s:{'pages':[]}for s in ('A','B','C')}
 for k,books in enumerate(sets):
  number=0
  for i,b in enumerate(books):
   name=('blind-diagnostic-' if k else 'blind-three-')+str(i+1)
   for s in cols:
    head=dict(k='h1',orig=b['title'],verbatim='title',ms=0)
    rows=[head]+[dict(k=str(number+j+1),orig=t,verbatim={'A':'','B':'a，\nb！','C':'a，b！'}[s])for j,t in enumerate(b['paras'])]
    cols[s]['pages'].append(dict(name=name,rows=rows,metrics={}))
   number+=len(b['paras'])
  with patch.object(secrets.SystemRandom,'shuffle',lambda self,a:a.reverse()):
   rows,titles,key=packet(books,cols,bool(k))
  assert len(titles)==len(books)*3 and len(rows)==number+1 and len(key)==number
  for n,r in enumerate(rows[1:],1):
   assert r[0]==n and r[2:]==['a，b！','a，b！',''] and key[n]==['C','B','A']
def usage(report):
 def digest(s):return hashlib.sha256(s.encode()).hexdigest()
 audit=report['headingAudit']
 assert audit['rows'] and not audit['invalid']
 pages=report['pages'];stats=[]
 for i,p in enumerate(pages):
  start=p['start']
  end=pages[i+1]['start'] if i+1<len(pages) else float('inf')
  events=[e for e in audit['rows']if start<=e['at']<end]
  orig={digest(row['orig']):row['k'] for row in p['rows']}
  sent=[e for e in events if e['headingHash']]
  stats.append(dict(name=p['name'],requests=len(events),withGroup=sum(e['group']for e in events),
    headingRows=[orig.get(e['textHash'],'unmatched') for e in sent],
    headingMismatches=sum(e['headingHash']!=digest(p['rows'][0]['orig']) for e in sent),
    withTerms=sum(e['terms']for e in events)))
 return stats
def main():
 os.umask(0o077)
 if not __debug__:raise RuntimeError('Checks require assertions')
 if sys.argv[1:]==['freeze']:
  save(D/'validation/三組候選凍結.json',list(freeze()))
  return
 assert sys.argv[1:] in (['check'],['run'])
 src,diag,manifest=preflight()
 if sys.argv[1]=='check':
  check_format()
  print(f'{len(read(manifest))} frozen files match. Synthetic TSV checks passed for blanks, punctuation, ties and per-bundle numbering.')
  return
 targets=[D/'validation/三組文章盲測.tsv',D/'validation/三組長文盲測.tsv']
 assert not any(t.exists() for t in targets)
 assert not (W/'blind-three-last').exists()
 private=W/'tmp'/('anonymous-'+secrets.token_hex(8))
 private.mkdir()
 (private/'input.json').write_bytes(src.read_bytes())
 (private/'diagnostic.json').write_bytes(diag.read_bytes())
 save(private/'before.json',{'input':sha(src),'diagnostic':sha(diag),'frozen':sha(manifest)})
 with (W/'blind-three-last').open('x')as f:f.write(str(private)+'\n')
 cols={}
 for label in ['sak','vl','heading']:
  base=W/('quality-dev/heading1'if label=='heading'else'web-candidate9/candidate')
  env=dict(os.environ,VL_NATIVE='1',ARTICLE_INPUT=str(private/'input.json'),DIAGNOSTIC_INPUT=str(private/'diagnostic.json'),VL_APP_BIN=str(base/'VocaLume.app/Contents/MacOS/VocaLume'),VL_EXTENSION=str(base/'extension'))
  for name in ['VL_PAGE_PAIR','SHOTS','VL_FUNCTIONAL','VL_GEOMETRY','VL_REAL_LAYOUT']:env.pop(name,None)
  with open(private/(label+'.log'),'xb')as f:
   subprocess.run(['bash',str(D/'bench/run.sh'),str(private/label),'sak'if label=='sak'else'vl','blind3'],env=env,stdout=f,stderr=f,check=True)
  report=read(private/(label+'.json'))
  assert len(report['pages'])==6 and not report.get('error')and not report['errors']and set(report['network'])=={'https://example.invalid/fixture'}
  if label=='sak':
   assert report['backend']['backend']=='webgpu'and not report['backend']['gpuFallback']
   assert report['settings'][:5]==['bilingual','zh-hant',True,'plamo-3-translate-0.8b-q4_k_m','in-browser']
  else:
   assert 'org.jtl.companion'in report['native']['started']and not report['requests']
   assert any('decoder=direct'in m and 'paired-capable'in m for t,m in report['phases'])
   save(private/(label+'-usage.json'),usage(report))
  cols[label]=report
 assert len({r['ua']for r in cols.values()})==1 and list(freeze())==read(manifest)
 assert sha(src)==sha(private/'input.json')and sha(diag)==sha(private/'diagnostic.json')
 packs=[packet(read(src),cols),packet(read(diag),cols,True)]
 for prefix,(_,titles,key) in zip(['short','diagnostic'],packs):
  save(private/(prefix+'-titles.json'),titles)
  save(private/(prefix+'-key.json'),key)
 for target,(rows,_,_) in zip(targets,packs):
  with target.open('x',encoding='utf8',newline='')as f:
   for row in rows:f.write('\t'.join(map(str,row))+'\n')
 save(private/'hashes.json',{p.name:sha(p)for p in targets+sorted(private.glob('*.json'))})
if __name__=='__main__':main()
