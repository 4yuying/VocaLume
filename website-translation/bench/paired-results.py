"""Evidence for native decisions, isolation and 44 actual DOM rows."""
from pathlib import Path
import os,json,sys
os.chdir(Path(__file__).resolve().parents[1])
root=Path('validation')
read=lambda name:json.loads((root/(name+'.json')).read_text())
a,b,c,d=[read('native-quality'+str(i))for i in range(1,5)]
e=read('native-quality5')
base=a['standard']['full']['rows']
profiles=[('單路',a['standard']),('雙路只啟用第 1 路',a['one']),('直接合併',a['pair']),('只重算當前字',b['pair']),('批次重算前文',c['pair']),('逐字重算前文',d['pair']),('固定指令單路',e['one']),('固定指令雙路',e['pair'])]
doc=['# 真實原生程序的精度與隔離','','[測試腳本](../bench/metal-duo/actual.py) 使用[初次網頁實測](trial-duo1.json)的 42 筆原生要求順序，含首段單獨送出。與 Chrome 端的 44 個標記分別計數。前端相同文字會去重。使用相同本機 Q4_K_M 權重、Q8 KV、原始提示、輸出上限、貪婪取樣。這批與其他工作重疊，只核對輸出差異，不作速度判斷。','','|實驗|相同輸出 /42|不同原生要求 ID|低差距複核次數|改變候選次數|','|---|---:|---|---:|---:|']
for name,j in profiles:
 rows=j['full']['rows']
 assert list(rows)==list(base)
 diff=[i for i,r in rows.items()if r['text']!=base[i]['text']]
 doc.append(f"|{name}|{len(rows)-len(diff)}|{', '.join(diff) or '無'}|{sum(r.get('checks',0)for r in rows.values())}|{sum(r.get('changed',0)for r in rows.values())}|")
 if 'cancel'in j:
  get=lambda key:[r['text']for r in j[key]['rows'].values()]
  assert get('cancel')==['',get('shared')[1]]
  assert get('both')==['',''] and get('reuseBoth')==get('mixed') and get('reuse')==get('shared')
  assert get('recovery')==get('shared')
  assert '星河'in get('glossary')[0]and '光谷' in get('glossary')[1]
  assert j['over']['rows']['501']['status']=='standard'and j['limit']['rows']['501']['status']=='limit'
doc+=['','[單路及直接合併](native-quality1.json) · [當前字](native-quality2.json) · [批次前文](native-quality3.json) · [逐字前文](native-quality4.json) · [固定指令前綴](native-quality5.json)','',
'第一個差異出現在第 54 筆「另一份則是當局實際認為的版本」和「以及一份當局實際認為的文件」。只重算當前位置無效。批次重算前文後，第 55 筆的貨運敘述反而不同。因此原型 3 在兩個候選的 logit 差小於 0.04 時，僅在該序列逐字重算從上次複核至目前位置的生成前文，再選當前字。這相當於兩者的預測機率比小於約 1.041。臨界值是工程試驗值，沒有保證文字一致或語意正確。只對尚未送出的字生效，不更換已顯示的原文，不根據句子、頁面標記或詞義挑選。','',
'使用固定指令前綴後，同一程序按固定順序重放，雙路與僅開一路的 42 筆輸出逐字相同。兩者與原始單路仍有差異。固定的只有指令字首，網頁正文不會共用或預存。不同的輸入批次或浮點順序仍可能影響輸出。','',
'實際兩路程序另測同前綴、不同方向、相同來源但不同詞庫、取消其中一路、全部取消、取消後重用、長提示回到原引擎、超出輸出長度和後續重用。無工作時不會自發輸出。未完成的取消或超限文字都未當作完成。對照另見 [47 項 App 測試](pagepair-unit.log)、[6 項擴充測試](pagegroup-unit.log)和[雙分頁取消](native-stop1.json)。測試用虛擬時鐘模擬逾時，缺模型在開啟前拒絕，均未回退雲端。','',
'英短文第一次約 4.3 秒的延遲，在同一程序的長文中途也有約 4 秒停頓。兩次都晚於模型載入和第一段出字。另一次原生獨立程序錄得單次解碼與輸出同步超過 21 秒，詳見第二份 JSON 的 62 號要求。當時同機有其他作業，無法把首次慢例歸因於外接碟、首次 GPU 編譯或特定程序。']
(root/'雙路原生核對.md').write_text('\n'.join(doc)+'\n')
def page(run):
 j=read(run)
 assert not j.get('error') and not j['errors']
 p=next(p for p in j['pages']if p['name']=='long')
 assert len(p['rows'])==44
 return p
if not sys.argv[1:]:sys.exit()
names=['native-proof9','trial-duo1',*sys.argv[1:]]
tsv=[['標記','原文',*names]]
for rows in zip(*(page(n)['rows']for n in names)):
 ref=rows[0]
 assert all(r['k']==ref['k'] and r['orig']==ref['orig']==r['source']for r in rows)
 tsv.append([ref['k'],ref['orig'],*[r['value']for r in rows]])
(root/'雙路逐段.tsv').write_text('\n'.join('\t'.join(row)for row in tsv)+'\n')
doc=['# 44 個標記的原文與輸出核對','','[逐段原文與各版完整譯文](雙路逐段.tsv)。以建置 9 單路實際原生連線為參照。trial-duo1 是先前的每 5 毫秒轉接原型，其他列為直接連線。重疊的系統活動和模型啟動時間未排除，此表只判斷輸出。','','|紀錄|完稿|與單路不同|原文變動|非單一譯文|節點還原差異|','|---|---:|---|---:|---:|---:|']
for i,n in enumerate(names,2):
 p=page(n)
 diff=[r[0] for r in tsv[1:] if r[i]!=r[2]]
 doc.append(f"|[{n}]({n}.json)|{p['metrics']['coverage']}/44|{'、'.join(diff)or '無'}|{sum(r['orig']!=r['source'] for r in p['rows'])}|{sum(r['lines']!=1 for r in p['rows'])}|{len(p['diff'])}|")
 print(n,diff)
if 'candidate-proof' in names:
 for i,n in enumerate(names,2):
  if n=='candidate-proof' or n.startswith('V4'):
   assert '晚上的空檔時間'in next(r[i] for r in tsv[1:]if r[0]=='p14')
 doc+=['','直連候選的 p14 均表達「晚上的空檔時間」。p2 道歉的次數／頻率、p6 的服役／在役和 p13 的標點屬措辭差異。p12 恢復「調動順序錯誤」和損失的關係，但仍將渡輪班次譯為交匯處。圖說的 crossings 兩種譯法都偏離原義。原文相同和完稿不代表每個細節都正確。']
doc+=['','初版雙路對建置 9 的差異為 p12 與 p14。p12 談貨運業者對時刻調整的態度，兩者皆未清楚表達審查和排程先後的兩個關係。p14 中的 evening gap 是晚間空檔，初版雙路誤寫成除夕。即使同為單路，舊 V11 與本次建置 9 也有 p6 的助詞和 p12 措辭差異。兩者長文各段送達的先後並不完全一致，不能把所有差異都歸因於雙路。另見[固定順序的原生核對](雙路原生核對.md)。']
(root/'雙路逐段.md').write_text('\n'.join(doc)+'\n')
