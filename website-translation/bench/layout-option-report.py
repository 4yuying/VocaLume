from pathlib import Path
import os,json,difflib,subprocess
from statistics import median
v=Path('validation')
w=Path(os.environ['W'])
modes=['baseline','bar','spacing']
allsets=[{p['overflow'][1]:p for p in json.load(open(v/('spacing-full-'+m+'.json')))['pages']}for m in modes]
doc=['# 短句同行與工具列獨立試驗','','初輪回放僅包含雙語模式的 13 條原生回應，替換模式另有一條保留行內標記的真實回覆，因未載入而使連結一欄暫時為空。表列為補齊第 14 條真實回應後的完整重跑，額外要求替換 13/13、連結與粗體文字對應。舊紀錄保留在 spacing-baseline、spacing-bar 與 spacing-spacing。本試驗未改動凍結候選與建置 10。固定 13 段舊有真實譯文，以三份獨立 Chromium 擴充重播，避免模型差異影響版面。每次只載入一份。此處的 DOM 重放只用於版面與互動。','',
 '[原版座標](spacing-full-baseline.json) · [工具列座標](spacing-full-bar.json) · [合併實驗](spacing-full-spacing.json) · [390 px 截圖](spacing-full-spacing-390.png) · [1140 px 截圖](spacing-full-spacing-1140.png) · [單檔可回退差異](../修訂/增量/直連候選-工具列和短句.patch)','',
 '|寬 px|原版下移|只改工具列|加短句並列|合計省下|並列總數|工具列實高|命令到 13 段完稿 ms，三版各一次|','|---:|---:|---:|---:|---:|---:|---:|---|']
for width in [320,390,768,1140]:
 pages=[s[width]for s in allsets]
 reference=pages[0]
 for p in pages:
  assert not p['diff']and p['overflow']==[width,width,'Do not edit my draft.']
  assert [r['value']for r in reference['rows']]==[r['value']for r in p['rows']]
  assert all(r['value']and r['lines']==1 and r['source']==r['orig'] for r in p['rows'])
  assert all(r['value']and r['lines']==0 and r['value']!=r['orig']for r in p['replaced'])
  den=p['density']
  assert den['activation']==['keyboard','touch'] and den['base']['rows']==den['restored']['rows']
  for case in ['base','zoom125','zoom150','zoom200','restored']:
   state=den[case]
   assert not state['alerts'] and not set(state['fontMismatches']).intersection(state['labels'])
   for x in state['rows']:
    if x['id'] in ['fig','comment','c1','c2']and x['verticalGap']<0:
     assert x['source'][3]<float(x['sourceSize'][:-2])*1.7 and x['horizontalGap']>0
  tools=den['base']['toolbar']
  assert tools['overlap']<=0 and tools['active']
  for name in ['narrow','wide','original']:
   for _,src,dst,overlap,clip in tools[name]:
    assert not clip and not overlap
    if name=='wide' and p is pages[2]:assert dst[0]>src[0]+src[2]
    if name=='narrow' and _!='comment':assert dst[1]>=src[1]+src[3]
 assert len(set(p['density']['base']['toolbar']['height'] for p in pages))==1
 x,y,z=[p['density']['base']['shift']for p in pages]
 times='、'.join(str(p['metrics']['full'])for p in pages)
 n=sum(r['horizontalGap']>0 and r['verticalGap']<0 for r in pages[-1]['density']['base']['rows'])
 doc.append(f"|{width}|{x}|{y}|{z}|{x-z}|{n}/13|{tools['height']:.1f}|{times}|")
doc+=['','下移量為最末留言上緣相對於原文的 CSS px。寬度達 720 px 時，移除原工具列上下各 8 px 外距。控制項尺寸、字級不變。短句以瀏覽器既有行內排版實際計算是否容得下，不新增 JS 尺寸輪詢。限短圖說及獨立卡片、留言，排除複合內容及連結。字形範圍會在窄化時自行換行。390 px 的兩張卡片仍分行，圖說與留言可同行。320 px 圖說換行，短留言可同行。','',
'三版的四種畫面均檢查 100%、125%、150%、200% 及回復字級，13 組原文保留，範圍可選，無水平溢出、裁切或字形相交。每個初始版寬都再次縮到 320、放到 1140 並回復，確認換行。測試頁的 sticky header 加入後可聚焦且沒有被工具列遮住，鍵盤 Enter 與觸控皆觸發原連結。替換與還原後無原文變更，草稿保留。這項測試沒有覆蓋所有網站的固定頁首或字型。','',
'最後欄是同一合成頁加固定轉接延遲的 DOM 觀察，含啟動、載入和排程波動，未做等負載連續多輪。未控制不同時段的負載，不能宣稱效能無退步。此候選僅有排版收益，不列入正式速度或正式交付的三項比較。保留單獨差異供合併前挑選。']
name='extension/reader/content.js'
a=(w/'web-candidate9'/name).read_text()
b=(w/'layout-dev/spacing'/name).read_text()
patch=Path('修訂/增量/直連候選-工具列和短句.patch')
patch.write_text('diff --git a/'+name+' b/'+name+'\n'+''.join(difflib.unified_diff(a.splitlines(True),b.splitlines(True),fromfile='a/'+name,tofile='b/'+name)))
for root in [w/'web-candidate9',w/'quality-dev']:
 subprocess.run(['git','-C',str(root),'apply','--check',str(patch.absolute())],check=True)
(v/'工具列和短句回放.md').write_text('\n'.join(doc)+'\n')
print('\n'.join(doc[8:12]))
