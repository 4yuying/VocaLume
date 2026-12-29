import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const code = readFileSync(new URL('../reader/content.js',import.meta.url),'utf8');
function part(from,to) {
  const start = code.indexOf(from), end = code.indexOf(to,start + 1);
  assert.ok(start >= 0 && end > start);
  return code.slice(start,end);
}

// Use the production split, registration, mutation and gap paths together.
// Capture the move's three kinds of childList records, including removal
// from the old parent before insertion into the new span.
function fixture() {
  const records = [], timers = [], calls = [];
  const page = {active:true,manual:true,entryY:0,generation:1,route:'article',pending:0,
    mutations:{},blocks:new Map(),observer:{observe() {}}};
  const env = vm.createContext({page,document:{visibilityState:'visible',createElement:node},
    top:true,extensionOn:true,contextLost:false,lanes:2,settings:{desktop:true,autoSites:{}},
    host:'site',location:{href:'article'},epoch:1,innerHeight:600,innerWidth:800,scrollY:0,
    urgent:[],selectionBusy:()=>false,throttledPill() {},clearTimeout() {},
    setTimeout(fn,ms) { timers.push({fn,ms}); return 1; },
    isBlockish:el=>el.tagName==='DIV',blockSource:el=>el.textContent,
    automaticPageAllowed:el=>!el.private,translateBlock(el) {
      const entry=page.blocks.get(el);
      assert.equal(entry.fill,true);
      entry.state='busy';
      calls.push(el.textContent);
    }});
  function change(target,addedNodes,removedNodes) {
    records.push({target,type:'childList',addedNodes,removedNodes});
  }
  function node(tag,value='') {
    const attrs=new Set();
    return {
      nodeType:tag==='#text'?3:1,tagName:tag.toUpperCase(),isConnected:true,
      childNodes:[],parentNode:null,nodeValue:value,
      get parentElement() { return this.parentNode; },
      get textContent() { return this.nodeType===3 ? this.nodeValue : this.childNodes.map(n=>n.textContent).join(''); },
      hasAttribute:key=>attrs.has(key),setAttribute:key=>attrs.add(key),
      before(el) {
        const host=this.parentNode;
        host.childNodes.splice(host.childNodes.indexOf(this),0,el);
        el.parentNode=host;
        change(host,[el],[]);
      },
      append(...children) {
        for (const el of children) {
          const old=el.parentNode;
          if (old) {
            old.childNodes.splice(old.childNodes.indexOf(el),1);
            change(old,[],[el]);
          }
          this.childNodes.push(el);
          el.parentNode=this;
        }
        change(this,children,[]);
      },
      closest(selector) {
        if (selector.startsWith('main,article')) return host;
        if (selector==='[data-vlr-block]' && attrs.has('data-vlr-block')) return this;
        if (selector.startsWith('[data-vlr],') && attrs.has('data-vlr')) return this;
        return null;
      },
      matches:()=>false,querySelector:()=>null,checkVisibility:()=>true,
      getBoundingClientRect() {
        const bottom=1200+host.childNodes.indexOf(this)*100-env.scrollY;
        return {top:bottom-40,bottom,width:300,height:40,left:0,right:300};
      }
    };
  }
  const text=value=>node('#text',value), host=node('div');
  host.append(text('The first paragraph.'),node('br'),text('The second paragraph.'),node('br'),text('The last paragraph.'));
  records.length=0;
  const api=vm.runInContext(part('let splitMoves =','const page = {active:')+
    part('function registerBlocks(', 'function scanPage(')+part('let gapTimer =','let pageIntent =')+
    part('function updateBlocks(', 'function clearPage(')+
    'resetGaps(); ({splitBreaks,registerBlocks,updateBlocks,queueGaps,gapAllowed})',env);
  function scan() {
    const fresh=api.splitBreaks(host);
    api.registerBlocks(fresh);
    page.scanned=true;
    return fresh;
  }
  env.scanPage=scan;
  const spans=scan();
  const deliver=()=>api.updateBlocks(records.splice(0));
  return {env,page,host,node,text,records,spans,deliver,api,timers,calls};
}

