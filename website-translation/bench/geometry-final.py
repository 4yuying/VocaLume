"""Compare the actual 4 layouts by glyph bounds, then compare both modes to the original DOM."""
from pathlib import Path
import json,os,itertools
os.chdir(Path(__file__).resolve().parents[1])
v=Path('validation')
names={'straight':'Sakutto','candidate':'VocaLume'}
data={k:json.loads((v/(k+'-geometry.json')).read_text())for k in names}
assert data['straight']['ua']==data['candidate']['ua']
doc=['# 直連候選的四種實機版寬','','[Sakutto 座標](straight-geometry.json) · [VocaLume 座標](candidate-geometry.json)。同一瀏覽器，以真實模型產生網頁譯文。首個寬度從冷機開始，其他寬度可重用同一篇的快取。載入順序為 390、1140、320、768 px。切回另一種顯示模式後再還原，以實際雙語及替換模式分類。每列 13 個區塊，各比對 78 組外框。末則留言的上緣位移以原文為基準，正數代表下移。','','|寬度|工具|雙語保留|同列|換行縮排 >2 px|雙語位移|替換位移|邊界警示|','|---:|---|---:|---:|---|---:|---:|---|']
original={}
stable={'candidate':'stable-vl','straight':'stable-sak'}
for w in [320,390,768,1140]:
 for name,label in names.items():
  j=data[name]
  assert not j['errors'] and not j.get('error')
  p=next(p for p in j['pages'] if p['overflow'][1]==w)
  prefix=name+'-geometry'
  if w==320:
   prefix=stable[name]
   p=next(p for p in json.loads((v/(prefix+'.json')).read_text())['pages'] if p['overflow'][1]==w)
  assert not p['diff'] and p['overflow']==[w,w,'Do not edit my draft.']
  flip=p['state'].get('display')=='replace'
  both,only=(p['replaced'],p['rows']) if flip else (p['rows'],p['replaced'])
  pos=[r for r in p['afterPositions'if flip else 'positions']if r['parallel']]
  assert not any(r['intersects'] for r in pos)
  assert len(pos)==sum(r['lines']for r in both)
  assert all(r['lines']==0 for r in only)
  if name=='candidate':assert len(pos)==13
  alert=[]
  def shift(rows):
   r=next(i for i in rows if i['k']=='comment')
   return r['box'][1]-r['initial'][1]
  for mode,rows in [('雙語',both),('替換',only)]:
   assert len(rows)==13 and all(r['value']and r['value']!=r['orig'] and r['lines']<=1 for r in rows)
   orig=[(r['k'],r['orig'],r['initial'])for r in rows]
   assert orig==original.setdefault(w,orig)
   el={r['k']:r['box'] for r in rows}
   y=lambda k:el[k][1]
   order=['nav','title','link','card1','c1','th','fig','chat','comment']
   assert all(y(a)<y(b)for a,b in zip(order,order[1:]))
   for left,right in [('card1','card2'),('c1','c2'),('th','td')]:
    assert el[left][0]<el[right][0] and y(left)==y(right)
   for r,s in itertools.combinations(rows,2):
    x,y,w1,h=r['box'];u,t,w2,l=s['box']
    assert min(x+w1,u+w2)-max(x,u)<=1 or min(y+h,t+l)-max(y,t)<=1
   for r in rows:
    if r['clipped']:alert.append(mode+r['k'])
    if r['k']in ['card1','card2','c1','c2','th','td']:assert r['box'][::2]==r['initial'][::2]
  links=dict(next(r['links']for r in only if r['k']=='link'))
  assert '規則'in links['#hall'] and '票'in links[None]
  indent=[r['k']for r in pos if not r['inline'] and r['indent']>2]
  if name=='candidate':assert not alert and not indent
  doc.append(f"|{w}|[{label}]({prefix}-{'replace' if flip else 'layout'}{w}.png)|{len(pos)}/13|{sum(r['inline']for r in pos)}|{'、'.join(indent)or'無'}|{shift(both)}|{shift(only)}|{'、'.join(alert)or'無'}|")
doc+=['','320 px 初拍時 Sakutto 雖回報 13 個譯文，畫面尚顯示翻譯中。兩套重測同樣的頁面，等 2.3 秒再讀取，320 px 表格採用二次紀錄。另一次等待期間，[Sakutto 390 px](stable-sak-layout390.png) 在本輪 45 秒觀察上限仍有 13 項 pending。完整保留[這次紀錄](stable-sak.json)與[VocaLume 重測](stable-vl.json)，其餘寬度均列第一次測試。','', '表列兩邊在四種寬度、兩種模式下各完稿 13/13，草稿未動，還原差異為零。原文與譯文相交、卡片左右跑位、表格欄寬變動及額外重疊均為零。320 px 的 Sakutto 兩張卡片在 DOM 有譯文，譯文起點卻在裁切邊界外，截圖只看到原文和省略號。1140 px 的兩張卡片也有 3 px 的行框警示，但[重拍畫面](stable-sak-replace1140.png)能完整讀到文字，不列為文字裁切。390 及 768 px 未見這類警示。雙語模式原文保留的數量不同，應連同原文保留數解讀垂直位移。螢幕寬度模擬窄版，沒有在手機硬體上安裝。','', '390 px 實際畫面另見 [VocaLume 雙語](candidate-geometry-layout390.png)、[Sakutto 雙語](straight-geometry-layout390.png)、[VocaLume 替換](candidate-geometry-replace390.png)、[Sakutto 替換](straight-geometry-replace390.png)。']
(v/'直連版面.md').write_text('\n'.join(doc)+'\n')
print('\n'.join(doc[6:14]))
