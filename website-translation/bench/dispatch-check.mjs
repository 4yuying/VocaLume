// Offline contract checks. Real extension code, in-memory preferences and port.
// Simulated times count only the injected delay, never browser/model latency.
import fs from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const root=new URL('../直連候選/release/extension/',import.meta.url)
const source=path=>fs.readFileSync(new URL(path,root),'utf8')
const initial=source('background.js')
const candidate=execFileSync('python3',[fileURLToPath(new URL('dispatch-profile.py',import.meta.url)),'test'],{encoding:'utf8'})
const modules={}
for(const name of ['cloud-api','youtube-glossary','taiwan-chinese','translation-policy','recording-queue','stream-core','cue-cursor','youtube-cue','reader-background']){
 Object.assign(modules,await import(new URL(name+'.mjs',root)))
}
const flush=()=>new Promise(resolve=>setImmediate(resolve))
function harness(code,{delay=0,busy=0,hold=false,waitResponse=false,disabled=false,appOff=false}={}){
 let now=0,requests=0,settings=0,pause,release,connections=0
 const saved={speechMode:'desktop',writingQuality:'quality',writingStyle:'general',translationEnabled:!disabled}
 const changes=[],handlers=[],calls=[],pauses=[],replies=[]
 const event=list=>({addListener:fn=>list.push(fn)})
 const inert={addListener(){}}
 const chrome={
  storage:{onChanged:event(changes),local:{
   async get(keys){
    const result={...saved}
    if(Array.isArray(keys)&&keys.includes('writingStyle')){
     ++settings;now+=delay
     if(hold)await new Promise(resolve=>{pause=resolve;hold=false})
    }
    return result
   },set:async()=>{}
  }},
  runtime:{id:'offline',onMessage:event(handlers),getURL:p=>'chrome-extension://offline/'+p,sendMessage:async()=>({ok:true}),
   connectNative(){
    ++connections
    const handlers=[]
    return {onMessage:event(handlers),onDisconnect:inert,disconnect(){},postMessage(msg){
     calls.push({op:msg.op,at:now,fields:{...msg}})
     const result=msg.op==='translate'&&appOff?{ok:false,error:'TRANSLATION_DISABLED'}:msg.op==='translate'&&busy-->0?{ok:false,error:'Desktop queue is full'}:{ok:true,result:{text:'測試用的本機結果。'}}
     const answer=()=>handlers.forEach(fn=>fn({...result,id:msg.id}))
     if(waitResponse&&msg.op==='translate'){release=answer;waitResponse=false}
     else queueMicrotask(answer)
    }}
   }},
  tabs:{onRemoved:inert,sendMessage:async()=>{}},contextMenus:{onClicked:inert},offscreen:{hasDocument:async()=>true}
 }
 const globals={...modules,chrome,console,Date:class extends Date{static now(){return now}},URLSearchParams,AbortSignal,AbortController,
  setTimeout(fn,ms){if(ms<=500){pauses.push(ms);now+=ms;queueMicrotask(fn)}return {}},clearTimeout(){},
  fetch(){throw Error('Network is forbidden in this harness')}}
 const run=source('native-client.mjs').replace('export class NativeClient','class NativeClient')+'\n'+
  code.replace(/^import .*;\n/gm,'')+'\n;({powerReady,translate,localTranslation})'
 const bg=vm.runInNewContext(run,globals)
 const send=(m={})=>new Promise(resolve=>{
  const packet={type:'reader-translate',text:'The last train leaves the station at nine every night, including weekends.',direction:'en-zh',previewId:++requests,...m}
  assert.ok(handlers.some(fn=>fn(packet,{id:'offline',tab:{id:1},documentId:'offline'},result=>{replies.push(result);resolve(result)})===true))
 })
 const update=(name,value)=>{saved[name]=value;changes.forEach(fn=>fn({[name]:{newValue:value}},'local'))}
 return {bg,send,update,calls,pauses,replies,readCount:()=>settings,ports:()=>connections,resume:()=>pause(),answer:()=>release()}
}
for(const [tag,code,n]of [['frozen',initial,2],['optional',candidate,1]]){
 const h=harness(code,{delay:7})
 await h.bg.powerReady
 for(const text of ['The guide explains the new route and lists every stop along the way.', 'The route changes on weekends, but the evening train still serves every stop. '.repeat(4).trim()]){
  const before=h.readCount(),count=h.calls.length
  const reply=await h.send({text})
  assert.equal(reply.ok,true,reply.error)
  assert.equal(h.readCount()-before,n)
  assert.equal(h.calls.length-count,1)
  assert.equal(h.calls.at(-1).op,'translate')
  assert.equal(h.calls.at(-1).fields.text,text)
  assert.deepEqual(Object.keys(h.calls.at(-1).fields).sort(),['direction','id','liveCaption','op','quality','streamOutput','text','writingStyle'])
 }
 assert.equal(h.ports(),1)
 assert.equal(h.pauses.length,0)
 console.log(tag,'short + long: reads each',n,'first post at simulated',h.calls[0].at,'ms for 7 ms/read; status 0; timers 0')
 const j=harness(code)
 const msg={direction:'ja-zh',text:'明日は事務所で新しい資料を確認する予定です。',pageRun:1}
 assert.ok((await j.send(msg)).ok)
 assert.equal(j.calls[0].fields.quality,'quality')
 assert.equal(j.calls[0].fields.pageRun,'offline:1')
 assert.ok((await j.send(msg)).ok)
 assert.equal(j.calls.length,1)
 j.update('writingQuality','fast');j.update('writingStyle','polite')
 assert.ok((await j.send(msg)).ok)
 assert.equal(j.calls[1].fields.quality,'fast');assert.equal(j.calls[1].fields.writingStyle,'polite')
 const reads=j.readCount()
 assert.ok((await j.send({...msg,priority:true})).ok)
 assert.equal(j.calls[2].fields.interactive,true);assert.equal(j.readCount()-reads,2)
 assert.equal(j.calls[2].fields.pageRun,undefined)
 const k=harness(code,{disabled:true})
 assert.equal((await k.send()).error,'TRANSLATION_DISABLED')
 assert.equal(k.ports(),0)
 const l=harness(code,{hold:true})
 const result=l.send();await flush()
 l.update('translationEnabled',false);l.update('translationEnabled',true);l.resume()
 assert.equal((await result).error,'TRANSLATION_DISABLED')
 assert.equal(l.calls.length,0)
 assert.ok((await l.send()).ok)
 const m=harness(code,{waitResponse:true})
 const late=m.send();await flush()
 m.update('translationEnabled',false);m.answer()
 assert.equal((await late).error,'TRANSLATION_DISABLED')
 assert.deepEqual(m.calls.map(c=>c.op),['translate','cancel-translation'])
 m.update('translationEnabled',true);assert.ok((await m.send()).ok)
 const a=harness(code,{appOff:true})
 assert.equal((await a.send()).error,'TRANSLATION_DISABLED')
 assert.deepEqual(a.calls.map(m=>m.op),['translate'])
 const b=harness(code)
 b.update('speechMode','browser')
 assert.ok((await b.send()).ok);assert.equal(b.readCount(),2)
 assert.equal(b.calls.length,1)
 const c=harness(code)
 const grouped={pageRun:3,text:'The guide at the visitor centre explained where the tours would start tomorrow.'}
 await Promise.all([c.send(grouped),c.send(grouped)])
 assert.equal(c.calls.length,1)
 await c.send({...grouped,pageRun:4})
 assert.equal(c.calls.length,2)
 assert.equal(c.calls[1].fields.pageRun,'offline:4')
 console.log(tag,'App off, browser mode, same-page deduplication and separate page generations passed')
 const q=harness(code,{busy:2})
 assert.equal((await q.send()).error,'Desktop queue is full')
 assert.deepEqual(q.pauses,[400])
 assert.equal(q.calls.length,2)
 console.log(tag,'cache, preference change, priority, off, off/on during settings, late result, recovery, busy retry passed')
}
// Use the packaged start, registration, ranking, queue, translation and
// message handlers. Supply the intersection notifications manually.
const content=source('reader/content.js')
function extract(start,end){
 const a=content.indexOf(start),b=content.indexOf(end,a)
 assert.ok(a>=0&&b>a)
 return content.slice(a,b)
}
const reader=extract('  const settings =','  // ---------- shared floating')+
 extract('  const page = {active','  function collectBlocks(')+
 extract('  function registerBlocks(','  const blockSource =')+
 extract('  async function translateBlock(','  function updatePagePill(')+
 extract('  function setPageMode(','  async function saveAutoSite(')+
 extract('  async function startPage(','  let scrollFrame =')+
 extract('  chrome.runtime.onMessage.addListener((payload','  chrome.storage.onChanged.addListener((changes, area) => {')
