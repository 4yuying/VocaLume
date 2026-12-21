from pathlib import Path
import re,sys,json,base64,statistics,os
out=Path(sys.argv[1]).resolve()
data=Path(os.environ['D'])/'validation'
inputs=json.loads((out.parent/'inputs.json').read_text())
sources={j['id']:j for d in inputs for j in d['jobs']}
def text(r):return {x['id']:x['text'] for x in r['rows']}
def taken(d):return round(d['ms'])
runs=[]
for file in sorted(out.glob('*x?.json')):
 d={k['name']:k for k in json.loads(file.read_text())}
 trace=file.with_suffix('.log').read_text()
 def cost(name):
  m=re.search(r'(\d+)\s+'+name,trace)
  return round(int(m.group(1))/2**20,2) if m else None
 lane=int(file.stem[-1]);long=d['all']
 assert text(d['shared'])==text(d['reuse']) and text(d['mixed'])==text(d['reuseBoth'])
 assert text(d['cancel'])[502]==text(d['shared'])[502] and text(d['cancel'])[501]==''
 assert all(v=='' for v in text(d['both']).values())
 assert long['rows'][0]['id']==24 and len(text(long))==42
 runs.append(dict(label=file.stem,lane=lane,sets=d,rss=cost('maximum resident set size'),peak=cost('peak memory footprint')))
assert len(runs)==4
ref=runs[0]['sets']
rows=[];diff=[]
for r in runs:
 d=r['sets'];a=d['all'];p=text(a)
 delta=[k for k,v in p.items() if v!=text(ref['all'])[k]]
 rows.append([r['label'],taken(d['single-ja']),taken(d['single-en']),round(a['rows'][0]['end']),taken(a),a['dual'],a['calls'],round(a['genMs']),round(a['prefillMs']),round(a['mixedMs']),r['rss'],r['peak'],len(delta)])
 for i in delta:diff.append([r['label'],i,sources[i]['text'],text(ref['all'])[i],p[i]])
print(*rows,sep='\n')
print('Differences',len(diff))
for r in runs:print(r['label'],text(r['sets']['glossary']))
doc=['# 同一個 Metal context 的單路與雙路實驗','',
'採現有本機 0.8B Q4_K_M 模型，Q8 KV，每路至少 2048 tokens，各次只有一個模型、一個 context、一個執行緒。使用直播進階版原始提示建構器、同份詞元編碼器、相同 llama.cpp 動態函式庫與貪婪選詞。各序列有獨立 KV、提示快取、位置、取樣索引與輸出緩衝。各步只呼叫一次 llama_decode。先送與 App 相同的暖機句及兩個短句，再依 V9 的實際要求順序送入全部 42 筆。首段獨跑，後續工作都已可用。未先翻譯這些頁面。','',
'原生核心微實驗未包含啟動、DOM、原生橋接、驗證或逐字回傳，不能直接代替整頁跑分。單路亦為同一原型在一路設定下執行。時間單位毫秒，RSS 和程序峰值單位 MiB，來源為 macOS time -l，不代表完整 GPU 記憶體。生成、提示、混合三欄含當步取樣，雙路同批指一次解碼含兩序列的呼叫數。差異為相對首次單路的原始輸出不同筆數。','',
'|輪次×路數|日單句|英單句|首段|全組|雙路同批|解碼呼叫|純生成|純提示|混合|RSS|程序峰值|差異|',
'|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
fmt=lambda row:'| '+' | '.join(str(x) for x in row)+' |'
doc.extend(map(fmt,rows))
med=[statistics.median(r['sets']['all']['ms'] for r in runs if r['lane']==n) for n in (1,2)]
doc+=['',f'全組單路中位 {med[0]:.1f} ms，雙路中位 {med[1]:.1f} ms。雙路相對時間變化 {med[1]/med[0]-1:+.1%}。','',
'各輪對同前綴的兩句、兩種語向與同文不同詞庫分別取樣。一路第 2 個生成詞元後模擬取消，另一路完成並逐字核對。雙路取消後再使用兩條序列，逐字核對。這些檢查通過才產生此表，僅驗證解碼步邊界，沒有外部中斷協議或真實分頁。','',
'[各組原始輸出](duo.json) · [測試程式](../bench/metal-duo/probe.mm) · [負載](duo-pressure.jsonl)','']
if diff:doc+=['|輪次|要求|原文|單路參考|本輪|','|---|---|---|---|---|',*[fmt(r) for r in diff]]
(data/'duo.json').write_text(json.dumps(dict(runs=runs,sources={i:j['text'] for i,j in sources.items()}),ensure_ascii=False,indent=1))
(data/'duo-pressure.jsonl').write_bytes((out/'pressure.jsonl').read_bytes())
(data/'原生雙序列.md').write_text('\n'.join(doc)+'\n')
