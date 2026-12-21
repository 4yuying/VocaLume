// Run only against a fake DOM. Do not visit sites to check the guard.
import fs from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
const src=fs.readFileSync(new URL('nearby-case.mjs',import.meta.url),'utf8')
const example='The leaves were open in the morning.'
let runs=0
function check(p={},expected='',allowRead=false){
 const href=p.href||'https://example.invalid/fixture'
 const fn=vm.runInNewContext(src+';articleHeading',{location:{href},innerWidth:1000,innerHeight:700})
 let n=0
 const text={nodeType:p.type??3,get nodeValue(){n++;return p.raw??example}}
 const old={matches:sel=>sel==='main > article > p'&&!p.heading, isConnected:!p.stale,
  closest:sel=>p.avoid&&sel.includes(p.avoid)?{}:null,
  checkVisibility:()=>!p.hidden,
  parentElement:{querySelector:sel=>p.barrier&&sel.includes(p.barrier)?{}:null},
  getBoundingClientRect:()=>({top:20,bottom:160,left:40,right:850,width:810,height:140,...p.box}),
  firstChild:text,childNodes:[text,...(p.extra??[])]}
 const owner={matches:sel=>sel==='main > article > p'&&!p.other,previousElementSibling:p.first?null:old}
 const known=new Map(p.none?[]:[[old,{source:p.orig??p.raw??example}]])
 assert.equal(fn(owner,known),expected)
 assert.equal(n,+allowRead)
 runs++
}
check({},example,true)
check({extra:[{nodeType:1,matches:s=>s==='span.vlr-tr[data-vlr]'}]},example,true)
for(const href of ['https://example.invalid/elsewhere','https://example.invalid/fixture?x=1','https://other.invalid/fixture'])check({href})
for(const name of ['heading','stale','hidden','other','first','none'])check({[name]:true})
for(const avoid of ['[hidden]','[inert]','aria-hidden','contenteditable','notranslate','translate="no"','aria-live','aside','nav','footer','blockquote','role','chat','comment'])check({avoid})
for(const barrier of ['input','textarea','select','form','button','contenteditable','a,','iframe','hidden','aria-hidden'])check({barrier})
for(const box of [{top:-1},{bottom:701},{left:-1},{right:1001},{width:0},{height:0}])check({box})
check({type:1});check({extra:[{nodeType:3}]});check({extra:[{nodeType:1,matches:()=>false}]})
check({orig:'Different.'},'',true)
for(const raw of ['Different text','News at 11.','Test@example.invalid.','A '+('b'.repeat(80))+'.','A https://example.invalid.','This is <p>markup.','東京です。'])check({raw},'',true)
console.log(runs,'synthetic guard cases passed')
// Actual isolated reader router, original permission wrapper, mock endpoint.
import {pathToFileURL} from 'node:url'
const base=process.env.W+'/tmp/adjacent-study/extension/'
const {installReaderTools}=await import(pathToFileURL(base+'reader-background.mjs'))
const bg=fs.readFileSync(base+'background.js','utf8')
const permissions=bg.slice(bg.indexOf('let translationEnabled='),bg.indexOf('const publicTranslations='))
const adapter=bg.slice(bg.indexOf('const readerTranslation='),bg.indexOf('const readerTranslation=')+340).split(';')[0]
let endpoint,handler,observed=[]
const mock=vm.runInNewContext(permissions+'\n'+adapter+';({readerTranslation,flip:()=>{translationEnabled=!translationEnabled;translationEpoch++}})',{
 powerReady:Promise.resolve(),translate:(...args)=>{observed.push(args);return endpoint?.()}
})
const event={addListener(){}}
const chrome={runtime:{id:'local',onMessage:{addListener(fn){handler=fn}}},contextMenus:{onClicked:event},storage:{onChanged:event}}
installReaderTools({chrome,translate:mock.readerTranslation})
const task={type:'reader-translate',direction:'en-zh',pageRun:3,text:'Example.',pageHeading:example}
const trigger=(changes={},documentId='docA')=>new Promise(resolve=>assert.equal(handler({...task,...changes},{id:'local',documentId},resolve),true))
assert.equal(handler(task,{id:'other'},()=>assert.fail()),undefined)
for(const [patch,doc,ctx,group] of [
 [{},'docA',example,'docA:3'],[{},'docB',example,'docB:3'],[{pageRun:4},'docA',example,'docA:4'],
 [{direction:'ja-zh'},'docA',undefined,'docA:3'],[{direction:'en-ja'},'docA',undefined,'docA:3'],
 [{glossary:[{source:'Example',target:'範例'}]},'docA',undefined,'docA:3'],
 [{priority:true},'docA',undefined,true],[{pageRun:null},'docA',undefined,true],
 [{},null,undefined,true],[{pageHeading:'A <tag>.'},'docA',undefined,'docA:3']
]){
 assert.equal((await trigger(patch,doc)).ok,true)
 const args=observed.at(-1)
 assert.equal(args[6],group);assert.equal(args[7],ctx)
 if(patch.glossary)assert.deepEqual(args[4],patch.glossary)
}
let finish
endpoint=()=>new Promise(ok=>{finish=ok})
const active=trigger()
await new Promise(ok=>setImmediate(ok));mock.flip();finish('late')
assert.equal((await active).error,'TRANSLATION_DISABLED')
const count=observed.length
assert.equal((await trigger()).error,'TRANSLATION_DISABLED');assert.equal(observed.length,count)
endpoint=()=> 'new';mock.flip()
assert.equal((await trigger()).text,'new');assert.equal(observed.length,count+1)
console.log('Reader routing and power checks passed with a stub endpoint')
