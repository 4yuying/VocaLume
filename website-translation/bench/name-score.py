"""Rebuild item-level attribution only after the frozen score sheet is received."""
import os,json,hashlib,csv
from pathlib import Path
os.chdir(Path(__file__).resolve().parents[1]/'validation')
load=lambda p:json.loads(Path(p).read_text())
scores=load('姓名原始評分.json')
assert hashlib.sha256(Path('姓名原始評分.json').read_bytes()).hexdigest()=='92df50d1b93e3f29db64a9437b9b5b44517deb43e74878befaf60eb5e9e5ed0d'
packet=Path('姓名盲測.tsv')
assert hashlib.sha256(packet.read_bytes()).hexdigest()==Path('姓名匿名表雜湊.txt').read_text().split()[0]
rows=list(csv.reader(packet.open(),delimiter='\t'))[1:]
key=load('names/key.json')
names={'vl':'VocaLume','sak':'Sakutto'}
raw={k:[r for p in load('names/'+k+'.json')['pages'] for r in p['rows']] for k in names}
original=[s for texts in load('../bench/names-input.json').values() for s in texts]
assert len(original)==len(scores)==len(rows)==len(key)==len(raw['vl'])==len(raw['sak'])==14
totals={k:[0]*6 for k in names}
with open('姓名評分後對照.tsv','w',newline='') as f:
 out=csv.writer(f,delimiter='\t',lineterminator='\n')
 out.writerow(['編號','原文','①','②','語意一','語意二','保護條件']+[label+x for label in names.values() for x in ['譯文','兩點','保護','直讀','嚴格','嚴格含直讀']]+['原匿名評語'])
 for j,((i,src,*versions),g) in enumerate(zip(rows,scores)):
  assert int(i)==g['id']==j+1 and original[j]==src and sorted(key[i])==['sak','vl']
  line=[i,src,*[names[x] for x in key[i]],*g['check']]
  for k in names:
   col=key[i].index(k)
   tr=versions[col]
   assert src==raw[k][j]['orig'] and tr==(raw[k][j]['value'] or '（無譯文）')
   points,guard,natural=[g[x][col] for x in ('score','guard','natural')]
   # Per frozen review, the quoted term under discussion in item 12 is intentional.
   clean=int(points=='11' and guard and (g['id']==12 or 'さん' not in tr))
   line.extend([tr,points,guard,natural,clean,clean*natural])
   counts=[int(bool(raw[k][j]['value'])),sum(map(int,points)),guard,natural,clean,clean*natural]
   totals[k]=[a+b for a,b in zip(totals[k],counts)]
  out.writerow(line+[g['remark']])
print(totals)
doc="""# 姓名與引文盲測

12 句日文、2 句英文分頁翻繁中。合併擴充 pack8 搭配 Metal direct，對照正式 Sakutto WebGPU。每句獨立隨機分派，兩邊同文也保留。一位 AI 評閱者先看 [匿名結果](姓名盲測.tsv) 再提交 [評分](姓名原始評分.json)。每題兩個語意條件、另計姓名或詞義保護及自然度。匿名表與原始評分的 SHA-256 均由 [複核程式](../bench/name-score.py) 驗證。這是手寫針對性小樣本，不可外推為一般網站準確率。

|套件|完整輸出 /14|語意 /28|保護 /14|直讀 /14|語意全對、保護通過且無多餘日文|再要求自然直讀|
|---|---:|---:|---:|---:|---:|---:|
"""
for k,v in totals.items():
 doc+=f'|{names[k]}|'+''.join(str(z)+'|' for z in v[:4])+''.join(f'{z}/14（{z/14:.1%}）|' for z in v[4:])+'\n'
doc+="""
[逐題對照與原評語](姓名評分後對照.tsv) · [對照鍵](names/key.json) · [VocaLume 紀錄](names/vl.json) · [Sakutto 紀錄](names/sak.json)

- 第 1–6 題，VocaLume 保留日文敬稱，未臆測性別，Sakutto 補上未獲原文支持的「先生」。兩邊皆未達完整在地化。第 2 題把主持說成「今天的進行」，第 7 題用「菜販店」指蔬果店，語意可推知但兩邊都不自然。第 13、14 題英文皆通過。
- 第 12 題專門解釋引號中的日語詞，保留該詞是必要的。Sakutto 完成。VocaLume 的原生請求 12 與重試 13 都回傳「翻譯服務未回傳繁體中文」，暫譯曾出現，4900 毫秒時移除。原文仍在，狀態 11/12。未讀到最終譯文，三項皆以零計。
- 直播進階版的 LlamaWorkerTranslator 會呼叫共用的 translation-policy.mjs。用最後暫譯重建驗證輸入可在第 222 行重現，該行剔除受保護姓名後仍會拒絕日文假名，未區分原文引述的語詞。這是桌面已拒絕的請求，擴充不能把暫譯升級為完成。完整未驗證輸出未經原生埠返回。保留凍結分數，後續修正需兩端同步測試，另列回歸紀錄。
"""
Path('姓名盲測結果.md').write_text(doc)
