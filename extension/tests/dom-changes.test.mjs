import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('../dom-changes.js', import.meta.url), 'utf8');

test('scan batches inspect only added subtrees and changed ancestors, skipping extension UI', () => {
  let observe, active = true, pageQueries = 0, subtreeQueries = 0, observing = false;
  const scheduled = [], scans = [];
  const document = { documentElement: {}, querySelectorAll() { pageQueries++; return []; } };
  const context = vm.createContext({
    document,
    MutationObserver: class { constructor(callback) { observe = callback; } observe() { observing = true; } disconnect() { observing = false; } },
    setTimeout: callback => scheduled.push(callback)
  });
  vm.runInContext(source, context);
  const { observe: observePage, select } = context.VocaLumeDomChanges;
  const element = (name, { parentElement, message = false, owned = false } = {}) => ({
    name, nodeType: 1, parentElement, isConnected: true, descendants: [],
    matches(selector) { return selector === '.message' && message; },
    closest(selector) {
      if (selector.includes('jtl-') && owned) return this;
      return this.matches(selector) ? this : parentElement?.closest(selector);
    },
    querySelectorAll(selector) { subtreeQueries++; return this.descendants.filter(node => node.matches(selector)); }
  });
  const container = element('chat history');
  const existing = element('recycled', { parentElement: container, message: true });
  const added = element('inserted wrapper', { parentElement: container });
  const newest = element('new message', { parentElement: added, message: true });
  const translatorUi = element('our overlay', { parentElement: container, owned: true });
  added.descendants.push(newest);
  const children = (target, addedNodes = [], removedNodes = []) => ({ type: 'childList', target, addedNodes, removedNodes });
  const watcher = observePage(scope => scans.push(Array.from(select(scope, '.message'), node => node.name)), { active: () => active });
  observe([children(container, [translatorUi]), children(container, [], [translatorUi]), {
    type: 'characterData', target: { nodeType: 3, parentElement: translatorUi }
  }]);
  assert.equal(scheduled.length, 0, 'our own captions and statuses do not trigger a scan');
  observe([children(container, [added]), children(added, [newest])]);
  observe([{ type: 'characterData', target: { nodeType: 3, parentElement: existing } }]);
  assert.equal(scheduled.length, 1);
  scheduled.shift()();
  assert.deepEqual(scans, [['recycled', 'new message']]);
  assert.equal(pageQueries, 0);
  assert.equal(subtreeQueries, 1, 'a child inserted with its parent is not searched twice');
  assert.equal(observing,true);
  active = false;
  watcher.sync();
  assert.equal(observing,false,'disabled translation disconnects the observer');
  observe([children(container, [added])]);
  assert.equal(scheduled.length, 0, 'disabled translation does not queue page work');
});

test('live chat colors only change owned lines, including late arrivals and reset', () => {
  const lines = [];
  const context = vm.createContext({document:{querySelectorAll:()=>lines}});
  vm.runInContext(source,context);
  const paint = context.VocaLumeDomChanges.chatColors('.jtl-translation');
  function line() {
    const style = {setProperty(k,v,p){assert.equal(p,'important');this[k]=v},removeProperty(k){delete this[k]}};
    lines.push({style});return lines.at(-1);
  }
  const other=line(),a=line();
  paint.attach(a);
  assert.equal(a.style.color,undefined);
  paint.update('#aabbcc');
  assert.equal(a.style.color,'#aabbcc');
  assert.equal(other.style.color,undefined);
  const b=line();paint.attach(b);
  assert.equal(b.style.color,'#aabbcc');
  paint.update('red!important');
  assert.equal(a.style.color,undefined);
  paint.update('#000000');paint.update(null);
  assert.equal(b.style.color,undefined);
});

