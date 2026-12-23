"""Create a local no-network comparison viewer, using only sealed evidence."""
import csv,html as H
from lab import R,C
def lines(name,base=R):
 with (base/(name+'.tsv')).open()as f:return list(csv.reader(f,delimiter='\t'))[1:]
def h(s):return H.escape(str(s))
def badge(ok):return '<span class="'+('good' if ok else 'bad')+'">'+('通過' if ok else '未通過')+'</span>'
def make(second=False):
 layout=(C/'viewer.html').read_text()
 post=R/'詞界後測/獨立盲測'
 folder=post if second else R
 blind=lines('得分'if second else '盲評總分',folder);med=lines('正式中位數');data=lines('逐句對照',folder)
 names=['第六輪','兩端詞界修正','Sakutto 1.15.2']if second else ['第五輪','第六輪','Sakutto 1.15.2']
 if second:
  layout=layout.replace('網站翻譯研究 · 第六輪','網站翻譯研究 · 詞界後測').replace('網站翻譯　/　第六輪','網站翻譯　/　獨立後測').replace('從第一段到整篇譯完','人名敬稱與一般名詞')
  layout=layout.replace('比較第五輪、第六輪研究版與正式 Sakutto 1.15.2。','比較第六輪、兩端詞界修正與 Sakutto 1.15.2。')
  changed=sum(1 for x in data if x[6]!=x[10])
  layout=layout[:layout.index('<div class="verdict">')]+f"""<div class="verdict"><strong>第二批 36 段獨立盲評</strong>
<p>兩端修正後有 {changed} 段譯文不同。日文題組特別涵蓋普通名詞與真實敬稱。兩次盲評的題目不同，分數分開看。</p>
<p><a href="#read">逐段核對</a>　<a href="../../離線查閱.html">回到主試驗</a></p></div>
<div class="subhead"><h2>語意與自然度</h2><p>每種語言各有 18 段、36 個語意要點，另評自然度。這組沒有測速。</p></div>
<div class="grid"><!--PANELS--></div>
"""+layout[layout.index('<div class="subhead" id="read">'):]
  layout=layout.replace('與第五輪譯文不同','修正前後譯文不同').replace('第六輪有失分','修正後有失分')
 elif (post/'得分.tsv').exists():
  layout=layout.replace('給分</a></p>','給分</a>　<a href="詞界後測/獨立盲測/離線查閱.html">另看詞界後測</a></p>')
 def sheet(label,metrics,scope='time'):
  out='<section class="sheet"><h2>'+label+'</h2>'
  for name,vals,limit in metrics:
   out+='<div class="metric"><h3>'+h(name)+'</h3>'
   for i,(brand,val)in enumerate(zip(names,vals)):
    if val=='':continue
    width=100*float(val)/limit
    n=str(int(float(val))) if float(val).is_integer()else val
    out+=f'<div class="track t{i}"><span>{brand}</span><div class="rail"><div style="width:{width:.3f}%"></div></div><b>'+h(n)+(f'/{limit}' if scope=='score'else ' ms')+'</b></div>'
   out+='</div>'
  return out+'</section>'
 panels=[]
 for code,name in [('en','英文'),('ja','日文')]:
  subset=[r for r in blind if r[0]==code]
  panels.append(sheet(name+'盲測',[(caption,[next(r[i] for r in subset if r[1]==n) for n in names],limit)for i,caption,limit in [(2,'語意要點',36),(3,'自然度',18)]],'score'))
 values={r[0]:r[1:4]for r in med}
 for lang in ['英文','日文']:
  block=[]
  for kind in ['首段','首屏','後續','全文']:
   vals=values[lang+kind]
   block.append((kind,vals,max(1,max(float(x)for x in vals))*1.04))
  panels.append(sheet(lang+'暖機',block))
 for title,nameset in [('啟動與長頁',['冷頁首段','長頁首屏','長頁全文']),('互動延遲',['快取','選取','忙碌選取'])]:
  panels.append(sheet(title,[(kind,values[kind],max(1,max(map(float,values[kind])))*1.04) for kind in nameset]))
 if second:panels=panels[:2]
 entries=[]
 for row in data:
  idx,lang,title,original,point1,point2=row[:6]
  n=int(idx)
  a,b,c=[row[6+4*i:10+4*i]for i in range(3)]
  flags='all '+lang
  if a[0]!=b[0]:flags+=' changed'
  if b[1:]!=c[1:]:flags+=' differences'
  if '0' in b[1:]:flags+=' misses'
  caption='英文' if lang=='en' else '日文'
  cards=''
  for i,(tx,p,q,u)in enumerate([a,b,c]):
   cards+=f'<div class="line t{i}"><span class="engine">{names[i]}</span><div class="translation">{h(tx)}</div><div class="score">要點一 {badge(p=="1")}　要點二 {badge(q=="1")}　自然 {badge(u=="1")}</div></div>'
  entries.append(f'<article data-flags="{flags}"><div class="label">{n:02d} · {caption}　<span lang="{lang}">{h(title)}</span></div><h3 lang="{lang}">{h(original)}</h3><ol><li>{h(point1)}</li><li>{h(point2)}</li></ol>{cards}<p class="note">{h(row[-1])}</p></article>')
 text=layout.replace('<!--PANELS-->',''.join(panels)).replace('<!--ROWS-->',''.join(entries))
 (folder/'離線查閱.html').write_text(text)
if __name__=='__main__':
 make()
 if (R/'詞界後測/獨立盲測/得分.tsv').exists():make(True)
