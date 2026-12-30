import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
const path=fileURLToPath(new URL('../reader/content.js',import.meta.url));
if (!path)throw new Error('Set READER to the independent candidate content.js');
const script=readFileSync(path,'utf8');
const start=script.indexOf('const queue = [];');
const end=script.indexOf('async function request(',start);
assert(start>0 && end>start);
const reader=script.slice(start,end);
const balanced=reader.includes('page.entryY');
const staggered=reader.includes('page.earlyLabels >= 2 || running < 2');
const limited=reader.includes('let activeLabelBatch');
const ctx=vm.createContext({});
vm.runInContext(readFileSync(join(dirname(path),'text-tools.js'),'utf8'),ctx);
const tools=ctx.VocaLumeReaderText;
function sandbox(){
  const page={blocks:new Map(),lead:true,active:true,run:7,route:'synthetic',mode:'bilingual',earlyLabels:0,entryY:0};
  const settings={desktop:true,target:'zh',glossary:[]};
  const submit=[];
  const T={...tools,directionFor:(_s,_t,lang)=>lang+'-zh',safeLabel:el=>el.allowed,safeShortBody:el=>el.allowed};
  const s=vm.createContext({page,T,settings,location:{href:'synthetic'},extensionOn:true,blockSource:el=>el.text,
    automaticPageAllowed:el=>!el.hidden,scrollY:0,innerHeight:700,contextLost:false,pageLang:()=>'en',setTimeout,
    chrome:{runtime:{sendMessage:msg=>new Promise(done=>submit.push({msg,done}))}}});
  const call=vm.runInContext(reader+';({queue,urgent,activeSelections,takeVisibleLabels,takeLines,sendLines,pump,set:(leases,solo=0,jump=false)=>{running=leases;single=solo;jumped=jump}})',s);
  const made=[];
  function add(parent,tag,text,prev){
    const el={tagName:tag,parentElement:parent,isConnected:true,allowed:true,text,lang:'en',
      matches:selector=>selector.startsWith('p,blockquote')||selector==='p'?tag==='P':selector==='nav li, nav a, aside li'?tag==='LI':false,closest:()=>({lang:el.lang})};
    if(prev)prev.owner.nextSibling=prev.owner.nextElementSibling=el;
    const entry={state:'busy',source:text,run:7};
    page.blocks.set(el,entry);
    const job={wide:tag==='P',cost:1,owner:el,pack:{text,direction:'en-zh',generation:0,run:7,entry},visible:true,initial:true,run:()=>new Promise(()=>{}),
      resolve:v=>job.received=v,reject:e=>job.cancelled=e.message};
    call.queue.push(job);made.push(job);return job;
  }
  const p={},ul={},ol={};
  const lead=add(p,balanced?'H1':'P','Descriptions of pottery by the artists.');lead.wide=true;
  const group=(par,n,tag='LI')=>{
    const arr=[];
    for(let i=0;i<n;++i)arr.push(add(par,tag,'Window '+i,arr.at(-1)));
    return arr;
  };
  const one=group(ul,5),two=group(ol,4);
  call.set(2);
  return {...call,lead,one,two,settings,page,submit,s,group,made};
}
test('bounded take, exact source order, no extra start, original queue order outside selected lists',()=>{
  const m=sandbox();
  assert.deepEqual([...m.takeVisibleLabels().jobs],m.one);
  assert.deepEqual([...m.queue],[m.lead,...m.two]);
  assert.deepEqual([...m.takeVisibleLabels().jobs],m.two);
  m.group({},3);
  assert.equal(m.takeVisibleLabels(),null);
  assert.equal(m.page.earlyLabels,2);
});
const guards={
 first:m=>m.page.lead=false, inactive:m=>m.page.active=false, priority:m=>m.urgent.push({}),
 selecting:m=>m.activeSelections.add({}), reset:m=>m.s.epoch=1, moved:m=>m.s.location.href='changed',
 generic:m=>m.set(2,1), noOtherJob:m=>m.set(0), ...(balanced?{scroll:m=>m.s.scrollY=190}:{}),...(balanced&&!staggered?{prose:m=>m.lead.owner.matches=s=>s.startsWith('p,blockquote')}:{onlyOne:m=>m.set(1),narrow:m=>m.lead.wide=false}), jump:m=>m.set(2,0,true),
 behind:m=>m.lead.initial=false,newViewport:m=>m.lead.visible=false,
 off:m=>m.s.extensionOn=false,remote:m=>m.settings.desktop=false, language:m=>m.settings.target='fr',
 terminology:m=>m.settings.glossary=[{source:'a'}],replaced:m=>m.page.mode='replace', disconnection:m=>m.s.contextLost=true,
};
for(const [name,change]of Object.entries(guards)) test('skip before admission / '+name,()=>{
  const m=sandbox();if(name==='reset')vm.runInContext('epoch++',m.s);else change(m);
  assert.equal(m.takeVisibleLabels(),null);assert.deepEqual([...m.queue],m.made);
});
for(const [key,mutate]of Object.entries({
 disconnected:j=>j.owner.isConnected=false,stale:j=>j.pack.entry.state='done',changed:j=>j.owner.text='other',
 hidden:j=>j.owner.hidden=true,notVisible:j=>j.owner.allowed=false, movedToAnotherSection:j=>j.owner.parentElement={},
 switchLanguage:j=>j.owner.lang='ja',changedSlot:j=>j.initial=false,offscreen:j=>j.visible=false,noPack:j=>j.pack=null,

}))test('never bridge an invalid member / '+key,()=>{
 const m=sandbox();
 for(const list of [m.one,m.two])mutate(list[1]);
 assert.equal(m.takeVisibleLabels(),null);assert.deepEqual([...m.queue],m.made);
});
test('a genuine DOM gap permits only a separate contiguous suffix',()=>{
 const m=sandbox();
 m.one[1].owner.nextElementSibling=null;
 assert.deepEqual([...m.takeVisibleLabels().jobs],m.one.slice(2));
 assert.deepEqual([...m.queue],[m.lead,...m.one.slice(0,2),...m.two]);
});
test('no look-ahead for an arbitrary paragraph or table',()=>{
 const m=sandbox();m.queue.splice(1);m.group({},5,'TD');m.group({},5,'P');assert.equal(m.takeVisibleLabels(),null);
});
test('successful lines are attached only to the still-current elements',async()=>{
 const m=sandbox(),p=m.sendLines(m.takeVisibleLabels());
 assert.equal(m.submit[0].msg.type,'reader-local-lines');
 m.one[1].owner.isConnected=false;m.one[2].owner.text='Replaced';m.page.blocks.delete(m.one[3].owner);
 m.submit[0].done({ok:true,text:'視窗 0\n視窗 1\n視窗 2\n視窗 3\n視窗 4'});
 await p;
 assert.deepEqual(m.one.map(j=>j.received||j.cancelled),['視窗 0','cancelled','cancelled','cancelled','視窗 4']);
});
test('only still-public navigation labels in the original section can finish',async()=>{
 const m=sandbox(),p=m.sendLines(m.takeVisibleLabels());
 m.one[1].owner.parentElement={};
 m.one[2].owner.allowed=false;
 m.one[3].owner.matches=()=>false;
 m.submit[0].done({ok:true,text:'視窗 0\n視窗 1\n視窗 2\n視窗 3\n視窗 4'});
 await p;
 assert.deepEqual(m.one.map(j=>j.received||j.cancelled),['視窗 0','cancelled','cancelled','cancelled','視窗 4']);
});
for(const kind of ['P','TD'])test('adjacent '+kind+' rows still invalidate as a group when their source changes',async()=>{
 const m=sandbox();
 m.queue.splice(0);
 const group=m.group({},3,kind),batch=m.takeLines(m.queue.shift());
 assert.ok(batch&&batch.jobs.length>=2);
 const p=m.sendLines(batch);
 group[1].owner.text='A different paragraph.';
 m.submit[0].done({ok:true,text:batch.jobs.map((_,i)=>'視窗 '+i).join('\n')});
 await p;
 assert.ok(batch.jobs.every(j=>j.cancelled==='cancelled'&&!j.received));
});
test('swapped row IDs must not be silently relocated or painted',async()=>{
 const m=sandbox(),p=m.sendLines(m.takeVisibleLabels());
 m.submit[0].done({ok:true,text:'視窗 1\n視窗 0\n視窗 2\n視窗 3\n視窗 4'});
 await p;
 assert.deepEqual([...m.queue],[...m.one,m.lead,...m.two]);assert(m.one.every(j=>!j.received&&!j.pack));
});
for(const reason of ['switch','newPage','glossary','engine'])test('late batch discarded / '+reason,async()=>{
 const m=sandbox(),p=m.sendLines(m.takeVisibleLabels());
 if(reason==='switch')m.s.extensionOn=false;
 if(reason==='newPage')m.page.run++;
 if(reason==='glossary')m.settings.glossary.push('edit');
 if(reason==='engine')m.settings.desktop=false;
 m.submit[0].done({ok:true,text:'視窗 0\n視窗 1\n視窗 2\n視窗 3\n視窗 4'});await p;
 assert(m.one.every(j=>j.cancelled==='cancelled'));assert.deepEqual([...m.queue],[m.lead,...m.two]);
});
test('accept conservatively equivalent digits, reject loss, fabrication and extra rows',()=>{
 const src=['Visit 2,500','Cost 3.25','Later'];
 assert.ok(tools.acceptLines('參訪２５００\n費用 3.25\n稍後',src));
 for(const s of ['參訪\n費用 3.25\n稍後','參訪２５００\n費用 3.25\n稍後７','參訪２５００\n費用 3.25\n稍後\n重送'])assert.equal(tools.acceptLines(s,src),null);
});
if (balanced) {
  function ranked() {
    const moved={matches:()=>true,closest:()=>null,pos:11.5};
    const second={matches:()=>false,closest:()=>null,pos:1};
    const third={matches:()=>true,closest:()=>null,pos:0};
    const unseen={matches:()=>true,closest:()=>null,pos:Infinity};
    const sidebar={matches:()=>true,closest:()=>({}),pos:13};
    const queue=[moved,second,third,unseen,sidebar].map((owner,i)=>({owner,initial:i!==2}));
    const box=vm.createContext({queue,readingRank:e=>e.pos,scrollY:0,innerHeight:600,parallel:()=>false,
      document:{documentElement:{scrollHeight:9000}},page:{entryY:0},lastScrollTop:0,jumped:false});
    const fn=vm.runInContext(script.slice(script.indexOf('function reorderPending()'),script.indexOf('let scrollFrame ='))+';reorderPending',box);
    return {fn,queue,moved,second,third,unseen,sidebar,box};
  }
  test('the original prose keeps its place through reflow but an invisible item never does',()=>{
    const {fn,queue,moved,second,unseen}=ranked();fn();
    assert.equal(queue[0].owner,moved);assert.equal(queue[0].visible,false);
    assert.equal(queue[1].owner,second);
    assert.equal(queue.at(-1).owner,unseen);assert.equal(queue.at(-1).rank,Infinity);
  });
  test('an actual page jump relinquishes the scroll hold and marks the next slot urgent',()=>{
    const {fn,queue,second,box}=ranked();box.scrollY=815;fn();
    assert.equal(queue[0].owner,second);assert.equal(box.jumped,true);
  });
}

