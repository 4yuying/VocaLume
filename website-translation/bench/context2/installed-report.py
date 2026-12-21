from installed import *
from statistics import median
import csv
w=Path(pointer.read_text())
verification=read(installed/'核對完畢.json')
info=read(installed/'事前清單.json')
assert sha(installed/'事前清單.json')==verification['sourceCheck']
store=installed/'紀錄';store.mkdir(exist_ok=True)
for rel,h in verification['results'].items():
 src=w/rel
 assert sha(src)==h
 target=store/src.name
 if src.name=='input.json':target=store/(src.parent.name+'-input.json')
 if not target.exists():shutil.copyfile(src,target)
 assert sha(target)==h
assert sha(store/'blind-input.json')==sha(source)and sha(store/'timing-input.json')==sha(dev)
def write(n,rr):
 with (installed/n).open('w',encoding='utf8',newline='')as f:csv.writer(f,delimiter='\t',lineterminator='\n').writerows(rr)
labels={'vl':'建置 10','sak':'Sakutto'}
names=['冷頁','暖英文','暖日文','長頁','短頁','短頁重譯']
ids=['p0','1','10','standfirst','p0','p0'];expected=[2,10,10,44,9,9]
stats=[['輪','出場序','版本','頁','首段暫譯','首段完整','首屏','整頁','首段後','覆蓋','標記數','重疊樣本','還原差異','裁切','多重譯文','翻譯中原文被替換','起始時間（台灣）','完整首段前引擎就緒時間','未附前文']]
alljobs={};ua=set();activity=0;interference=0
for seq,k in enumerate(info['schedule']):
 i=seq//2+1
 r=read(store/(str(i)+'-'+k+'.json'))
 assert set(r['network'])=={'https://example.invalid/fixture'} and not r.get('error')and not r['errors']
 ua.add(r['ua']);activity+=len(r['activity']);busy=sum(z[2]>0 for z in r['activity']);interference+=busy
 if k=='vl':
  assert r['app']==str(app/'Contents/MacOS/VocaLume')and 'org.jtl.companion'in r['native']['started']and not r['requests']
  assert any('decoder=direct'in s and 'paired-capable'in s for _,s in r['phases'])
  assert not r['headingAudit']['invalid'] and not any(e['headingHash']for e in r['headingAudit']['rows'])
  assert any('Model phase page-batch'in s for _,s in r['phases'])
 else:assert r['backend']['backend']=='webgpu'and not r['backend']['gpuFallback']
 assert len(r['pages'])==6
 for j,p in enumerate(r['pages']):
  m=p['metrics'];first=next(x for x in p['rows']if x['prose']and x['visible'])
  assert m['total']==expected[j] and first['k']==ids[j] and first['ms']==m['first']
  old=read(R/'交錯紀錄'/('1-'+k+'.json'))['pages'][j]
  assert [(e['k'],e['orig'],e['visible'])for e in p['rows']]==[(e['k'],e['orig'],e['visible'])for e in old['rows']]
  assert m['coverage']==m['total'] and all(e['ms']!=None and e['value']for e in p['rows'])
  ready=''if j or k=='sak' else next(t+r['clock']-p['start']for t,z in r['phases']if 'Model phase ready' in z)
  v=[i,seq+1,labels[k],names[j],m['preview'],m['first'],m['screen'],m['full'],m['full']-m['first'],m['coverage'],m['total'],busy,len(p['diff']),sum(bool(e['clipped'])for e in p['rows']),sum(e['lines']>1 for e in p['rows']),sum(e['orig']!=e['source']for e in p['rows']),datetime.fromtimestamp(p['start']/1000).isoformat(),ready,int(k=='vl') if k=='vl' else '']
  stats.append(v);alljobs[k,i,j]=v
assert len(ua)==1
write('逐趟.tsv',stats)
md=[];summary=[['頁','版本','初見中位','首段中位','首屏中位','整頁中位','首段後中位','最慢首段','最慢整頁']]
for j,name in enumerate(names):
 for k in labels:
  def arg(c):return [alljobs[k,i,j][c]for i in range(1,4)]
  def fmt(c):return '、'.join(map(str,arg(c)))+'（'+str(median(arg(c)))+'）'
  summary.append([name,labels[k],*[median(arg(n)) for n in range(4,9)],max(arg(5)),max(arg(7))])
  md.append('|'+'|'.join([name,labels[k],*[fmt(n)for n in (5,6,7,8)]])+'|')
write('中位與慢例.tsv',summary)
(installed/'逐趟表格.txt').write_text('\n'.join(md)+'\n')
print(*md,sep='\n')
print('程序取樣/重疊',activity,interference,'還原/裁切/多重/原文替換',[sum(r[j]for r in stats[1:])for j in [12,13,14,15]])
print('就緒',[alljobs['vl',i,0][17]for i in (1,2,3)])
r=read(store/'replay.json');orig=read(R/'原始紀錄/vl.json')
assert r['ua']in ua and r['app']==str(app/'Contents/MacOS/VocaLume') and not r['requests']
assert 'org.jtl.companion'in r['native']['started'] and not any(e['headingHash']for e in r['headingAudit']['rows'])
comparison=[['頁','號','原文','原雙路 DOM','建置 10 DOM','逐字相同','原文保留','譯文數','裁切','還原差異']]
for i,(p,old)in enumerate(zip(r['pages'],orig['pages'])):
 assert len(p['rows'])==len(old['rows'])==10
 for j,(x,y)in enumerate(zip(p['rows'],old['rows'])):
  assert (x['k'],x['orig'])==(y['k'],y['orig'])
  comparison.append([i+1,x['k'],x['orig'],y['verbatim'],x['verbatim'],int(y['verbatim']==x['verbatim']),int(x['orig']==x['source']),x['lines'],int(bool(x['clipped'])),len(p['diff'])])
assert len(comparison)==41
write('一次重播比對.tsv',comparison)
print('重播差異',[(row[0],row[1])for row in comparison[1:]if not row[5]],'還原與裁切',sum(e[-1]+e[-2] for e in comparison[1:]),'空白',sum(not e[4]for e in comparison[1:]))
