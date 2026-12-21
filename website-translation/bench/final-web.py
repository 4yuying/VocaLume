"""Only accept all-complete, direct, interleaved same-hardware trials with no sampled conflicts."""
from pathlib import Path
import csv,sys,os,json,subprocess,statistics,re,datetime
from statistics import median
os.chdir(Path(__file__).resolve().parents[1])
v=Path('validation')
read=lambda n:json.loads((v/(n+'.json')).read_text())
numbers=sys.argv[1:]
assert len(numbers)>=3
subprocess.run([sys.executable,'bench/straight-report.py',*numbers],check=True,stdout=subprocess.DEVNULL)
selected=[k+i for i in numbers for k in 'SV']
allruns=sorted([p.stem for p in v.glob('*.json') if re.fullmatch('[SV][4-9][0-9]',p.stem)],key=lambda x:read(x)['clock'])
assert sorted(selected,key=lambda x:read(x)['clock'])==[k for k in allruns if k in selected]
def page(d,key):return next(p for p in d['pages']if p['name']==key)
def get(d,key):
 n,_,metric=key.partition('.')
 p=page(d,n)
 return p['metrics'][metric] if metric else p['ms']
def series(k,key):return [get(read(k+i),key)for i in numbers]
def clock(t):return datetime.datetime.fromtimestamp(t/1000,datetime.timezone(datetime.timedelta(hours=8))).strftime('%m/%d %H:%M:%S')
labels={'cold.first':'程序冷機日文首段','cold.screen':'冷機首屏','en.first':'暖機英文首段','en.screen':'暖機英文首屏','en.full':'暖機英文整頁','ja.first':'暖機日文首段','ja.screen':'暖機日文首屏','ja.full':'暖機日文整頁','long.first':'長文首段','long.screen':'長文首屏 23/23','long.body':'長文全部正文','long.full':'長文整頁 44/44','enCache.full':'英文快取','jaCache.full':'日文快取','selection':'原位選取','busy':'忙碌時選取'}
for n in selected:
 d=read(n)
 assert not d['functional'] and not d['errors'] and not d.get('error') and set(d['network'])=={'https://example.invalid/fixture'}
 assert d['activity'] and not any(p[2] for p in d['activity']),n
 if n.startswith('V'):
  assert d['app']=='/Volumes/VLWeb471/web-candidate9/candidate/VocaLume.app/Contents/MacOS/VocaLume'
  assert d['root']=='/Volumes/VLWeb471/web-candidate9/candidate/extension'
  assert any('paired-capable' in s for t,s in d['phases'])
  assert any(re.search('page-batch [0-9]+ [1-9]',s)for t,s in d['phases'])
 else:
  b=d['backend']
  assert b['model']['state']=='loaded' and b['model']['id']=='plamo-3-translate-0.8b-q4_k_m'
  assert b['backend']=='webgpu' and not b['gpuFallback']
 for p in d['pages'][:8]:
  if 'metrics'in p:
   assert not p['diff']and all(r['ms']is not None and r['value'] and r['value']!=r['orig']and r['lines']<=1 for r in p['rows'])
  else:assert p['ms']and p['before']==p['restored']and p['before']!=p['html']
 long=page(d,'long')
 assert len(long['rows'])==44 and sum(r['visible']for r in long['rows'])==23
subprocess.run([sys.executable,'bench/paired-results.py','native-proof3','candidate-proof',*[n for n in allruns if n.startswith('V')and not read(n).get('error') and len(read(n)['pages'])>=8]],check=True)
detail='原生直連-V-'+'-'.join(numbers)+'.md'
chron=[n for n in allruns if n in selected]
pieces=[]
for n in chron:
 d=read(n)
 p=page(d,'long')
 for r in p['rows']:
  assert r['box'][2]>0 and r['box'][3]>0 and r['ms']!=None
  if r['lines']:assert r['source']==r['orig']
 pieces.append(p['rows'])
with open(v/'正式長文逐段.tsv','w',newline='')as f:
 w=csv.writer(f,delimiter='\t',lineterminator='\n')
 w.writerow(['標記','原文','初始首屏']+[n+' '+x for n in chron for x in ['譯文','完稿毫秒','保留雙語','x','y','寬','高','裁切邊界警示']])
 for group in zip(*pieces):
  assert len({(r['orig'],r['visible'],r['k']) for r in group})==1
  a=group[0];w.writerow([a['k'],a['orig'],a['visible']]+[x for r in group for x in [r['value'],r['ms'],r['lines'],*r['box'],','.join(r['clipped'])]])
summary=['|毫秒，中位 / 最慢|VocaLume|Sakutto|V 減 S|','|---|---:|---:|---:|']
lag=[]
for key,label in labels.items():
 a=series('V',key);b=series('S',key);delta=median(a)-median(b)
 if delta>0:lag.append(f'{label}慢 {delta:g} ms')
 summary.append(f'|{label}|{median(a):g} / {max(a)}|{median(b):g} / {max(b)}|{delta:+g}|')