test('reader previews and removal do not wake chat, including a mixed delivery with a source edit',()=>{
  let deliver;
  const timers=[], seen=[];
  const context=vm.createContext({document:{documentElement:{}},
    MutationObserver:class{constructor(cb){deliver=cb;}observe(){}},
    setTimeout:fn=>timers.push(fn)});
  vm.runInContext(source,context);
  context.VocaLumeDomChanges.observe(scope=>seen.push(...scope.changed),{extraUi:'.vlr-tr[data-vlr]'});
  const owner={nodeType:1,closest:s=>s.includes('[data-vlr-block]')?owner:null};
  const line={nodeType:1,closest:s=>s.includes('.vlr-tr[data-vlr]')?line:owner.closest(s)};
  const edit=parentElement=>({type:'characterData',target:{nodeType:3,parentElement}});
  deliver([{type:'childList',target:owner,addedNodes:[line],removedNodes:[]},edit(line),
    {type:'childList',target:owner,addedNodes:[],removedNodes:[line]}]);
  assert.equal(timers.length,0);
  deliver([edit(line),edit(owner),edit(owner)]);
  assert.equal(timers.length,1);
  timers.shift()();
  assert.deepEqual(seen,[owner]);
});

test('empty rendered text never falls back to hidden content, and masked text is not inspected',()=>{
  const env={getComputedStyle:n=>({visibility:'visible',display:'block',opacity:'1',...n.style})};
  vm.runInNewContext(source,env);
  const read=env.VocaLumeDomChanges.sourceText;
  const blank={innerText:'',get textContent(){throw Error('hidden fallback');}};
  assert.equal(read(blank),'');
  const blocked={get innerText(){throw Error('text inspected before visibility');}};
  for(const style of [{display:'none'},{visibility:'hidden'},{contentVisibility:'hidden'},
    {opacity:'0'},{fontSize:'0px'},{color:'rgba(0, 0, 0, 0)'},{webkitTextSecurity:'disc'},{clipPath:'inset(50%)'}]){
    blocked.style=style;
    assert.equal(read(blocked),'');
  }
  blocked.style={};
  blocked.checkVisibility=()=>false;
  assert.equal(read(blocked),'');
  const ordinary='朝の港で会おう。';
  assert.equal(read({innerText:ordinary}),ordinary);
});

test('automatic chat and reader use the same sensitive text decisions, without rewriting public text',()=>{
  const reader=readFileSync(new URL('../reader/content.js',import.meta.url),'utf8');
  const a=reader.indexOf('const restrictedText ='),b=reader.indexOf('function concealedText(',a);
  assert.ok(a>0&&b>a);
  const restricted=vm.runInNewContext(reader.slice(a,b)+'privateText');
  const env={};
  vm.runInNewContext(source,env);
  const read=env.VocaLumeDomChanges.sourceText;
  for(const s of ['今日は午後に会いましょう。','明日は１０時です。','確認番号：１２３４','認\u200b証コードです。',
    '通知先は例＠example.testです','one-time code: １２３４','朝の会は１２時です。']){
    assert.equal(read({innerText:s}),restricted(s)?'':s);
    assert.equal(read({innerText:s},false),s);
  }
});

test('visible links stay in order while reader UI, drafts, hidden content and status text stay out',()=>{
  const env={getComputedStyle:n=>({visibility:'visible',display:n.concealed?'none':'inline'})};
  vm.runInNewContext(source,env);
  const read=env.VocaLumeDomChanges.sourceText;
  const text=nodeValue=>({nodeType:3,nodeValue});
  const part=(tagName,...childNodes)=>({nodeType:1,tagName,childNodes,matches:()=>false});
  const bad={nodeType:3,get nodeValue(){throw Error('excluded subtree');}};
  const hidden=part('SPAN',bad); hidden.concealed=true;
  const line=part('DIV',bad); line.matches=s=>s.includes('.jtl-translation');
  const own=part('SPAN',bad); own.matches=s=>s.includes('[data-vlr]');
  const link=part('A',text('港'));
  const row=part('P',text('朝は'),link,hidden,own,line,text('へ。'));
  row.firstElementChild=link;
  row.querySelector=()=>null;
  assert.equal(read(row),'朝は港へ。');
  row.querySelector=s=>s.includes('[contenteditable]')?{}:null;
  assert.equal(read(row),'');
  assert.equal(read(row,false),'');
});

