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
  return {document,block,text,link,groups,swap,calls,restore:api.restoreSwap,alive:api.swapAlive,br:()=>add(block,element('BR'))};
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

function liveSiblings(block) {
  const children=block.childNodes;
  for (const node of children) Object.defineProperties(node,{
    previousSibling:{get:()=>children[children.indexOf(node)-1]??null},
    nextSibling:{get:()=>children[children.indexOf(node)+1]??null}
  });
}

test('a button separates two translations without becoming a slot',async()=>{
  const f=fixture(text=>text==='North'?'北':'南');
  const left=f.text('North'), button=f.br();
  button.tagName='BUTTON';
  button.closest=q=>q.split(',').includes('button') ? button : null;
  const caption=f.text('Open',button), right=f.text('South');
  const groups=f.groups(left,right,0,0);
  assert.equal(groups.length,2);
  const swaps=await Promise.all(groups.map(slots=>f.swap(slots)));
  assert.deepEqual(f.calls.map(c=>c.source),['North','South']);
  assert.deepEqual([left.nodeValue,caption.nodeValue,right.nodeValue],['北','Open','南']);
  swaps.forEach(f.restore);
  assert.equal(f.block.childNodes[1],button);
  assert.equal(button.firstChild,caption);
  assert.equal(f.block.textContent,'NorthOpenSouth');
});

test('a BR inserted during translation separates adjacent text before a late reply',async()=>{
  const f=fixture(()=>'合併譯文'), a=f.text('North '), b=f.text('South');
  liveSiblings(f.block);
  const work=f.swap(f.groups(a,b,0,0)[0]);
  const br=f.br();
  f.block.childNodes.splice(1,0,f.block.childNodes.pop());
  assert.equal(await work,null);
  assert.deepEqual([a.nodeValue,b.nodeValue],['North ','South']);
  assert.equal(f.block.childNodes[1],br);
});

test('undo does not move links across a new line inserted by the site',async()=>{
  const f=fixture(()=>reversed), a=f.link('North','#n');
  f.text(' and ');
  const b=f.link('South','#s');
  liveSiblings(f.block);
  const swap=await f.swap(f.groups(a,b,0,0)[0]);
  const br=f.br();
  f.block.childNodes.splice(1,0,f.block.childNodes.pop());
  f.restore(swap);
  assert.equal(f.block.firstChild,b.parentNode);
  assert.equal(f.block.childNodes[1],br);
  assert.equal(f.block.lastChild,a.parentNode);
  assert.equal(f.block.textContent,'South and North');
});

for (const edited of [false,true]) test('undo in a detached table row, site edit='+edited,async()=>{
  const f=fixture(()=>reversed);
  const cell=f.block, row={tagName:'TR',childNodes:[cell]};
  cell.tagName='TD';
  cell.parentNode=cell.parentElement=row;
  const a=f.link('North','#n'), gap=f.text(' and '), b=f.link('South','#s');
  liveSiblings(cell);
  const swap=await f.swap(f.groups(a,b,0,0)[0]);
  for (const text of [a,gap,b]) text.isConnected=false;
  if (edited) b.nodeValue='Changed';
  assert.equal(f.alive(swap),false);
  f.restore(swap);
  assert.equal(cell.firstChild,edited?b.parentNode:a.parentNode);
  assert.equal(cell.lastChild,edited?a.parentNode:b.parentNode);
  assert.equal(cell.textContent,edited?'Changed and North':'North and South');
});

