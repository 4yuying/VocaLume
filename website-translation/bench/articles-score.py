"""Validate the already frozen blind packet before remapping the reviewer's scores."""
import csv,json,os,subprocess
from pathlib import Path
os.chdir(Path(__file__).resolve().parents[1])
v=Path('validation')
a=v/'articles'
for file in ['articles-before','文章匿名表雜湊','articles-scored','articles-key']:
 subprocess.run(['shasum','-a','256','-c',str(v/(file+'.txt'))],check=True)
read=lambda n:json.loads((a/(n+'.json')).read_text())
books=json.loads(Path('bench/articles.json').read_text())
scores,key,titles=map(read,('score','key','titles'))
names={'vl':'VocaLume','sak':'Sakutto'}
outputs={n:read(n)for n in names}
assert outputs['vl']['ua']==outputs['sak']['ua']
assert outputs['sak']['backend']['backend']=='webgpu' and not outputs['sak']['backend']['gpuFallback']
assert 'org.jtl.companion'in outputs['vl']['native']['started'] and not outputs['vl']['requests']
assert any('decoder=direct'in m and 'paired-capable'in m for t,m in outputs['vl']['phases'])
lines=list(csv.reader(open(v/'文章盲測.tsv'),delimiter='\t'))
assert lines.pop(0)==['id','source','①','②'] and len(lines)==len(key)==len(scores)==16
raw=[['id','source','要點一','要點二','①歸屬','VocaLume','語意','自然','Sakutto','語意','自然','評註（①②依匿名表）']]
values=[]
for i,(line,score)in enumerate(zip(lines,scores),1):
 idx=(i-1)//8
 n=(i-1)%8
 assert score['id']==i and line[:2]==[str(i),books[idx]['paras'][n]]
 order=key[str(i)]
 assert sorted(order)==sorted(names)
 row=[*line[:2],*score['check'],names[order[0]]]
 mapped={}
 for name in names:
  pos=order.index(name)
  page=outputs[name]['pages'][idx]
  assert page['name']=='blind-'+books[idx]['lang'] and not page['diff']
  r=page['rows'][n+1]
  assert r['source']==r['orig']==line[1] and r['k']==str(i) and (r['value'] or '（無譯文）')==line[pos+2]
  s=score['score'][pos];natural=score['natural'][pos]
  assert s in ['00','01','10','11'] and natural in [0,1]
  mapped[name]=(s.count('1'),int(s=='11'),natural)
  row.extend([line[pos+2],s,str(natural)])
 values.append(mapped)
 raw.append(row+[score['remark']])
with open(v/'文章解盲.tsv','w',newline='')as f:csv.writer(f,delimiter='\t',lineterminator='\n').writerows(raw)
doc=['# 兩篇未見文章的單盲評閱','','[原始兩文](../bench/articles.json) · [匿名逐列](文章盲測.tsv) · [原評分](articles/score.json) · [隨機鍵](articles/key.json) · [解盲全表](文章解盲.tsv) · [VocaLume 紀錄](articles/vl.json) · [Sakutto 紀錄](articles/sak.json) · [版本核對](articles/verified)','','產品版本凍結後才使用的手寫文章，各有一個標題及八段正文。逐行獨立隨機分欄，連相同輸出也保留兩份。單一 AI 評閱者先讀匿名表，每段兩個指定語意點，各 1 分，兩點皆正確才計一段全通過。自然度按整段繁中是否可直接閱讀另計 1 分。錯數字仍可通順，通順不抵銷錯譯。未因歸屬而修改評分。兩篇共享上下文，樣本小，並非獨立抽樣的整體準確率或多人評比。','','|語言|工具|語意|兩項皆過|自然度|','|---|---|---:|---:|---:|']
for language,group in [('英→繁中',values[:8]),('日→繁中',values[8:]),('合計',values)]:
 for name in names:
  n=len(group)
  x,y,z=map(sum,zip(*(row[name]for row in group)))
  doc.append(f'|{language}|{names[name]}|{x}/{2*n}|{y}/{n}|{z}/{n}|')
print('\n'.join(doc[-6:]))
doc+=['','差距出現在第 4、5、15 段。VocaLume 把無借書證的條件接到小說、漏掉每天下午四點，並把搬家前一週拍攝說成一週前搬家時。兩邊都誤解最後一班渡輪、延長開放至九點、發現相機的翌日與相框。完整備註依原匿名欄位列在下方。','','## 標題與頁面時間','','兩邊皆以隔離設定檔、空白個人詞庫逐篇翻譯，沒有預先快取測試文章。先英文、再日文，程式和模型在第二篇已啟動。同機有直播測試，僅保存各一次的觀察，未併入速度判定。標題不納入正文分數。','','|語言|工具|原標題|譯文|完成標題 ms|全頁 ms|完稿含標題|','|---|---|---|---|---:|---:|---:|']
for lang,name,title,tr,ms,m in titles:
 p=outputs[name]['pages'][int(lang=='ja')]
 assert p['metrics']==m and p['rows'][0]['value']==tr and p['rows'][0]['orig']==title
 doc.append(f"|{lang}|{names[name]}|{title}|{tr}|{ms}|{m['full']}|{m['coverage']}/{m['total']}|")
doc+=['','## 解盲全表','','語意欄左、右各代表一個要點。① 歸屬依原匿名表，備註中的①和②也保留原序。','', '|'+ '|'.join(raw[0])+'|','|'+'---|'*len(raw[0])]
doc.extend('|'+'|'.join(row)+'|'for row in raw[1:])
(v/'文章盲測結果.md').write_text('\n'.join(doc)+'\n')
