import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import vm from 'node:vm'
const root=process.env.W+'/study4/extension/reader/'
await import(pathToFileURL(root+'text-tools.js'))
const {articleHeading}=globalThis.VocaLumeReaderText
const src=readFileSync(root+'content.js','utf8')
function fixture(){
 const style={clipPath:'none',webkitLineClamp:'none',overflowY:'visible',fontSize:'15px'}
 Object.assign(globalThis,{innerWidth:980,innerHeight:680,location:new URL('https://example.org/notes'),document:{documentElement:{lang:'en'},elementFromPoint:()=>head},window:{},getComputedStyle:el=>el.style||style})
 window.top=window
 const make=s=>{
  const firstChild={nodeType:3,nodeValue:s}
  return {isConnected:true,matches:()=>true,checkVisibility:()=>true,closest:()=>null,contains:()=>false,firstChild,childNodes:[firstChild],getBoundingClientRect:()=>({left:20,right:430,top:20,bottom:90,width:410,height:70}),scrollWidth:410,clientWidth:410}
 }
 const head=make('Working by the river')
 head.contains=x=>x===head
 const prev=make('Everything was quiet.')
 const parent={firstElementChild:head,querySelector:()=>null}
 const owner={...make('The old machine looked new.'),parentElement:parent,previousElementSibling:prev}
 const blocks=new Map([[prev,{source:prev.firstChild.nodeValue}],[head,{source:''}]])
 return {head,prev,parent,blocks,style,read:()=>articleHeading(owner,blocks,'en-zh')}
}
test('visible editorial heading plus complete prior sentence, exact budget',()=>{
 const v=fixture();assert.equal(v.read(),'Working by the river. Everything was quiet.')
 v.prev.firstChild.nodeValue='A '+'slow '.repeat(20)+'walk.'
 v.blocks.get(v.prev).source=v.prev.firstChild.nodeValue
 assert.equal(v.read(),v.prev.firstChild.nodeValue)
})
test('blocked title never displaces an eligible previous sentence',()=>{
 for(const change of [v=>v.head.isConnected=false,v=>v.head.checkVisibility=()=>false,v=>v.head.closest=()=>true,
  v=>v.blocks.delete(v.head),v=>v.head.getBoundingClientRect=()=>({left:-100}),v=>v.head.firstChild.nodeValue='My private address',
  v=>v.head.firstChild.nodeValue='My account balance',v=>v.head.firstChild.nodeValue='A message to Jane Green',
  v=>v.head.firstChild.nodeValue='Run 102 is closing',v=>v.head.childNodes.push({nodeType:3}),v=>v.head.scrollWidth=700,
  v=>document.elementFromPoint=()=>null,v=>v.blocks.get(v.head).source='A different title',v=>v.head.style={...v.style,fontSize:'1px'}]){
   const f=fixture();change(f);assert.equal(f.read(),'Everything was quiet.')
 }
})
test('no title-only reference without original visible authentic paragraph',()=>{
 const v=fixture()
 v.prev.firstChild.nodeValue='The passage changed while waiting.'
 assert.equal(v.read(),'')
 const f=fixture();f.parent.querySelector=()=>({});assert.equal(f.read(),'')
})
test('fast start never reaches hidden, unrelated or disabled documents',()=>{
 const fn=src.slice(src.indexOf('    // Avoid waiting for IntersectionObserver'),src.indexOf('  function readingRank(')).trimEnd().slice(0,-1)
 const el={matches:()=>true,isConnected:true,closest:()=>null,contains:n=>n===el,checkVisibility:()=>true,getBoundingClientRect:()=>({left:9,top:14,right:201,bottom:34,width:192,height:20})}
 const context={innerWidth:500,innerHeight:560,document:{visibilityState:'visible',elementFromPoint:()=>el},page:{blocks:new Map([[el,{initial:true}]]),mode:'bilingual'},settings:{desktop:true},extensionOn:true,readingRank:()=>0}
 let hits=0
 const check=(extra={})=>vm.runInNewContext(fn,{...context,translateBlock:()=>hits++,...extra})
 check()
 for(const extra of [{extensionOn:false},{document:{visibilityState:'hidden'}},{settings:{desktop:false}},{readingRank:()=>1},{document:{...context.document,elementFromPoint:()=>null}}])check(extra)
 el.closest=()=>true;check();assert.equal(hits,1)
})