test('equal labels retain their link identities and avoid detaching the focused or stationary link',async()=>{
  const f=fixture(()=>'<i3>丙</i3>及<i2>乙</i2>及<i1>甲</i1>');
  const a=f.link('Same','#a'); f.text(' and ');
  const b=f.link('Same','#b'); f.text(' and ');
  const c=f.link('Same','#c');
  const children=f.block.childNodes, moved=[], replaced=[];
  const create=f.document.createComment;
  f.document.activeElement=a.parentNode;
  a.parentNode.isConnected=true;
  f.document.createComment=()=>{
    const mark=create(), replace=mark.replaceWith;
    mark.remove=()=>children.splice(children.indexOf(mark),1);
    mark.replaceWith=node=>{replaced.push(node.href);replace.call(mark,node);};
    return mark;
  };
  f.block.moveBefore=(node,mark)=>{
    moved.push(node.href);
    children.splice(children.indexOf(node),1);
    children.splice(children.indexOf(mark),0,node);
  };
  const swap=await f.swap(f.groups(a,c,0,0)[0]);
  assert.equal(children[0],c.parentNode);
  assert.equal(children[2],b.parentNode);
  assert.equal(children[4],a.parentNode);
  f.restore(swap);
  assert.deepEqual(moved,['#a','#a']);
  assert.deepEqual(replaced,['#c','#c']);
  assert.equal(children[0],a.parentNode);
  assert.equal(children[2],b.parentNode);
  assert.equal(children[4],c.parentNode);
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

test('copy excludes edited links and individually restored groups',async()=>{
  const f=fixture(source=>({Read:'閱讀',Next:'下一頁',More:'更多'})[source]);
  const left=f.link('Read','#read'); f.br();
  const middle=f.text('Next'); f.br();
  const right=f.link('More','#more');
  const writes=[];
  let controls, denied=false;
  const env={epoch:1,extensionOn:true,location:{href:'article'},window:{},addEventListener(){},document:{addEventListener(){}},
    t:s=>s,message:s=>s,button:(textContent,click)=>({textContent,click}),showPill:(_,make)=>{controls=make();},
    getSelection:()=>({removeAllRanges(){}}),swapGroup:(slots,options)=>f.swap(slots,options.cancelled),
    swapAlive:f.alive,restoreSwap:f.restore,removeSelectionUi(){},closeBubble(){},hidePill(){},
    navigator:{clipboard:{writeText:async text=>{if(denied) throw Error('denied'); writes.push(text);}}}};
  const api=vm.runInNewContext(code.slice(code.indexOf('const swaps = new Set();'),code.indexOf('function translateSelection(text)'))+
    'selectionRoute=location.href;({replaceSelection,restoreSelections,undoSwap,swaps})',env);
  await api.replaceSelection(f.groups(left,right,0,0));
  const copy=controls.find(c=>c.textContent==='複製譯文');
  await copy.click();
  assert.deepEqual(writes,['閱讀\n下一頁\n更多']);
  left.nodeValue='Listen';
  api.undoSwap([...api.swaps].find(s=>s.slots[0].node===middle));
  assert.equal(middle.nodeValue,'Next');
  await copy.click();
  assert.deepEqual(writes,['閱讀\n下一頁\n更多','更多']);
  denied=true;
  await copy.click();
  assert.equal(copy.textContent,'複製譯文');
  denied=false;
  right.nodeValue='Updated';
  await copy.click();
  assert.equal(writes.length,2);
  api.restoreSelections();
  assert.deepEqual([left.nodeValue,middle.nodeValue,right.nodeValue],['Listen','Next','Updated']);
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

test('an orphan zero closer cannot push text beyond the last slot', () => {
  for (const zero of ['</i0>', '</i00>', '< / I0 >']) {
    const plain = T.parseTagged('請先登記'+zero+'再入場。', 0);
    assert.deepEqual([...plain.gaps], ['請先登記再入場。']);
    const mixed = T.parseTagged(zero+'請看<i2>乙</i2>及'+zero+'<i1>甲</i1>'+zero+'兩項。', 2);
    assert.deepEqual([...mixed.gaps], ['請看','及','兩項。']);
    assert.deepEqual(Array.from(mixed.tags,tag=>tag.id), [2,1]);
    assert.equal(T.parseTagged('<i1>甲'+zero+'</i1>', 1), null);
    assert.equal(T.parseTagged('<i0>甲'+zero, 0), null);
    assert.equal(T.parseTagged('</i2>'+zero+'<i1>甲</i1>', 1), null);
    assert.equal(T.parseTagged('<i1><i2>乙</i2>'+zero+'</i1>', 2), null);
  }
});

for (const linked of [false,true]) test('keep the tail and restore the original text after a zero closer, link='+linked, async()=>{
  const f=fixture(()=>linked?'請閱讀<i1>說明</i1></i0>並簽名。':'請閱讀說明</i0>並簽名。');
  const a=f.text('Read '), b=linked?f.link('notes','#note'):f.text('notes'), c=f.text(' and sign.');
  const ref=b.parentNode;
  const swap=await f.swap(f.groups(a,c,0,0)[0]);
  assert.ok(swap);
  assert.equal(f.block.textContent,'請閱讀說明並簽名。');
  assert.equal(f.calls.length,1);
  if(linked){
    assert.equal(b.nodeValue,'說明');
    assert.equal(b.parentNode,ref);
    assert.equal(ref.href,'#note');
  }
  f.restore(swap);
  assert.deepEqual([a,b,c].map(n=>n.nodeValue),['Read ','notes',' and sign.']);
  assert.equal(b.parentNode,ref);
});
