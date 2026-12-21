"""Reconcile the fixed text replays and final, live 13-block pair with glyph geometry."""
import json,sys
from pathlib import Path
root=Path(__file__).resolve().parents[1]
folder=root/'validation'
def read(name):return json.loads((folder/(name+'.json')).read_text())
def table(rows):return ['| '+' | '.join(str(x) for x in r)+' |' for r in rows]
def width_map(d):return {p['overflow'][1]:p for p in d['pages'] if p['name']=='layout'}
def ref(p,mode='both'):
 flip=p['state'].get('display')=='replace'
 if mode=='replace':flip=not flip
 return p['replaced' if flip else 'rows']
def keyed(rows):return {r['k']:r for r in rows}
def shift(rows):
 r=keyed(rows)['comment']
 return r['box'][1]-r['initial'][1]
def names(rows):return [(r['k'],r['orig'],r['value']) for r in rows]
def overlap(a,b):
 x,y,w,h=a
 u,v,p,q=b
 return min(x+w,u+p)-max(x,u)>1 and min(y+h,v+q)-max(y,v)>1
trial=width_map(read('間距試驗'))
revision=width_map(read('修訂排版'))
orig=width_map(read('V6'))
sbase=width_map(read('S6'))
rows=[]
for width in sorted(revision):
 r=revision[width];t=trial[width]
 assert not t['diff'] and not r['diff']
 assert names(r['rows'])==names(t['rows'])==names(orig[390]['rows'])
 assert len(r['rows'])==13 and all(v['lines']==1 for v in r['rows'])
 assert all(v['lines']==0 and v['value']!=v['orig'] for v in r['replaced'])
 assert r['overflow']==[width,width,'Do not edit my draft.']
 for page in [t,r]:
  assert 'densityError' not in page
  for case,info in page['density'].items():
   if case=='activation':assert info==['keyboard','touch'];continue
   assert not info['alerts'],(width,case,info['alerts'])
 assert r['density']['base']['rows']==r['density']['restored']['rows']
 assert r['density']['base']['shift']==t['density']['compact']['shift']
 for mode in ['zoom125','zoom150','zoom200']:
  mismatches=set(r['density'][mode]['fontMismatches'])
  assert not mismatches.intersection(r['density'][mode]['labels'])
 rows.append([width,*[t['density'][k]['shift'] for k in ['base','spacing','compact','combined']],r['density']['base']['shift'],shift(ref(sbase[width])) if width in sbase else '—'])
lines=['# 短標籤位置與還原','',
 '## 固定文字的排版對照','','採 [第六輪真實譯文](V6.json)，在隔離 Chromium 重放 13 個區塊。第一次比較 [原始間距、縮減間距、短標籤並列及兩者同時](間距試驗.json)。第二次載入 [包含修正的擴充副本](pack7-r1.json)，以相同文字 [重放四個寬度](修訂排版.json)。兩次均無模型，不納入翻譯計時或語意分數。下表是末則留言相對原文的下移量，單位 CSS px。最後一欄沿用先前 Sakutto 第六輪實際譯文。','',
 '|畫面寬度|既有雙語|只調間距|短標籤並列|兩者同時|修訂版|Sakutto 第六輪|','|---:|---:|---:|---:|---:|---:|---:|',*table(rows),'',
 '只調整間距各省 20 px。改為短標籤在空間足夠時並列，390 px 省 129 px，1140 px 省 167 px。繼續壓縮間距只多省 7 px，保留原有段落間距。雙語仍有 13 組原文和譯文。長標題或較窄的表格格子不夠放時，譯文整塊換行。','',
 '四個寬度都驗證鍵盤 Enter 及模擬觸控點擊導覽連結，切換替換與還原後無殘留。另在載入後將 body 文字改為 125%、150%、200%，短標籤譯文均跟隨原字級，未看到已量測文字重疊、容器裁切或水平越界。既有五處非短標籤譯文仍沿用插入時的像素字級，若站方靠改 body 字級放大文字，這些區塊的原譯文大小可能不同。本測試不等於真機觸控、瀏覽器整頁縮放或各網站的可及性稽核。','']
if len(sys.argv)>1:
 idx=sys.argv[1]
 pair={e:width_map(read(e+idx)) for e in 'SV'}
 assert all(set(p)=={390,1140} for p in pair.values())
 lines+=['## 實機模型與合併版','','同一頁原文與兩種版面逐項比對。以實際字形範圍判斷相鄰或另起一行，保留兩套工具的預設雙語策略。位置資料取自 [Sakutto](S'+idx+'.json) 與 [VocaLume](V'+idx+'.json)。','',
 '|工具|寬度|原文與譯文並列|其中同一行|最後留言下移|替換下移|換行縮排大於 2 px|','|---|---:|---:|---:|---:|---:|---|']
 for w in [390,1140]:
  for e in 'SV':
   page=pair[e][w]
   both=ref(page);replace=ref(page,'replace')
   assert not page['diff'] and page['overflow']==[w,w,'Do not edit my draft.']
   assert len(both)==len(replace)==13
   assert [r['orig'] for r in both]==[r['orig'] for r in orig[w]['rows']]
   pos=page['afterPositions' if page['state'].get('display')=='replace' else 'positions']
   positions=[p for p in pos if p['parallel']]
   assert all(not p['intersects'] for p in positions)
   assert all(r['lines']==0 and r['value']!=r['orig'] for r in replace)
   assert all(r['lines']<=1 and r['value']!=r['orig'] for r in both)
   if e=='V':assert len(positions)==13 and not any(r['clipped'] for r in both)
   for group in [both,replace]:
    for i,r in enumerate(group):
     assert not any(overlap(r['box'],other['box']) for other in group[i+1:])
     if r['k'] in ('c1','c2','card1','card2','th','td'):assert r['initial'][::2]==r['box'][::2]
   links=dict(keyed(replace)['link']['links'])
   assert '規則' in links['#hall'] and '票' in links[None]
   indent='、'.join(f"{p['k']} {p['indent']} px" for p in positions if not p['inline'] and p['indent']>2)
   lines+=table([['Sakutto' if e=='S' else 'VocaLume',w,str(len(positions))+'/13',sum(p['inline'] for p in positions),shift(both),shift(replace),indent or '無']])
 lines+=['','所有組別的卡片內文和表格欄寬、橫向位置與原文相同，13 個完稿矩形沒有額外重疊。替換後仍可辨識連結與粗體，還原後 HTML 差異為零。以上按每個標記檢查，未評估任意網站對尺寸變動的動畫。','']
(folder/'短標籤位置.md').write_text('\n'.join(lines))
print('\n'.join(l for l in lines if l.startswith('| ')))
