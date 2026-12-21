from pathlib import Path
import json
root=Path(__file__).resolve().parents[1]/'validation'
load=lambda title:{r['overflow'][1]:r for r in json.loads((root/(title+'.json')).read_text())['pages']}
old=load('修訂排版')
new=load('換行回放')
assert sorted(old)==sorted(new)==[320,390,768,1140]
doc=['# 換行對齊候選增量','','[獨立修補](../修訂/增量/短標籤換行.patch) · [原版資料](修訂排版.json) · [修後資料](換行回放.json) · [實際畫面](換行390.png)','',
'沿用 Chromium 與第六輪的 13 組真實譯文，在隔離副本重放。全程沒有模型，不計入速度、準確度。僅變更擴充注入的短標籤。可折疊空白由 CSS 產生，標籤本體以小於等於容器寬度的行內區塊顯示。保留正文、原連結及表格結構。第一種做法多出 6 px，調整外層行高繼承後再測。','',
'下表量末則留言位移，單位為 CSS px。調整頁面文字大小與瀏覽器原生頁面縮放有別。','',
'|寬度|字級|原先|改後|字級不符的短標籤|重疊或切字|','|---:|---:|---:|---:|---:|---:|']
for w in sorted(old):
 a=old[w];b=new[w]
 assert not b['diff'] and a['overflow']==b['overflow']==[w,w,'Do not edit my draft.']
 assert b['density']['activation']==['keyboard','touch']
 assert b['density']['base']['rows']==b['density']['restored']['rows']
 assert all(t['lines']==0 and t['orig']!=t['value'] for t in b['replaced'])
 for k in ['base','zoom125','zoom150','zoom200']:
  x=a['density'][k];y=b['density'][k]
  assert len(y['rows'])==13 and y['width']==w and y['shift']<=x['shift'] and not y['alerts']
  assert not set(y['fontMismatches']).intersection(y['labels'])
  for p,q in zip(x['rows'],y['rows']):
   assert (p['id'],p['value'],p['size'])==(q['id'],q['value'],q['size']) and q['glyphLines']>0
   assert q['lines']==1 and not q['overlap'] and not q['clipped']
   if k=='base' and w==390 and q['id'] in ['title','td']:assert q['source'][0]==q['dest'][0]
  doc.append(f"|{w}|{k.replace('zoom','').replace('base','100')}%|{x['shift']}|{y['shift']}|0|0|")
doc+=['','390 px 寬、100% 字級的標題及表格縮排由 17 和 10 px 降到 0。四個寬度的基準位移均不增加。程式逐項核對 Range 選取內容、每區唯一譯文容器、觸控與鍵盤操作、模式切換、全文還原及草稿不變。未做實體手機、網站自訂複製事件和所有樣式組合的測試。']
(root/'換行對齊.md').write_text('\n'.join(doc)+'\n')
