import assert from 'node:assert/strict'
import test from 'node:test'
import {pathToFileURL} from 'node:url'
const path=process.env.W+'/study-context/study/extension/'
await import(pathToFileURL(path+'reader/text-tools.js'))
const {installReaderTools}=await import(pathToFileURL(path+'reader-background.mjs'))
const {articleHeading,previousExcerpt}=globalThis.VocaLumeReaderText
const en=x=>previousExcerpt(x,'en-zh')
const ja=x=>previousExcerpt(x,'ja-zh')
const intro='Until this month we had always packed our bags as soon as the first bell rang and left the room. '
const introJa='会場の入口で声をかけたのは、以前同じ会社で働いていた友人の一人だった。お互いに仕事が忙しかったので、今年は一度も会えなかった。'
test('complete last sentences stay intact; short context is unchanged',()=>{
 assert.equal(en(intro+'Nothing was missing.'),'Nothing was missing.')
 assert.equal(en(intro.trim()),intro.trim())
 assert.equal(en('A very short visit. We took the bus.'),'A very short visit. We took the bus.')
 assert.equal(ja(introJa+'もうすぐ春が来ます。'),'もうすぐ春が来ます。')
 assert.equal(ja('小さな庭がある。梅の木もある。'),'小さな庭がある。梅の木もある。')
})
test('no truncation, identifiers, markup, cross-language, or incomplete candidates',()=>{
 for (const t of [intro+'Partial tail',intro+'Can you ask Dr. Brown for directions?',intro+'Read ftp://server.local now.',intro+'User@example.org.',intro+'Today is May 22.',intro+'See the <button>.',intro+'The '+ 'large '.repeat(27)+'room.',intro+'The room was left to Dr.',intro+'部屋に入る。']) assert.equal(en(t),'',t)
 for(const t of [introJa+'明日は晴れ',introJa+'これは'+'もう'.repeat(30)+'終わりです。',introJa+'パスワードの変更。',introJa+'Tomorrow will be sunny.'])assert.equal(ja(t),'')
 assert.equal(previousExcerpt('We were on holiday.','en-ja'),'')
})
test('reader checks visible, same original snapshot, unedited and adjacent',()=>{
 Object.assign(globalThis,{innerWidth:910,innerHeight:600,location:new URL('https://example.org/articles'),document:{documentElement:{lang:'en'}},window:{},getComputedStyle:()=>({clipPath:'none',webkitLineClamp:'none',overflowY:'visible',fontSize:'15px'})})
 window.top=window
 const text='We are leaving for the mountains.'
 const node={nodeType:3,nodeValue:text}
 const common={isConnected:true,matches:()=>true,checkVisibility:()=>true,closest:()=>null}
 const prev={...common,firstChild:node,childNodes:[node],getBoundingClientRect:()=>({top:2,bottom:80,left:1,right:200,height:78,width:199})}
 const owner={...common,parentElement:{querySelector:()=>null},previousElementSibling:prev}
 const read=()=>articleHeading(owner,new Map([[prev,{source:text}]]),'en-zh')
 assert.equal(read(),text)
 for(const [obj,k,v] of [[prev,'isConnected',false],[prev,'checkVisibility',()=>false],[prev,'closest',()=>true],[prev,'childNodes',[node,{nodeType:3}]],[node,'nodeValue','Changed.'],[owner,'previousElementSibling',null],[owner.parentElement,'querySelector',()=>true],[prev,'getBoundingClientRect',()=>({top:-90})],[window,'top',{}],[location,'search','?secret']]) {
  const save=obj[k];obj[k]=v;assert.equal(read(),'',k);obj[k]=save
 }
})
test('Japanese is limited to reading with matching source, no user terms and a real document',async()=>{
 let listener;const calls=[];const inert={addListener(){}}
 installReaderTools({chrome:{contextMenus:{onClicked:inert},storage:{onChanged:inert},runtime:{id:'test',onMessage:{addListener:f=>listener=f}}},translate:async(...args)=>{calls.push(args);return '結果'}})
 const title='新しい道具が届きました。'
 for (const patch of [{},{priority:true},{glossary:[{source:'道具',target:'工具'}]},{direction:'en-zh'},{pageRun:undefined},{pageHeading:'未完成の文'}]) {
  await new Promise(reply=>listener({type:'reader-translate',text:'道具を使ってみましょう。',direction:'ja-zh',pageRun:2,pageHeading:title,...patch},{id:'test',documentId:'doc'},reply))
 }
 assert.deepEqual(calls.map(args=>args[7]),[title,undefined,undefined,undefined,undefined,undefined])
})