diff=median(series('V','long.full'))-median(series('S','long.full'))
text='長文完整 44/44 中位數，VocaLume {:.3f} 秒，Sakutto {:.3f} 秒，差額 {:+.3f} 秒。'.format(median(series('V','long.full'))/1000,median(series('S','long.full'))/1000,diff/1000)
text+=('仍落後的中位數項目有'+'、'.join(lag)+'。' if lag else '表列各項中位數均未慢於對手。')+'樣本小，未推論到其他網站、裝置或所有慢例。'
doc=['# 網站翻譯正式測速結論','',text,'','排定的直接連線測速已完成，可釋放獨佔時段。有效輪次實際順序為 '+' → '.join(chron)+'。同組數字為一對，所有輪次依相同測試命令與標記核對。時間為 2026 年台灣時間。','',*summary,'',f'[逐輪明細含首段暫譯]({detail}) · [44 段雙方譯文、完稿與座標](正式長文逐段.tsv) · [版本差異](雙路逐段.md) · [版面及畫面](直連版面.md) · [排程原始日誌](straight-trials.log) · [檔案校驗](selected-files.txt)','','## 版本與環境','','- Apple M5、16 GB，隔離外接磁碟上的 Chromium 145。每次重開模型程序及隔離設定檔，以頁面命令起算，冷機包含初次模型載入，不含開啟 App 和瀏覽器，不清 OS 檔案快取。暖頁使用不同來源，快取重翻同頁。首段完整與暫譯分開。初始首屏按翻譯前可見的全部標記結算。長頁捲動後以最後完稿的節點計時。','- 正式 [Sakutto 1.15.2](https://github.com/jammaru/sakutto/releases/tag/v1.15.2)，/Volumes/VLWeb471/sak，未改包，WebGPU。兩套同一份 PLaMo 3 Translate 0.8B Q4_K_M 本機權重。VocaLume 的原生主機只留測試 ID，沒有改寫 connectNative。均使用空白個人詞庫及本機合成頁，未觀察到外部翻譯請求。','- 凍結候選 /Volumes/VLWeb471/web-candidate9/candidate/VocaLume.app 和同層 extension，VL_PAGE_PAIR 未設定，實際 Metal direct、原生雙路。與 [298 檔 ZIP](../直連候選/release/VocaLume-Extension-4.7.1.zip) 逐檔比對相符，SHA-256 為 8d25f68f3a4a202dcc7045a446c8f457aa02ce581ff3a12daf66e3feff23df00。這批不含建置 10、標題語境、排版試驗及舊版 5 毫秒轉接。','','## 時序、干擾與覆蓋','','|輪次|首個頁面命令|長文完稿時間|外部程序命中|長文原文數 / 完稿|長文耗時 ms|使用|','|---|---|---:|---|---:|---|']
for n in allruns:
 d=read(n)
 if len(d['pages'])<8 or 'metrics'not in d['pages'][7]:
  doc.append(f'|[{n}]({n}.json)|{clock(d["clock"])}|未完成|—|—|—|未採用|');continue
 p=page(d,'long');m=p['metrics']
 end=clock(p['start']+m['full'])if m['full']else'未完成'
 doc.append(f"|[{n}]({n}.json)|{clock(d['pages'][0]['start'])}|{end}|{sum(bool(t[2])for t in d['activity'])}/{len(d['activity'])}|{m['total']} / {m['coverage']}|{m['full']}|"+('有效'if n in selected else '另列')+'|')
doc+=['','長頁每個標記的文字都必須有非空、不同於原文的終稿，外框寬高大於零，並且還原後各標記的內文 HTML 一致。側欄及導覽有些由 Sakutto 直接取代，保留雙語數目不同。這些判定不能取代語意正確性或整個字形可見性的檢查。另見四寬實機版面及未見盲測。']
doc+=['','S41/V41 與另一組直播工作重疊。負載每五秒取樣，排除本份 App 路徑，保留其他模型和語音程序命中。曾直接核對 first7、haas-ja/speech、plamo-metal 位於其他測試目錄。主測要求整對均無命中，取樣空檔或其他背景程式仍可能有影響。','','## 長文原生與可見時間','','原生時段取首項回覆時間減該次推論耗時，到最後一項回覆。取聯集估計閒置，兩路重疊不相加。數字受 stdout 送達精度影響，不能視為純 GPU 核心時間。標記 44 組與原生筆數不同，快取及相同文字合併後可少送要求。','','|輪次|完成要求|推估首次進入原生 ms|原生跨度 ms|估計空隙 ms|合批步數增量|最後完成的首屏標記|','|---|---:|---:|---:|---:|---:|---|']
for i in numbers:
 d=read('V'+i);p=page(d,'long');t0=p['start']-d['clock']
 spans=[];before=0;after=0
 for t,l in d['phases']:
  if 'native-timing 'not in l:continue
  a=l.split('native-timing ')[1].split()
  if t<t0:before=max(before,int(a[3]));continue
  if a[1]!='done':continue
  spans.append((t-int(a[5])/1000,t));after=max(after,int(a[3]))
 cursor=min(a for a,b in spans);start=cursor;gap=0
 for a,b in sorted(spans):gap+=max(0,a-cursor);cursor=max(cursor,b)
 last=max([r for r in p['rows'] if r['visible']],key=lambda r:r['ms'])
 doc.append(f"|[V{i}](V{i}.log)|{len(spans)}|{start-t0:.0f}|{cursor-start:.0f}|{gap:.0f}|{after-before}|{last['k']} ({last['ms']} ms)|")
if '44' in numbers:
 doc+=['','[第 44 輪時序拆解](V44-時序.md) 顯示 V44 在長文送出後推估約 2.804 秒才進入第一項原生推論，這一項花 526 ms，頁面約 3.336 秒才有第一段完稿。前兩次進入第一項原生推論約 33 及 21 ms。V44 期間整機 CPU 加總最高取樣 612%，較前兩次高，沒有其他已知推論程序命中。V44 之後可用 swap 為 873 MiB。沒有足夠證據把停頓歸因單一程序、裝置或 GPU。保留原值計算中位和最慢值，不以較快輪次取代。']
(v/'正式測速結論.md').write_text('\n'.join(doc)+'\n')
print(text);print('\n'.join(summary))
