import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const read = name => readFileSync(new URL('../reader/'+name,import.meta.url),'utf8');
const tools = {};
vm.runInNewContext(read('text-tools.js'),tools);
const T = tools.VocaLumeReaderText;
const code = read('content.js');
const start = code.indexOf('const UNTOUCHED ='), end = code.indexOf('// ---------- whole page',start);
assert.ok(start>=0 && end>start);

function fixture(reply) {
  const calls = [];
  const block = element('P');
  function element(tagName) {
    return {nodeType:1,tagName,childNodes:[],matches:()=>false,closest:()=>null,
      get textContent(){return this.childNodes.map(n=>n.nodeValue??n.textContent).join('');},
      get firstChild(){return this.childNodes[0];},get lastChild(){return this.childNodes.at(-1);},
      before(n){
        const parent=this.parentNode;
        parent.childNodes.splice(parent.childNodes.indexOf(this),0,n);
        n.parentNode=n.parentElement=parent;
      },
      getClientRects:()=>[{}],contains(n){return n===this || this.childNodes.some(c=>c===n || c.contains?.(n));},
      compareDocumentPosition(other){return block.childNodes.indexOf(this)<block.childNodes.indexOf(other)?4:2;},
      replaceWith(n){
        const a=this.parentNode.childNodes;
        if (n.parentNode) n.parentNode.childNodes.splice(n.parentNode.childNodes.indexOf(n),1);
        a[a.indexOf(this)]=n;
        n.parentNode=n.parentElement=this.parentNode;
        this.parentNode=this.parentElement=null;
      }};
  }
  function add(parent,n) {
    parent.childNodes.push(n);
    n.parentElement = n.parentNode = parent;
    return n;
  }
  const text = (value,parent=block)=>add(parent,{nodeType:3,nodeValue:value,isConnected:true});
  function link(value,href) {
    const anchor = add(block,element('A'));
    anchor.href = href;
    return text(value,anchor);
  }
  const document = {
    createTextNode:nodeValue=>({nodeValue,nodeType:3,isConnected:true,remove(){
      const a=this.parentNode.childNodes;
      a.splice(a.indexOf(this),1);this.parentNode=this.parentElement=null;
    }}),
    createComment:()=>element('#comment'),
    createTreeWalker(root) {
      const list = root.childNodes.flatMap(n=>[n,...(n.childNodes||[])]);
      return {nextNode:()=>list.shift()};
    }
  };
  const api = vm.runInNewContext(code.slice(start,end)+'\n({textGroups,swapGroup,restoreSwap,swapAlive})',{
    T,document,NodeFilter:{SHOW_TEXT:4,SHOW_ELEMENT:1},Node:{DOCUMENT_POSITION_FOLLOWING:4},
    pageLang:()=> 'en',getComputedStyle:n=>({display:n===block?'block':'inline',whiteSpace:'normal'}),
    translate:async (source,config)=>{
      calls.push({source,direction:T.directionFor(config.plain??source,'zh',config.lang)});
      assert.equal(config.priority,true);
      assert.equal(config.local,true);
      return reply(source);
    }
  });
  function groups(first,last,left,right,intersectsNode=()=>true) {
    return api.textGroups(block,{startContainer:first,endContainer:last,startOffset:left,
      endOffset:last.nodeValue.length-right,intersectsNode});
  }
  const swap = (slots,cancelled=()=>false,applied)=>api.swapGroup(slots,{priority:true,local:true,cancelled,applied});
  return {block,text,link,groups,swap,calls,restore:api.restoreSwap,alive:api.swapAlive,br:()=>add(block,element('BR'))};
}

const reversed = '<i2>南門</i2>與<i1>北門</i1>';
test('partial links stay attached to their own words across a BR and restore exactly',async ()=>{
  const f = fixture(source=>source.includes('<i1>') ? reversed : '與');
  const a=f.link('Keep North','#north'), middle=f.text(' and '), b=f.link('South','#south');
  f.br();
  const c=f.link('North','#north2'), d=f.text(' and '), e=f.link('South Keep','#south2');
  const nodes=[a,middle,b,c,d,e], original=nodes.map(n=>n.nodeValue);
  const refs=[...f.block.childNodes];
  const lines=f.groups(a,e,5,5);
  assert.equal(lines.length,2);
  const swaps=await Promise.all(lines.map(line=>f.swap(line)));
  assert.ok(swaps.every(Boolean));
  assert.deepEqual(nodes.map(n=>n.nodeValue),['Keep 北門',' 與 ','南門','北門',' 與 ','南門 Keep']);
  assert.deepEqual([a,b,c,e].map(n=>n.parentNode.href),['#north','#south','#north2','#south2']);
  assert.equal(f.calls.length,4);
  assert.ok(f.calls.every(c=>!c.source.includes('Keep') && c.direction==='en-zh'));
  assert.ok(refs.every((n,i)=>f.block.childNodes[i]===n));
  swaps.forEach(f.restore);
  assert.deepEqual(nodes.map(n=>n.nodeValue),original);
  assert.ok(refs.every((n,i)=>f.block.childNodes[i]===n));
});

