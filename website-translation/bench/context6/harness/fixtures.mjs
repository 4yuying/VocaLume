import {readFileSync} from 'node:fs'
const header=lang=>`<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name=viewport content="width=device-width,initial-scale=1"><style>
*{box-sizing:border-box}body{font:17px/1.52 system-ui;color:#172d42;background:white;margin:0 auto;max-width:1050px;padding:14px}h1{line-height:1.2;font-size:1.65em}h2{font-size:1.12em}
header,footer{color:#365879;border-bottom:1px solid #ccd6dc;padding:6px 0}main{max-width:760px}aside{float:right;width:22%;color:#165247}p{margin:14px 0}
table{border-collapse:collapse;width:100%;table-layout:fixed}th,td{border:1px solid #ddd;padding:6px}
figure{margin:12px 0;color:#435773}.cards{display:grid;grid-template-columns:1fr 1fr;gap:10px}.cards article{min-width:0;border:1px solid #d7e4e4;border-radius:8px;padding:8px}.cards p{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;height:52px}
textarea{width:100%;font:inherit}a{color:#0766ad}li{padding:4px 0}@media(max-width:780px){aside{float:none;width:auto}body{font-size:16px}}
</style><body>`
const p=(t,i)=>`<p data-k="p${i}" data-bench="prose">${t}</p>`
const page=(lang,lines)=>header(lang)+'<main>'+lines.map(p).join('')+'</main>'
export const docs={
 cold:page('ja',['市立図書館は今週の金曜日まで休館します。土曜日の午前九時から通常どおり開館します。','返却期限は自動的に延長されます。']),
 en:header('en')+`<header><a data-k="nav" href="#news">Local news</a></header><aside><p data-k="aside">More transport stories</p></aside><main id="news"><h1 data-k="title">Weekend timetable changes</h1>`+[
 'The north entrance will remain closed until Friday. Trains will not stop here tonight.',
 'The first train leaves at 7:30 tomorrow morning.',
 'Passengers may use the east gate at no extra cost.',
 'A free bus runs between the station and the museum every fifteen minutes.',
 'Staff will be available to help visitors with heavy bags.',
 'The new timetable does not affect the airport express.'].map(p).join('')+'</main>',
 ja:page('ja',['強い風が予想されるため、明日の午前中はすべての船が欠航します。午後の運航については正午にお知らせします。','予約をキャンセルしても手数料はかかりません。','山本さんはまだ港に着いていません。','帰りのバスは駅の南口から出ます。','予約番号を係員にお見せください。','小学生以下は無料です。']),
 layout:header('en')+`<header><a href="#hall" data-k="nav">Visitor guide</a></header><aside><p data-k="aside">Opening hours</p></aside><main><h1 data-k="title">A night at the museum</h1><p data-bench="prose" data-k="link">Read the <a href="#hall">visitor rules</a> before you <strong>book a ticket</strong>.</p>
 <section class="cards"><article><h2 data-k="card1">South hall</h2><p data-k="c1">Doors open at eight.</p></article><article><h2 data-k="card2">East wing</h2><p data-k="c2">Please wait outside.</p></article></section>
 <table><tr><th data-k="th">Admission</th><td data-k="td">Children pay half price.</td></tr></table>
 <figure><figcaption data-k="fig">A view of the central garden.</figcaption></figure>
 <section role="log"><div data-k="chat"><span>Can we bring water?</span></div></section><article><p data-k="comment">I visited last year.</p></article><textarea>Do not edit my draft.</textarea></main>`,
 busy:page('en',['Tonight the committee will discuss the cost of expanding the bicycle network. The proposed route would connect three schools and a public library to the city centre.','Construction is expected to begin in April.','The current plan includes a new footbridge.','The full report is available online.']),
 spa:page('ja',['受付はまだ始まっていません。']),
 long:readFileSync('upstream/bench/pages/long-article.html','utf8'),
 list:header('ja')+'<main><ol>'+Array.from({length:58},(_,i)=>`<li data-k="i${i}">第${i+1}回の講演は${9+i%10}時に始まります。</li>`).join('')+'</ol></main>',
 select:header('en')+'<main style="padding-top:46vh"><p id="sel">Keep this. <em>The last ferry leaves before sunset.</em> Keep that.</p></main>',
}
export {page,header}