test('reader moves do not rescan the document or invalidate crossed novel lines',()=>{
  const f=fixture();
  assert.equal(f.spans.length,3);
  assert.ok(f.records.length>=9);
  f.deliver();
  assert.equal(f.timers.length,0);
  for (const el of f.spans) assert.equal(f.page.blocks.get(el).gap.element,el);
  f.env.scrollY=3000;
  f.api.queueGaps();
  assert.equal(f.timers[0].ms,110);
  f.timers.shift().fn();
  f.api.queueGaps();
  assert.deepEqual(f.calls,['The first paragraph.','The second paragraph.','The last paragraph.']);
  assert.equal(f.timers.length,0);
});

test('a same-delivery site append gets one scan without rewrapping the old lines',()=>{
  const f=fixture();
  f.host.append(f.text('Newly appended text.'),f.node('br'),f.text('An extra line.'));
  f.deliver();
  assert.deepEqual(f.timers.map(item=>item.ms),[75]);
  f.timers.shift().fn();
  f.deliver();
  assert.equal(f.timers.length,0);
  assert.equal(f.page.blocks.size,5);
  for (const el of f.spans) assert.equal(el.parentNode,f.host);
  assert.equal(f.host.childNodes[5].textContent,'Newly appended text.');
  assert.equal(f.page.blocks.get(f.host.childNodes[5]).gap,undefined);
  assert.equal(f.api.splitBreaks(f.host).length,0);
});

test('same-batch source edits remain observable, including an addition to a fresh wrapper',()=>{
  const f=fixture();
  const [first,second,third]=f.spans;
  const target=first.childNodes[0];
  target.nodeValue='Edited in place.';
  f.records.push({type:'characterData',target,addedNodes:[],removedNodes:[]});
  second.append(f.text(' Site edit.'));
  const output=f.node('span');
  output.setAttribute('data-vlr','');
  third.append(output);
  f.deliver();
  assert.equal(f.page.blocks.get(first).gap.element,null);
  assert.equal(f.page.blocks.get(second).gap.element,null);
  assert.equal(f.page.blocks.get(third).gap.element,third);
  assert.equal(f.timers.length,0);
});

test('the move exemption expires and cannot hide a later SPA reorder',()=>{
  const f=fixture();
  f.deliver();
  f.host.append(f.spans[0]);
  f.deliver();
  assert.deepEqual(f.timers.map(item=>item.ms),[75]);
});

test('site markup cannot opt itself into recovery, and normal privacy gates still apply',()=>{
  const f=fixture();
  const foreign=f.node('span');
  foreign.setAttribute('data-vlr-seg','');
  assert.equal(f.api.gapAllowed(foreign),false);
  f.deliver();
  f.spans[1].private=true;
  f.env.scrollY=3000;
  f.api.queueGaps();
  f.timers.shift().fn();
  assert.deepEqual(f.calls,['The first paragraph.','The last paragraph.']);
  for (const deny of [m=>m.page.manual=false,m=>m.env.settings.desktop=false,
    m=>m.env.settings.autoSites.site=true,m=>m.env.location.href='next',m=>m.env.document.visibilityState='hidden']) {
    const m=fixture();
    m.deliver();
    m.env.scrollY=3000;
    deny(m);
    m.api.queueGaps();
    assert.equal(m.timers.length,0);
    assert.equal(m.calls.length,0);
  }
});

