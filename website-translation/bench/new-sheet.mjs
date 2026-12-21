import {fresh} from './fresh.mjs'
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const read=k=>JSON.parse(readFileSync('validation/'+k+'-across.json'))
const a=read('S'),b=read('V')
const lines=['# 補充新題逐句核對','','12 句手寫題於 21:44 保存雜湊，在圖說規則及還原修正完成後才執行，未據此調整程式。這一份核對可見引擎名稱。另有獨立評閱者預先設計的 28 句匿名評分，分開列報。','','|編號|原文|預先核對條件|Sakutto|VocaLume|','|---|---|---|---|---|']
for(const [lang,items]of Object.entries(fresh)){
 const rows=d=>d.pages.find(j=>j.name==='fresh-'+lang).rows
 for(const [i,[text,criteria]]of items.entries()){
  const s=rows(a)[i],v=rows(b)[i]
  assert.equal(s.orig,text);assert.equal(v.orig,text)
  lines.push('| '+[lang+(i+1),text,criteria,s.value||'無譯文',v.value||'無譯文'].join(' | ')+' |')
 }
}
lines.push('', '## 已知來源的 AI 逐句判讀','',
 '兩套各為 11/12，英文 5/6、日文 6/6。僅 en1 兩邊都未明示時刻不變。「但維持原樣」指涉不清。其餘各句就表內條件計分，不將下列措辭問題併入主要條件。','',
 '- en2 的哥哥比原文多出年齡推定，兩邊相同。en3 的 Sakutto 添加「信」，前一句的信件不代表下一段的 copy 一定是信件。en4–6 的先後、問答與訂貨差異清楚。','- ja1 保留雙重否定。ja2 的荷物可指行李或包裹，兩邊送達時間均符合。ja3 的 Sakutto 推定高橋為男性，VocaLume 留下さん和多餘空白。ja4 的 VocaLume 英數間距緊，金額和另收運費正確。ja5–6 的時間和方向均清楚。')
writeFileSync('validation/補充新題.md',lines.join('\n')+'\n')