test('single text replacements use only the original owned by the same block and route',()=>{
  const env={location:{href:'https://audit.example.test/first'}};
  vm.runInNewContext(source,env);
  const read=env.VocaLumeDomChanges.sourceText;
  const text={nodeType:3,nodeValue:'早安。'};
  const row={hasAttribute:k=>k==='data-vlr-block',parentNode:{},firstChild:text,lastChild:text,
    get innerText(){return text.nodeValue;}};
  const slot={node:text,parent:row,block:row,host:row.parentNode,original:'おはようございます。',written:text.nodeValue};
  const entry={run:1,source:slot.original,swaps:[{slots:[slot]}]};
  const page={active:true,mode:'replace',route:env.location.href,run:1,blocks:new Map([[row,entry]])};
  env.__vocalumeReaderInternals={page};
  assert.equal(read(row),slot.original);
  row.inert=true;
  assert.equal(read(row),'');
  row.inert=false;
  text.nodeValue='また会いましょう。';
  assert.equal(read(row),text.nodeValue);
  text.nodeValue=slot.written;
  row.parentNode={};
  assert.equal(read(row),text.nodeValue);
  row.parentNode=slot.host;
  env.location.href='https://audit.example.test/second';
  assert.equal(read(row),text.nodeValue);
});

test('area and OCR mounts stay idle, while a source edited in the same delivery still scans',()=>{
  let deliver;
  const timers=[],batches=[];
  const env={document:{documentElement:{}},
    MutationObserver:class{constructor(cb){deliver=cb;}observe(){}},
    setTimeout(fn,delay){timers.push({fn,delay});}};
  vm.runInNewContext(source,env);
  const api=env.VocaLumeDomChanges;
  api.observe(scope=>batches.push(scope),{extraUi:api.readerUi});
  const parent={nodeType:1,isConnected:true,closest:()=>null};
  const own=selector=>({nodeType:1,closest:s=>s.includes(selector)?{}:null});
  const ui=[own('vocalume-reader-area[data-vlr]'),own('iframe[data-vlr]')];
  const mutation=(addedNodes,removedNodes)=>({type:'childList',target:parent,addedNodes,removedNodes});
  for(let i=0;i<25;i++)deliver([mutation(ui,[]),mutation([],ui)]);
  assert.equal(timers.length,0);
  deliver([mutation(ui,[{nodeType:3,parentElement:null}])]);
  assert.deepEqual(timers.map(t=>t.delay),[250]);
  timers.shift().fn();
  assert.equal(batches[0].changed.has(parent),true);
  assert.equal(batches[0].removed,false,'a text replacement is not a detached post');
  assert.equal(batches[0].added.size,0);
  deliver([mutation([],[{nodeType:1,closest:()=>null}])]);
  timers.shift().fn();
  assert.equal(batches[1].removed,true);
});

test('one ancestor walk serves every selector, including after a cancelled hidden batch',()=>{
  let deliver,visibility,reads=0,scans=0,queries=0;
  const timers=new Map(),document={documentElement:{},addEventListener(name,fn){visibility=fn;}};
  const env={document,MutationObserver:class{constructor(cb){deliver=cb;}observe(){}disconnect(){}},
    setTimeout(fn){timers.set(fn,fn);return fn;},clearTimeout(fn){timers.delete(fn);}};
  vm.runInNewContext(source,env);
  const api=env.VocaLumeDomChanges;
  const element=parent=>({nodeType:1,isConnected:true,get parentElement(){reads++;return parent;},
    closest:()=>null,matches:()=>false,querySelectorAll(){queries++;return [];}});
  const root=element(null),leaf=element(root);
  const record={type:'childList',target:root,addedNodes:[root,leaf],removedNodes:[]};
  api.observe(scope=>{
    scans++;
    for(const selector of ['h1','p','.message','textarea','button','span'])api.select(scope,selector);
  });
  deliver([record]);
  document.hidden=true;visibility();
  assert.equal(timers.size,0);
  document.hidden=false;visibility();
  deliver([record,record]);
  assert.equal(timers.size,1);
  timers.keys().next().value();
  assert.equal(scans,1);
  assert.equal(reads,2,'each nested addition needs a single parent check for the entire batch');
  assert.equal(queries,6,'only the outer root is searched for each selector');
});