test('losing only the output restores it once without rescanning or requesting again',()=>{
  const f=fixture();f.deliver();
  const el=f.spans[0],entry=f.page.blocks.get(el),line=f.node('span');
  line.setAttribute('data-vlr','');
  line.append(f.text('譯文'));
  Object.assign(f.page,{done:1,failed:0});
  Object.assign(entry,{state:'done',source:el.textContent,output:line,outputText:line.textContent});
  const lost=()=>{
    if(line.parentNode)el.childNodes.splice(el.childNodes.indexOf(line),1);
    line.parentNode=null;line.isConnected=false;
    f.records.push({type:'childList',target:el,addedNodes:[],removedNodes:[line]});
    f.deliver();
  };
  lost();
  assert.equal(line.parentNode,el);
  assert.equal(f.page.done,1);
  line.isConnected=true;f.deliver();
  lost();
  assert.equal(line.parentNode,null);
  assert.equal(entry.state,'failed');
  assert.equal(f.page.done,0);
  assert.equal(f.page.failed,1);
  assert.equal(f.timers.length,0);
  assert.deepEqual(f.calls,[]);
});

test('restoration unwraps only reader-created BR spans',()=>{
  const f=fixture(), foreign=f.node('span');
  const restored=[];
  foreign.setAttribute('data-vlr-seg','');
  for(const node of [...f.spans,foreign])node.replaceWith=()=>restored.push(node);
  f.env.document.querySelectorAll=()=>[foreign,...f.spans];
  Object.assign(f.env,{queue:[],unread:new Set(),looks:new Map(),detachBlock(){}});
  vm.runInContext(part('function clearPage(', 'function stopPage(')+'clearPage()',f.env);
  assert.deepEqual(restored,[...f.spans]);
});

test('a mode change coalesces a pending scan and observes fresh BR splits',()=>{
  const order=[], body={};
  const page={mode:'replace',blocks:new Map([[{},{}]]),scanTimer:17,run:1,
    mutations:{disconnect(){order.push('disconnect');},observe(root,options){
      assert.equal(root,body);assert.ok(options.childList&&options.characterData&&options.subtree);order.push('observe');
    }}};
  const env={page,splitMoves:new WeakMap(),document:{body},settings:{desktop:false},scrollY:0,
    clearTimeout:id=>order.push(id),clearPage:()=>order.push('clear'),scanPage:()=>order.push('scan'),
    updatePagePill(){},chrome:{storage:{local:{set:async()=>{}}}}};
  vm.runInNewContext(part('function setPageMode(', 'async function saveAutoSite(')+'setPageMode("bilingual")',env);
  assert.deepEqual(order,[17,'disconnect','clear','observe','scan']);
  assert.equal(page.scanTimer,0);
  assert.equal(page.run,2);
  assert.equal(env.splitMoves,null);
});

test('a site-edited detached translation is never reinserted or automatically retried',()=>{
  const f=fixture();f.deliver();
  const el=f.spans[0], entry=f.page.blocks.get(el), line=f.node('span');
  line.setAttribute('data-vlr','');
  line.append(f.text('Updated by site'));
  line.isConnected=false;
  Object.assign(f.page,{done:1,failed:0});
  Object.assign(entry,{state:'done',source:el.textContent,output:line,outputText:'譯文'});
  f.records.push({type:'childList',target:el,addedNodes:[],removedNodes:[line]});
  f.deliver();
  assert.equal(line.parentNode,null);
  assert.equal(entry.state,'failed');
  assert.deepEqual([f.page.done,f.page.failed,f.timers.length,f.calls.length],[0,1,0,0]);
});

test('social rows and protected edits cannot schedule a reader scan, real edits still can',()=>{
  const f=fixture();
  f.deliver();
  const line=f.node('div'), controls=f.node('div'), editor=f.node('div');
  line.matches=s=>s.includes('.jtl-social-translation');
  controls.matches=s=>s.includes('.jtl-social-controls');
  controls.closest=s=>controls.matches(s)?controls:null;
  editor.closest=s=>s.includes('form')?editor:null;
  editor.append(f.text('Unsent draft.'));
  controls.append(f.text('Status'));
  f.host.append(line,controls);
  f.deliver();
  assert.equal(f.timers.length,0);
  f.records.push({type:'childList',target:f.host,addedNodes:[f.node('p')],removedNodes:[line]});
  f.deliver();
  assert.deepEqual(f.timers.map(t=>t.ms),[75]);
});

