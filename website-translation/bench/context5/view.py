"""Render a local, dependency-free comparison sheet from sealed observations."""
from stats import *
from html import escape as e
def readrows(name):
 with (R/name).open()as f:return list(csv.reader(f,delimiter='\t'))[1:]
names=('語境三','主候選','語境四','Sakutto')
h=['''<!doctype html><html lang="zh-Hant-TW"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline';script-src 'unsafe-inline'"><title>VocaLume 4.7.1｜網頁翻譯實測</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#f3f6fa;color:#132743;font:16px/1.7 system-ui,sans-serif}main{max-width:1050px;margin:auto;padding:32px 18px 72px}header{background:#142844;color:#fff;padding:27px;border-radius:18px}header b{color:#8fe7da;letter-spacing:.1em}h1,h2,p{margin:.5em 0}h1{font-size:clamp(24px,4vw,35px)}h2{margin-top:1.4em;font-size:22px}small,summary{font-size:14px;color:#465d79}section,article{background:#fff;padding:20px;border-radius:14px;margin:14px 0}article{break-inside:avoid}summary{cursor:pointer}table{width:100%;border-collapse:collapse;text-align:right;font-variant-numeric:tabular-nums}td,th{padding:8px;border-bottom:1px solid #dee5ed}th:first-child{text-align:left}select{max-width:100%}.score span{overflow-wrap:anywhere}tr.em{background:#e0f6f1}button,select{font:inherit;color:inherit;border:1px solid #afbfce;border-radius:10px;background:#fff;padding:5px 10px;margin:3px}select:focus,button:focus,summary:focus{outline:3px solid #007373}.panels,.twocol{display:grid;grid-template-columns:1fr 1fr;gap:14px}.panels section{padding:14px}.answer{background:#f6f8fb;padding:14px;border-radius:10px}.answer:nth-child(2){background:#edf9f7}.answer b{display:block}.answer span{font-size:14px;color:#374d64}.tag{color:#00665c;font-weight:700}.bar{display:flex;align-items:center;height:18px;overflow:hidden;border-radius:4px;margin:4px 0 15px}.first{background:#1a637d}.tail{background:#75cfbc}.bar i{height:100%}label{white-space:nowrap}summary{padding:8px 0}tr:last-child td,tr:last-child th{border-bottom:0}h3{font-size:17px;margin:0 0 10px;line-height:1.6}article ol{margin:7px 0 15px;padding-left:22px}nav{position:sticky;top:0;background:#f3f6fa;padding:8px 0;z-index:1}small a{color:inherit}.score{display:flex;justify-content:space-between;flex-wrap:wrap;gap:4px}.scroll{overflow:auto}sub{vertical-align:baseline;font-size:13px}@media(max-width:740px){.panels,.twocol{grid-template-columns:1fr}.panels{gap:0}article,section,header{padding:14px}th,td{padding:4px;font-size:14px}nav{position:static}}@media print{nav,button{display:none}section{break-inside:avoid}}
</style>
<main><header><b>VocaLume　/　4.7.1</b><h1>網站翻譯實測</h1><p>本機研究版與 Sakutto 1.15.2　·　台灣繁中</p>未整合。英文語意多一點，日文少兩點，首段後的等待仍有差距。建置 10 維持原樣。</header>
<h2>同一段文章，四份譯文</h2><p>四篇合成新文章，同一位 AI 出題後依匿名順序評閱。每段有兩個預定語意要點，自然度另計。主候選「語境五」沿用英文前文、日文短段雙路、首段提前派送及 F16。這次停用附加標題，少數日文回指可用前文，調整重算方式及相鄰重複虛詞。</p><div class="panels">''']
for lang in ('英文','日文'):
 h.append(f'<section><strong>{lang} → 繁中</strong><table><tr><th>版本</th><th>語意</th><th>兩項</th><th>自然</th></tr>')
 for i,row in enumerate(x for x in readrows('分數.tsv')if x[0]==lang):
  h.append('<tr class="'+('em' if i==1 else '')+'"><th>'+names[i]+'</th>'+''.join(f'<td>{row[j]}/{row[3 if j==2 else 6]}</td>'for j in (2,4,5))+'</tr>')
 h.append('</table></section>')
h.append('</div>')
timed=(R/'交錯中位數.tsv').exists()
if timed:
 h.append('''<h2>從發出命令到全頁</h2><section><label>輪次 <select id="round"><option value="primary">原三輪</option><option value="quiet">低負載三輪</option></select></label>　<label>頁面 <select id="metric">''')
 ms=readrows('交錯中位數.tsv')
 for name in dict.fromkeys(x[0]for x in ms):
  h.append(f'<option {"selected" if name=="日文"else ""}>{name}</option>')
 h.append('''</select></label><p><span style="color:#1a637d">■</span> 等待首個完整正文　<span style="color:#319980">■</span> 其後至全頁完成</p>
 <div id="bars"></div><div class="scroll"><table><thead><tr><th>各欄中位</th><th>首段</th><th>首屏</th><th>整頁</th><th>首段後</th></tr></thead><tbody id="summary"></tbody></table></div><p id="reason" aria-live="polite"></p><small>單位為毫秒。每組三次，圖形選用整頁時間居中的那一趟，保留同一趟內的先後關係。各欄中位可能來自不同趟，不能直接相加。可展開逐輪時間。首屏含可見標題，第一段只計正文。小頁重譯沿用同頁快取。各組的負載紀錄與限制請見報告。</small>
 <details><summary>逐輪核對首段、首屏與整頁</summary><div class="scroll"><table><thead><tr><th>版本</th><th>輪</th><th>首段</th><th>首屏</th><th>整頁</th><th>首段後</th><th>覆蓋</th></tr></thead><tbody id="measure"></tbody></table></div></details></section>''')