test('outer partial words are preserved and punctuation alone needs no second request',async ()=>{
  const f=fixture(()=>reversed);
  const start=f.text('Outside: '), a=f.link('North','#n'), gap=f.text(' / '), b=f.link('South','#s'), end=f.text(' :outside');
  const swap=await f.swap(f.groups(start,end,7,7)[0]);
  assert.ok(swap);
  assert.equal(f.calls.length,1);
  assert.deepEqual([start,a,gap,b,end].map(n=>n.nodeValue),['Outside: ','北門',' / ','南門',' :outside']);
  f.restore(swap);
  assert.equal(a.nodeValue,'North');
  assert.equal(b.nodeValue,'South');
});

test('a mixed-script gap uses the direction of the selected sentence',async ()=>{
  const f=fixture(source=>source.includes('<i1>') ? reversed : '與');
  const a=f.link('X Northern entrance','#n');
  f.text(' と ');
  const b=f.link('Southern entrance','#s');
  const swap=await f.swap(f.groups(a,b,2,0)[0]);
  assert.ok(swap);
  assert.deepEqual(f.calls.map(c=>c.direction),['en-zh','en-zh']);
  f.restore(swap);
});

test('full selection can still reorder links and undo the move',async ()=>{
  const f=fixture(()=>reversed);
  const a=f.link('North','#n'); f.text(' and '); const b=f.link('South','#s');
  const swap=await f.swap(f.groups(a,b,0,0)[0]);
  assert.ok(swap);
  assert.equal(f.calls.length,1);
  assert.equal(f.block.childNodes[0],b.parentNode);
  f.restore(swap);
  assert.equal(f.block.childNodes[0],a.parentNode);
  assert.equal(a.nodeValue,'North');
  assert.equal(b.nodeValue,'South');
});

for (const mode of ['cancel','edit','broken']) test('partial reorder fails safely on '+mode,async ()=>{
  let cancelled=false;
  const f=fixture(source=>{
    if (source.includes('<i1>')) return reversed;
    if (mode==='cancel') cancelled=true;
    if (mode==='edit') a.nodeValue='Updated';
    return mode==='broken'?'<i1>':'與';
  });
  const a=f.link('Keep North','#n'), gap=f.text(' and '), b=f.link('South','#s');
  assert.equal(await f.swap(f.groups(a,b,5,0)[0],()=>cancelled),null);
  assert.deepEqual([a,gap,b].map(n=>n.nodeValue),[mode==='edit'?'Updated':'Keep North',' and ','South']);
});

test('whole selected nodes cannot carry an unselected sibling with the link',async()=>{
  const f=fixture(source=>source.includes('<i1>') ? reversed : '與');
  const prefix=f.link('Keep ','#n'), a=f.text('North',prefix.parentElement);
  const gap=f.text(' and '), b=f.link('South','#s');
  const tail=f.text(' outside',b.parentElement);
  const slots=f.groups(a,b,0,0,n=>n!==prefix && n!==tail)[0];
  const swap=await f.swap(slots);
  assert.ok(swap);
  assert.equal(f.block.firstChild,a.parentElement);
  assert.equal(f.block.lastChild,b.parentElement);
  assert.deepEqual([prefix,a,gap,b,tail].map(n=>n.nodeValue),['Keep ','北門',' 與 ','南門',' outside']);
  assert.ok(f.calls.every(c=>!c.source.includes('Keep') && !c.source.includes('outside')));
  f.restore(swap);
  assert.equal(f.block.textContent,'Keep North and South outside');
});

test('restoring a swap preserves site edits to inserted gaps and original slots',async()=>{
  const f=fixture(()=>'<i1>北門</i1>與<i2>南門</i2>');
  const a=f.link('North','#n'), b=f.link('South','#s');
  const swap=await f.swap(f.groups(a,b,0,0)[0]);
  assert.ok(f.alive(swap));
  f.block.childNodes[1].nodeValue=' updated ';
  assert.equal(f.alive(swap),false);
  a.nodeValue='New';
  f.restore(swap);
  assert.equal(f.block.textContent,'New updated South');
});