const docs=[42,43,44].map(round=>{
 const report=JSON.parse(fs.readFileSync(new URL('../validation/V'+round+'.json',import.meta.url)))
 const page=report.pages.find(p=>p.name==='long')
 const lead=page.rows.find(r=>r.k==='standfirst')
 const stamp=report.phases.find(([,m])=>m.includes('native-timing 25 done '))
 const timing=stamp[1].split(' ')
 assert.equal(report.native.started.trim(),'org.jtl.companion')
 const start=stamp[0]+report.clock-page.start-Number(timing[timing.indexOf('done')+4])/1000
 console.log('V'+round,'one native launch; estimated start',start.toFixed(3),'ms; first DOM change',lead.trace[0][0],'ms; final',lead.ms,'ms')
 return lead.orig
})
assert.equal(new Set(docs).size,1)
for(const enabled of [true,false]){
 const calls=[],timers=[],registered=[]
 const target={isConnected:true,closest:()=>null,matches:selector=>selector.startsWith('p'),
  setAttribute(){},getBoundingClientRect:()=>({top:24,bottom:120})}
 const noop=()=>{}
 let submit,observer,read=0,write=0
 const ctx={manga:{items:[]},host:'example.invalid',location:{href:'https://example.invalid/fixture'},top:true,scrollY:0,innerHeight:790,
  document:{body:{},documentElement:{classList:{add:noop}},querySelectorAll:()=>[]},
  IntersectionObserver:class{constructor(fn){observer=fn}observe(el){registered.push(el)}},
  MutationObserver:class{observe(){}},NOVEL_BODIES:[],SKIP_SELECTOR:'.skip',
  pageLang:()=>'en',collectBlocks:()=>[target],blockSource:()=>docs[0],updateBlocks:noop,updatePagePill:noop,
  onPageScroll:noop,addEventListener:noop,restoreSelections:noop,throttledPill:noop,
  setTimeout(_fn,ms){timers.push(ms)},clearTimeout:noop,
  chrome:{storage:{local:{get:async()=>{read++;return {translationEnabled:enabled}},set:async()=>{write++}}},
   runtime:{onMessage:{addListener:f=>{submit=f}},sendMessage:m=>{calls.push(m);return new Promise(()=>{})}}}}
 vm.runInNewContext(source('reader/text-tools.js')+'\nconst T=VocaLumeReaderText;\n'+reader,ctx)
 await flush()
 const reply=await new Promise(r=>submit({type:'reader-page',action:'start',mode:'bilingual'},null,r))
 if(!enabled){
  assert.ok(reply.off);assert.equal(registered.length,0);assert.equal(calls.length,0)
  console.log('reader disabled: no observers, no sends');continue
 }
 assert.ok(reply.active);assert.equal(registered.length,1);assert.equal(calls.length,0)
 for(let i=0;i<20;i++)await new Promise(r=>submit({type:'reader-state'},null,r))
 assert.equal(calls.length,0);assert.equal(read,1);assert.equal(write,1)
 observer([{target,isIntersecting:false}]);assert.equal(calls.length,0)
 observer([{target,isIntersecting:true}])
 assert.equal(calls.length,1);assert.equal(calls[0].text,docs[0]);assert.equal(calls[0].type,'reader-translate')
 assert.equal(calls[0].pageRun,undefined);assert.deepEqual(timers,[5100])
 observer([{target,isIntersecting:true}]);assert.equal(calls.length,1)
 console.log('reader enabled: first visible notification sends synchronously; 20 state reads caused no sends or extra settings reads; one UI timer at 5100 ms')
}
