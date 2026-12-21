"""Inspect the original, bilingual and replacement layout by row and column."""
from pathlib import Path
from itertools import combinations
import json, os
os.chdir(Path(__file__).resolve().parents[1])
out=['# 版面逐項座標複核','','座標以 CSS px 表示，矩形四捨五入容許相鄰表格邊框共用 1 px。使用相同 13 個元素，在 390、1140 px 檢查雙語與替換。比較同頁兩兩矩形是否重疊、主欄閱讀順序、側欄、卡片及表格左右位置。卡片的欄寬和左界與原文比較，允許雙語增加段落高度。下移距離採最後一則留言左上角相對於原文的位置。','','|紀錄|寬度|模式|雙語區塊|導覽下移|留言下移|雙卡左界|卡片內文寬|裁切邊界警示|','|---|---:|---|---:|---:|---:|---|---:|---|']
original={}
for id in ['S3','V3','S6','V6']:
 d=json.load(open('validation/'+id+'.json'))
 layouts=[p for p in d['pages'] if p['name']=='layout']
 assert len(layouts)==2
 for p in layouts:
  width,view,draft=p['overflow']
  assert not p['diff'] and width==view and draft=='Do not edit my draft.'
  both,replace=p['rows'],p['replaced']
  if p['state'].get('display')=='replace':both,replace=replace,both
  for label,rows in [('雙語',both),('替換',replace)]:
   assert len(rows)==len({r['k'] for r in rows})==13
   orig=[(r['k'],r['orig'],r['initial']) for r in rows]
   assert orig==original.setdefault(width,orig)
   el={r['k']:r['box'] for r in rows}
   y=lambda k:el[k][1]
   x=lambda k:el[k][0]
   dy=lambda k:y(k)-next(r['initial'][1] for r in rows if r['k']==k)
   order=['nav','title','link','card1','c1','th','fig','chat','comment']
   assert all(y(a)<y(b) for a,b in zip(order,order[1:]))
   if width<780:assert y('nav')<y('aside')<y('title')
   else:assert x('aside')>=x('title')+el['title'][2]
   for left,right in [('card1','card2'),('c1','c2'),('th','td')]:
    assert x(left)<x(right) and y(left)==y(right)
   for a,b in combinations(rows,2):
    ax,ay,aw,ah=a['box'];bx,by,bw,bh=b['box']
    assert min(ax+aw,bx+bw)-max(ax,bx)<=1 or min(ay+ah,by+bh)-max(ay,by)<=1
   for r in rows:
    assert r['value'] and r['orig']!=r['value'] and r['lines']<=1
    if r['lines']:assert r['source']==r['orig'] and 0<=r['gap']<=24
    if r['k'] in ['card1','card2','c1','c2','th','td']:assert r['box'][::2]==r['initial'][::2]
   if label=='替換':
    assert not any(r['lines'] for r in rows)
    links=dict(next(r['links'] for r in rows if r['k']=='link'))
    assert '規則' in links['#hall'] and '票' in links[None]
   clipped=[r['k'] for r in rows if r['clipped']]
   if id.startswith('V'):assert not clipped
   out.append('| '+' | '.join(map(str,[id,width,label,sum(r['lines'] for r in rows),dy('nav'),dy('comment'),f"{x('c1')}、{x('c2')}",el['c1'][2], '、'.join(clipped) or '無']))+' |')
out+=['','每套擴充在第 3、6 輪各有 4 份版面狀態，兩套合計 16 份，每份 78 組矩形均無額外重疊。這些是完稿時的元素邊界，不足以保證每個頁面在載入過程中均無跳動。雙語並列保留較多原文也會占用更多垂直空間。VocaLume 窄版雙語的最後一則留言比 Sakutto 低 193 px，桌面低 195 px。若重視每屏資訊密度，替換模式兩邊窄版下移相同，桌面 VocaLume 多 16 px。','']
Path('validation/版面複核.md').write_text('\n'.join(out))