test('restoring the page before a second BR group finishes undoes the first immediately',async()=>{
  let release, cancelled=false;
  const f=fixture(source=>source==='North'?'北門':new Promise(resolve=>{release=resolve;}));
  const a=f.text('North'); f.br(); const b=f.text('South');
  const entry={swaps:[],state:'busy'};
  const jobs=f.groups(a,b,0,0).map(slots=>f.swap(slots,()=>cancelled,entry.swaps));
  await jobs[0];
  assert.equal(a.nodeValue,'北門');
  const detach=vm.runInNewContext(code.slice(code.indexOf('function detachBlock('),code.indexOf('function updateBlocks('))+
    'detachBlock',{page:{blocks:new Map(),pending:1},unread:new Set(),restoreSwap:f.restore});
  cancelled=true;
  detach({removeAttribute(){},querySelector:()=>null},entry);
  assert.equal(a.nodeValue,'North');
  assert.equal(entry.swaps.length,0);
  release('南門');
  await jobs[1];
  assert.equal(b.nodeValue,'South');
});

function move(node, destination) {
  const parent=node.parentNode;
  parent.childNodes.splice(parent.childNodes.indexOf(node),1);
  destination.childNodes.push(node);
  node.parentNode=node.parentElement=destination;
}

test('the same connected text node can move while a plain reply is pending or before undo',async()=>{
  for (const before of [true,false]) {
    const f=fixture(()=> '北門'), other=fixture(()=>assert.fail());
    const node=f.text('North');
    const task=f.swap(f.groups(node,node,0,0)[0]);
    if (before) move(node,other.block);
    const swap=await task;
    if (before) assert.equal(swap,null);
    else {
      move(node,other.block);
      assert.equal(f.alive(swap),false);
      f.restore(swap);
    }
    assert.equal(other.block.textContent,before?'North':'北門');
  }
});

test('undo cannot reorder or rewrite links moved together to another paragraph',async()=>{
  const f=fixture(()=>reversed), other=fixture(()=>assert.fail());
  const a=f.link('North','#n'); f.text(' and '); const b=f.link('South','#s');
  const swap=await f.swap(f.groups(a,b,0,0)[0]);
  move(b.parentNode,other.block); move(a.parentNode,other.block);
  assert.equal(f.alive(swap),false);
  f.restore(swap);
  assert.equal(other.block.firstChild,b.parentNode);
  assert.equal(other.block.textContent,'南門北門');
  assert.equal(f.block.textContent,' and ');
});

test('an edited link keeps its position and new content while untouched slots still restore',async()=>{
  const f=fixture(()=>reversed);
  const a=f.link('North','#n'); f.text(' and '); const b=f.link('South','#s');
  const swap=await f.swap(f.groups(a,b,0,0)[0]);
  b.nodeValue='New destination';
  f.restore(swap);
  assert.equal(f.block.firstChild,b.parentNode);
  assert.equal(f.block.textContent,'New destination and North');
});

test('a changed layout cannot cause follow-up translation of stale fragments',async()=>{
  const f=fixture(()=> 'no tags');
  const a=f.link('North','#n'); f.text(' and '); const b=f.link('South','#s');
  const task=f.swap(f.groups(a,b,0,0)[0]);
  a.nodeValue='Edited';
  assert.equal(await task,null);
  assert.equal(f.calls.length,1);
  assert.equal(f.block.textContent,'Edited and South');
});

for (const reason of ['Desktop queue is full; please retry','Translation queue is full; please retry',
  'cancelled','TRANSLATION_DISABLED','Extension context invalidated.']) {
  test('no fragment fan-out after '+reason, async()=>{
    const f=fixture(()=>{throw Error(reason);});
    const a=f.link('North','#n'); f.text(' and '); const b=f.link('South','#s');
    await assert.rejects(f.swap(f.groups(a,b,0,0)[0]),error=>error.message===reason);
    assert.equal(f.calls.length,1);
    assert.equal(f.block.textContent,'North and South');
  });
}

test('a live layout can still recover a malformed alignment by translating its fragments',async()=>{
  const f=fixture(source=>source.includes('<i1>') ? 'broken' : ({North:'北門',South:'南門',' and ':'與'})[source]);
  const a=f.link('North','#n'); f.text(' and '); const b=f.link('South','#s');
  const swap=await f.swap(f.groups(a,b,0,0)[0]);
  assert.ok(swap);
  assert.equal(f.block.textContent,'北門 與 南門');
  assert.equal(f.calls.length,4);
  f.restore(swap);
  assert.equal(f.block.textContent,'North and South');
});

test('undo leaves a reparented block intact, including translator-created gap nodes',async()=>{
  const f=fixture(()=>'<i1>北門</i1>與<i2>南門</i2>'), other=fixture(()=>assert.fail());
  const a=f.link('North','#n'), b=f.link('South','#s');
  const swap=await f.swap(f.groups(a,b,0,0)[0]);
  assert.equal(swap.created.length,1);
  f.block.parentNode=f.block.parentElement=other.block;
  other.block.childNodes.push(f.block);
  assert.equal(f.alive(swap),false);
  f.restore(swap);
  assert.equal(other.block.textContent,'北門與南門');
});
