"""Summarize a separate local desktop condition. Never treat replays as new blind samples."""
import os,sys,json,csv
from pathlib import Path
if 'D' in os.environ:os.chdir(os.environ['D'])
else:os.chdir(Path(__file__).resolve().parents[1])
def read(name):return json.loads(Path('validation/'+name+'.json').read_text())
def get(d,name):return next(p for p in d['pages'] if p['name']==name)
def metric(d,name,key):
 page=get(d,name)
 if key=='ms':return page[key]
 if key=='preview' and page['metrics']['preview']>=page['metrics']['first']:return '—'
 return page['metrics'][key]
labels=sys.argv[1:] or ['D1']
fixtures={'S7':read('S7'),'V7':read('V7')}
for l in labels:fixtures[l]=read(l)
parts=['# 直播進階版 Metal 直接解碼複核','',
 '本輪在隔離設定檔搭配網站修訂版、最新整合配色與直播進階版桌面 App。S7、V7 是前一批 Sakutto 正式版和原交付桌面版的紀錄。不同時段、負載、擴充及 App 建置，不應把差額都歸因於解碼器。未將下表併入原先三輪中位數。','',
 '## 條件','','|代號|初始負載|取樣最大負載|指定語音程序命中|','|---|---:|---:|---:|']
for k,d in fixtures.items():
 p=d['pressure']
 parts.append(f"| [{k}]({k}.json) | {d['load'][0]:.1f} | {max(t[1] for t in p):.1f} | {sum(int(t[2]) for t in p)}/{len(p)} |")
parts+=['','## 毫秒與覆蓋','','首段暫譯須至少四個漢字且早於完稿。英日暖機與冷機所有標記都在第一屏。長文以初始可見的 23 個標記判定首屏，整頁需翻完 44 個標記且還原後相同。','',
 '|項目|'+'|'.join(fixtures)+'|','|---|'+'---:|'*len(fixtures)]
for name,title in [('cold','程序冷機日文'),('en','英文'),('ja','日文'),('long','英文長頁'),('enCache','英文快取'),('jaCache','日文快取'),('selection','原位選取'),('busy','忙碌選取')]:
 if name in ['selection','busy']:series=[('ms','')]
 elif name.endswith('Cache'):series=[('full','完整')]
 else:series=[('preview','暫譯'),('first','首段完整'),('screen','首屏'),('body','全部正文'),('full','整頁')]
 for key,desc in series:
  parts.append('| '+title+' '+desc+' | '+' | '.join(str(metric(d,name,key)) for d in fixtures.values())+' |')
 if series[0][0]!='ms':
  m=[get(d,name)['metrics'] for d in fixtures.values()]
  assert all(s['coverage']==s['total']==m[0]['total'] for s in m)
  parts.append('| '+title+' 覆蓋 | '+' | '.join(str(s['coverage'])+'/'+str(s['total']) for s in m)+' |')
old={'hold':read('V6'),'blind':read('blind/vl'),'fresh':read('V-across')}
for label in labels:
 d=fixtures[label]
 assert len([x for t,x in d['phases'] if 'Model loaded' in x])==1
 assert any('decoder=direct' in x for t,x in d['phases'])
 parts+=['','## '+label+' 原始文字比對','',
  f'[實際 App 雜湊](desktop.sha256) · [執行紀錄]({label}.log) · [App 核驗](series.log) · [文字及座標]({label}.json) · [逐項對照表]({label}-outputs.tsv)','',
  '依網頁讀取到的文字比對，空白字元已由同一套 DOM 量測正規化。兩次相同不代表翻譯一定正確。62 句均為已見條目，只用於確認版本差異。','',
  '|分組|文字相同 / 總數|','|---|---:|']
 rows=[['分組','頁面','段落','原文','原交付版','直播進階版','是否一致']]
 delta=[]
 for condition,names,n in [('一般頁面',['cold','en','ja','long'],61),('英日及其他語文保留集',['hold-'+l for l in ['en','ja','ko','fr','es']],22),('已解盲資料',['blind-'+l for l in ['ja','en','ko','es']],28),('補充題',['fresh-en','fresh-ja'],12)]:
  count=same=0
  for name in names:
   new=get(d,name);prev=get(old.get(name.split('-')[0],fixtures['V7']),name)
   assert len(new['rows'])==len(prev['rows']) and not new['diff']
   for i,(r,s) in enumerate(zip(prev['rows'],new['rows'])):
    assert r['orig']==s['orig'] and r['k']==s['k']
    matches=r['value']==s['value']
    rows.append([condition,name,r['k'],r['orig'],r['value'],s['value'],'是' if matches else '否'])
    count+=1;same+=matches
    if not matches:delta.append(rows[-1])
  assert count==n
  parts.append(f'| {condition} | {same}/{count} |')
 with Path('validation/'+label+'-outputs.tsv').open('w',newline='') as fp:csv.writer(fp,delimiter='\t',lineterminator='\n').writerows(rows)
 if delta:
  parts+=['','### 不同譯文','']
  for group,name,id,source,v1,v2,_ in delta:
   parts.extend([f'- {name} {id}　{source}',f'  - 原交付版　{v1}',f'  - 直播進階版　{v2}'])
 for key in ['selection','busy']:
  a,b=get(fixtures['V7'],key),get(d,key)
  assert a['before']==b['before']==a['restored']==b['restored']
  parts+=['',key+' 選區原位結果'+('一致' if a['html']==b['html'] else '不同')+'，還原一致。']
Path('validation/直接解碼.md').write_text('\n'.join(parts)+'\n')
