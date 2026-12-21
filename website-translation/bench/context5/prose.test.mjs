import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {pathToFileURL} from 'node:url'
await import(pathToFileURL(process.env.W+'/study5/choice/extension/reader/text-tools.js'))
const {refersBack,fluentProse,articleHeading}=globalThis.VocaLumeReaderText
test('narrow Japanese reference candidates',()=>{
 for(const text of ['これは布です。','その模索は続く。','この畑は狭い。','それを屋根の上に置く。','これらは小さくて軽い。'])assert.equal(refersBack(text),true)
 for(const text of ['その模様は青い。','それに間に合わない。','翌朝も川で泳いだ。','その後で駅に行く。','その布は昨日まで無かった。','それは彼の「鍵」です。','その方は鈴川さんです。'])assert.equal(refersBack(text),false)
})
test('plain function words only, no changes to repeated nouns, names, quotes or other languages',()=>{
 const sample='We can keep the spare part.'
 for(const [a,b]of [['我們可以可以保留備用零件。','我們可以保留備用零件。'],['仍然依然保留。','仍然保留。'],['但是但是先別開啟。','但是先別開啟。'],['可以能夠申請。','可以申請。'],['由於因為下雪。','因為下雪。']]){
  assert.equal(fluentProse(a,sample,'en-zh'),b)
  for(const [s,d]of [[sample,'en-ja'],[sample,'en-zh-Hans'],['これは田島さんの物だ。','ja-zh'],['They can can fruit.','en-zh'],['He said "yes".','en-zh']])assert.equal(fluentProse(a,s,d),a)
 }
 for(const s of ['一點點小雨。','他在網路上上傳檔案。','外婆說我慢慢走。','可以，可以再來。','「可以可以」是原話。','現在可以可以。','年年出門，天天見面。','會員應該可以領取兩份。','這是可可粉。'])assert.equal(fluentProse(s,sample,'en-zh'),s)
})
test('Japanese prior sentence cannot contain an identity or protected data',()=>{
 Object.assign(globalThis,{innerWidth:790,innerHeight:600,window:{},location:new URL('https://example.org/book'),document:{documentElement:{lang:'ja'}},getComputedStyle:()=>({clipPath:'none',webkitLineClamp:'none',fontSize:'16px'})});window.top=window
 for(const text of ['見たことのない道具がありました。','鍵は裏に置きました。','森田さんが来た。','私の住所を調べた。','番号はここだ。']){
  const firstChild={nodeType:3,nodeValue:text}
  const p={matches:()=>true,closest:()=>null,checkVisibility:()=>true,isConnected:true,childNodes:[firstChild],firstChild,getBoundingClientRect:()=>({left:1,top:1,right:644,bottom:40,width:643,height:39})}
  const owner={...p,previousElementSibling:p,parentElement:{querySelector:()=>null}}
  assert.equal(articleHeading(owner,new Map([[p,{source:text}]]),'ja-zh'),text.startsWith('見た')?text:'')
 }
})