h.append('''<h2>核對原文、判準和譯文</h2>
<nav><label>文章 <select id="topic"><option value="">全部</option><option>天文台</option><option>植物染</option><option>泳池</option><option>修船</option></select></label>
<label>篩選 <select id="kind"><option value="all">全部</option><option value="dispute">語意評分有別</option><option value="loss">四版都未全對</option><option value="change">較語境四自然</option><option value="worse">較語境四生硬</option><option value="title">主候選使用前文</option><option value="versus">與 Sakutto 語意得分不同</option></select></label>　<span id="count" aria-live="polite"></span></nav>''')
hits={(x[0],x[2]):x[3] for x in readrows('前文送達.tsv')}
for j,r in enumerate(readrows('逐段解盲.tsv')):
 topic=['天文台','植物染','泳池','修船'][j//9]
 flags=['all']
 if len(set(r[9:13]))>1:flags.append('dispute')
 if '11' not in r[9:13]:flags.append('loss')
 if r[14]>r[15]:flags.append('change')
 if r[14]<r[15]:flags.append('worse')
 if hits.get(('語境五',r[0]),''):flags.append('title')
 if r[10].count('1')!=r[12].count('1'):flags.append('versus')
 h.append(f'<article data-topic="{topic}" data-flags="{" ".join(flags)}"><span class="tag">{r[0]} / {topic}</span><h3 lang="{"en" if j<18 else "ja"}">{e(r[1])}</h3><ol><li>{e(r[2])}</li><li>{e(r[3])}</li></ol><div class="twocol">')
 for i,tag in enumerate(['語境三','語境五','語境四','Sakutto']):
  val=hits.get((tag,r[0]),None)
  context={'topic-last':'標題與前一末句','topic-whole':'標題與前一整段','whole':'前一整段','last':'前一末句','':'無前文',None:'未量內部'}[val]
  pts='、'.join(str(k+1)for k,x in enumerate(r[9+i])if x=='1')or '無'
  rank='①②③④'[r[4].index('vbas'[i])]
  h.append(f'<div class="answer"><b>{rank} {names[i]}</b><span>通過要點 {pts}　·　{"可直讀" if r[13+i]=="1"else "需潤飾"}　·　{context}</span><p>{e(r[5+i])}</p></div>')
 h.append('</div><details><summary>查看當時盲評記錄</summary>'+e(r[17])+'</details></article>')
rows=[[r[2].replace('語境五','主候選'),r[3],int(r[0]),*map(int,r[5:11])]for r in readrows('交錯明細.tsv')] if timed else []
low=[[r[0].replace('語境五','主候選'),r[1],'補',*map(int,r[3:9])]for r in readrows('補測明細.tsv')]if timed else []
h.append('<script>const ms='+json.dumps(rows,ensure_ascii=False)+';const low='+json.dumps(low,ensure_ascii=False)+';')
h.append('''
const el=id=>document.getElementById(id);
function draw(){
 const quiet=el('round').value==='quiet';
 const set=(quiet ? ms.filter(r=>r[2]!==3).concat(low) : ms).filter(r=>r[1]===el('metric').value);
 el('reason').textContent=quiet?'原第一、二輪和第三輪補測均未取樣到記憶體警告或其他推論。':'語境四第三輪出現記憶體警告。慢例照列。另有一次 Sakutto 在讀取設定前中斷，沒有產生網頁時間。';
 const mid=['語境四','主候選','Sakutto'].map(x=>set.filter(r=>r[0]===x).sort((a,b)=>a[5]-b[5])[1]);
 const max=Math.max(...mid.map(r=>r[5]));
 el('bars').innerHTML=mid.map(r=>'<div class="score"><b>'+r[0]+' · '+(r[2]==='補'?'補測':'第 '+r[2]+' 趟')+'</b><span>'+r[3]+' ＋ '+r[6]+' ＝ '+r[5]+' ms</span></div><div class="bar"><i class="first" style="width:'+r[3]*100/max+'%"></i><i class="tail" style="width:'+r[6]*100/max+'%"></i></div>').join('');
 el('summary').innerHTML=mid.map(r=>'<tr><th>'+r[0]+'</th>'+[3,4,5,6].map(k=>'<td>'+set.filter(a=>a[0]===r[0]).map(a=>a[k]).sort((a,b)=>a-b)[1]+'</td>').join('')+'</tr>').join('');
 el('measure').innerHTML=set.map(r=>'<tr><th>'+r[0]+'</th>'+[...r.slice(2,7),r[7]+'/'+r[8]].map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('');
}
function filter(){
 let n=0;
 for(const a of document.querySelectorAll('article')){
 a.hidden=(el('topic').value!==''&&el('topic').value!==a.dataset.topic)||!a.dataset.flags.split(' ').includes(el('kind').value);
 if(!a.hidden)n++;
 }
 el('count').textContent=n+' 段';
}
el('topic').onchange=el('kind').onchange=filter;
if(ms.length){el('metric').onchange=el('round').onchange=draw;draw();}filter();
</script></main></html>''')
(R/'實測查閱.html').write_text(''.join(h),encoding='utf-8')