if(staggered)test('preserve at least two active jobs before borrowing a slot for a visible list',()=>{
 const m=sandbox();
 m.lead.owner.matches=s=>s.startsWith('p,blockquote')||s==='p';
 m.set(1);
 assert.equal(m.takeVisibleLabels(),null);
 m.set(2);
 assert.deepEqual([...m.takeVisibleLabels().jobs],m.one);
});
if(limited)test('one metadata reservation at a time, including asynchronous failures',async()=>{
 const m=sandbox();
 m.group({},5);
 m.pump();
 assert.equal(m.submit.length,1);
 assert.equal(vm.runInContext('activeLabelBatch',m.s),true);
 assert.equal(m.takeVisibleLabels(),null);
 m.s.extensionOn=false;
 m.submit[0].done({ok:false});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(vm.runInContext('activeLabelBatch',m.s),false);
 assert(m.one.every(j=>j.cancelled==='cancelled'));
});
if(reader.includes('function adjacentLines')) {
 for(const [name,node] of [['nonempty fragment',{nodeType:3,nodeValue:'title'}],['comment',{nodeType:8}],['new element',{nodeType:1}]]){
  test('do not combine source rows across '+name,()=>{
    const m=sandbox();
    m.two.forEach(j=>j.visible=false);
    m.one[0].owner.nextSibling={...node,nextSibling:m.one[1].owner};
    assert.equal(m.takeVisibleLabels(),null);
    assert.equal(m.page.earlyLabels,0);
  });
 }
 test('paragraph indentation stays intact and does not prevent grouping',()=>{
   const m=sandbox();
   const space={nodeType:3,nodeValue:'  \n  ',nextSibling:m.one[2].owner};
   m.one[1].owner.nextSibling={nodeType:3,nodeValue:'\t',nextSibling:space};
   assert.deepEqual([...m.takeVisibleLabels().jobs],m.one);
 });
}
if(reader.includes('!queue[0].displaced')) {
 test('a waiting paragraph pushed down by translation can share one free slot',()=>{
   const m=sandbox();m.lead.visible=false;m.lead.displaced=true;
   assert.deepEqual([...m.takeVisibleLabels().jobs],m.one);
 });
 test('scroll, obscured labels and settings override a held paragraph independently',()=>{
  for(const change of [m=>m.s.scrollY=150,m=>m.made.forEach(j=>j.owner.allowed=false),m=>m.settings.desktop=false,m=>m.made.forEach(j=>j.visible=false)]){
   const m=sandbox();m.lead.visible=false;m.lead.displaced=true;change(m);
   assert.equal(m.takeVisibleLabels(),null);
  }
 });
}