test('temporarily hidden text still schedules discovery before an attribute-only reveal',()=>{
  const f=fixture();
  f.deliver();
  const hidden=f.node('section');
  hidden.closest=s=>s.includes('[hidden]')?hidden:null;
  hidden.append(f.text('Visible on the next frame.'));
  f.deliver();
  assert.deepEqual(f.timers.map(t=>t.ms),[75]);
});

test('a registered subtree is rejected at its root on a later page walk',()=>{
  const registered={hasAttribute:key=>key==='data-vlr-block',matches:()=>false};
  const root={closest:()=>null,nodeType:1};
  let walks=0;
  const document={body:root,createTreeWalker(_root,_mask,filter) {
    walks++;
    assert.equal(filter.acceptNode(registered),2);
    return {currentNode:root,nextNode:()=>null};
  }};
  const collect=vm.runInNewContext(part('function collectBlocks(', 'function registerBlocks(')+'collectBlocks',{
    document,NodeFilter:{SHOW_ELEMENT:1,FILTER_ACCEPT:1,FILTER_REJECT:2},
    deniedPageRoot:()=>false,SKIP_SELECTOR:'script',deniedPageArea:'[hidden]'
  });
  assert.equal(collect().length,0);
  assert.equal(collect({closest:s=>s==='[data-vlr-block]'?registered:null}).length,0);
  assert.equal(walks,1);
});

test('chat treats only real reader segments as transparent and preserves original matching children',()=>{
  const f=fixture();
  const shared=readFileSync(new URL('../dom-changes.js',import.meta.url),'utf8');
  vm.runInContext(shared+part('const isSegment = element =>','globalThis.__vocalumeReaderInternals =')+
    'globalThis.__vocalumeReaderInternals={isSegment};',f.env);
  const dom=f.env.VocaLumeDomChanges;
  const foreign=f.node('span');
  foreign.setAttribute('data-vlr-seg','');
  assert.equal(dom.readerSegment(foreign),false);
  assert.equal(dom.readerSegment(f.spans[0]),true);
  f.host.closest=s=>s==='.original'?f.host:null;
  const rows=dom.messageRoots([...f.spans,foreign],'.original');
  assert.equal(rows.length,2);
  assert.equal(rows[0],f.host);assert.equal(rows[1],foreign);
  const link=f.node('a');
  f.spans[0].children=[link];f.host.children=f.spans;
  assert.equal(dom.hasMessageChild(f.host,child=>child===link),true);
  assert.equal(dom.hasMessageChild(f.host,child=>child===f.spans[0]),false);
});

for (const returned of [false,true]) test('a connected output moved by a card renderer stays with the site, returned='+returned,()=>{
  const f=fixture(); f.deliver();
  const el=f.spans[0], entry=f.page.blocks.get(el), line=f.node('span'), other=f.node('aside');
  line.setAttribute('data-vlr','');
  line.append(f.text('譯文'));
  const source=el.textContent;
  el.append(line);
  f.deliver();
  Object.assign(f.page,{done:1,failed:0});
  Object.assign(entry,{state:'done',source,output:line,outputText:line.textContent});
  f.env.blockSource=()=>source;
  other.append(line);
  if (returned) el.append(line);
  f.deliver();
  assert.equal(line.isConnected,true);
  assert.equal(line.parentNode,returned?el:other);
  assert.equal(entry.output,returned?line:null);
  assert.equal(entry.state,returned?'done':'failed');
  assert.deepEqual([f.page.done,f.page.failed],returned?[1,0]:[0,1]);
  assert.equal(f.calls.length,0);
  assert.equal(f.timers.length,0);
});
