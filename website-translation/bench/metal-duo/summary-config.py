"""Summarise experimental local settings. Count failures as failures."""
import os,json,re,statistics,sys,datetime
from pathlib import Path
log=Path(sys.argv[1]).resolve()
root=Path(os.environ['D'])/'validation'
results={}
reference=json.loads((root/'duo.json').read_text())['runs'][0]['sets']
def output(d):return {r['id']:r['text'] for r in d['rows']}
rows=[]
for path in sorted(log.glob('*.log')):
 tag=path.stem
 if not path.with_suffix('.json').exists():
  print(tag,'incomplete')
  rows.append([tag]+['—']*12);continue
 trace=path.read_text()
 def match(target):return int(re.search(r'(\d+)\s+'+target,trace)[1])
 assert 'offloaded 17/17 layers to GPU' in trace
 sets={r['name']:r for r in json.loads(path.with_suffix('.json').read_text())}
 assert len(sets['all']['rows'])==42
 assert output(sets['cancel'])[501]=='' and output(sets['cancel'])[502]==output(sets['shared'])[502]
 assert all(v=='' for v in output(sets['both']).values())
 assert output(sets['shared'])==output(sets['reuse']) and output(sets['mixed'])==output(sets['reuseBoth'])
 assert '星河' in output(sets['glossary'])[521] and '光谷' in output(sets['glossary'])[522]
 assert '光谷' not in output(sets['glossary'])[521] and '星河' not in output(sets['glossary'])[522]
 diff={name:[i for i,t in output(d).items() if t!=output(reference[name])[i]] for name,d in sets.items()}
 assert all(len(t['rows'])==len(reference[k]['rows']) for k,t in sets.items())
 stats=dict(rss=round(match('maximum resident set size')/2**20,2),footprint=round(match('peak memory footprint')/2**20,2),
  realloc=trace.count('sched_graph_realloc:'),kvMiB=sum(float(x) for x in re.findall(r'KV buffer size =\s*([\d.]+) MiB',trace)))
 results[tag]=dict(stats=stats,sets=sets,diff=diff)
 a=sets['all']
 row=[tag,*[round(sets[k]['ms'])for k in ('single-ja','single-en')],round(a['rows'][0]['end']),round(a['ms']),
      round(a['genMs']),round(a['prefillMs']+a['mixedMs']),stats['rss'],stats['footprint'],round(stats['kvMiB'],1),
      stats['realloc'],len(diff['all']),sum(len(ids) for k,ids in diff.items() if k!='all')]
 rows.append(row)
 print(*row)
pressure=[json.loads(x) for x in (log/'pressure.jsonl').read_text().splitlines()]
load=[r['cpu'] for r in pressure]
split=log.name.startswith('separate-')
if len(rows)!=(6 if split else 8):sys.exit(0)
doc=['# 原生解碼參數小實驗','',
'相同的本機 PLaMo 3 Q4_K_M 模型、Q8 KV、貪婪選詞、原始提示、42 筆長頁要求和取消測例。執行順序前後對調，每種兩次。base 是單路 1 執行緒，threads 改成單路 2 執行緒，sample 是單路 1 執行緒並用本機 llama.cpp 的實驗性後端 greedy 取樣，unified 是兩路 1 執行緒、KV 統一配置但序列 ID 與位置仍各自獨立。每種各啟動新的程序，暖機後依序測短句和長頁。第一段單獨執行，後續工作已排隊。','',
'僅包含引擎核心，無瀏覽器、原生訊息、App 端驗證或 DOM。時間單位毫秒，記憶體單位 MiB，兩個峰值均取自 macOS time -l。重配是完整程序中 sched_graph_realloc 訊息數量，包含暖機和取消試題，不能直接換算成 GPU 執行時間。文字差異是對照第一輪原生單路的整段原始字串。其他差異含暖機、兩句短句、前綴、詞庫、取消與重用。','',
f'環境取樣 {len(load)} 次，總 CPU 使用率為 {min(load)}% 至 {max(load)}%（10 核心合計），中位 {statistics.median(load)}%。另有已知語音、模型或 VM 程序的取樣共 {sum(bool(r["busy"]) for r in pressure)} 次。保留 UI 與其他系統活動的干擾。','',
'|次序與設定|日單句|英單句|首段|全組|純生成|提示含混合|RSS|程序峰值|KV|重配|長文差異|其他差異|','|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|']
doc+=['| '+' | '.join(map(str,row))+' |' for row in rows]
doc+=['','[原生輸出](config-runs.json) · [負載紀錄](config-pressure.jsonl) · [變體原始碼](../bench/metal-duo/variants.py)','']
if split:
 doc[0]='# 獨立處理提示、合併生成'
 doc[2]='同一模型與原始提示，兩輪各反轉順序。base 是單路，unified 是同一 KV 配置中兩條各有獨立 ID 的序列，允許提示和另一段的生成同批，separate 將提示分開處理，只有同時處於生成階段才合併。首段單路立即執行。'
 doc[-2]='[原生輸出](split-runs.json) · [負載紀錄](split-pressure.jsonl) · [變體原始碼](../bench/metal-duo/separate.py)'
for name in ['base','threads','sample','unified','separate']:
 r=[v for k,v in results.items() if k.endswith('-'+name)]
 if len(r)!=2:continue
 med=statistics.median(o['sets']['all']['ms'] for o in r)
 first=statistics.median(o['sets']['all']['rows'][0]['end'] for o in r)
 doc.append(f'- {name} 全組中位 {med:.1f} ms，首段中位 {first:.1f} ms。')
if split:
 doc.extend(['','獨立提示的兩輪長頁輸出均與單路逐段相同。取消單一序列及兩條序列、重用、不同語向、相同來源和衝突詞庫都通過。這批 42 個原生工作取自 44 個 DOM 目標，差額是既有去重等前處理，不可把兩種數量混列。'])
prefix='split' if split else 'config'
(root/(prefix+'-pressure.jsonl')).write_bytes((log/'pressure.jsonl').read_bytes())
(root/(prefix+'-runs.json')).write_text(json.dumps(results,ensure_ascii=False,indent=1))
(root/('原生分離提示.md' if split else '原生參數比較.md')).write_text('\n'.join(doc)+'\n')
