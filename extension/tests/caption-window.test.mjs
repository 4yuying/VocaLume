import {test} from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import fs from 'node:fs';
function loadingWindow(){
 let finish;
 const writes=[];
 const node=()=>({classList:{add(){}},style:{setProperty(k,v){this[k]=v;}},dataset:{},append(){},replaceChildren(){},addEventListener(){}});
 const root=node(),window={innerWidth:700,innerHeight:400};
 const chrome={storage:{local:{get:()=>new Promise(resolve=>{finish=resolve;}),set:async v=>writes.push(v)}}};
 vm.runInNewContext(fs.readFileSync(new URL('../caption-window.js',import.meta.url),'utf8'),{window,chrome,document:{createElement:node}});
 const panel=new window.JtlCaptionWindow(root,'rect');
 return {panel,root,writes,finish};
}

for(const action of ['pointerup','pointercancel','lostpointercapture','drag','reposition','dispose'])test('restore during a press: '+action,async()=>{
 const {panel,root,writes,finish}=loadingWindow(),events={};
 Object.assign(root,{parentElement:{},getBoundingClientRect:()=>({left:10,top:20,width:350,height:160}),
  addEventListener:(name,fn)=>events[name]=fn,removeEventListener:name=>delete events[name],setPointerCapture(){}});
 panel.begin({button:0,pointerId:1,clientX:50,clientY:60,target:{dataset:{}},preventDefault(){},stopPropagation(){}});
 finish({rect:{x:.1,y:.2,w:.65,h:.4}});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(root.style.width,undefined);
 if(action==='dispose')panel.dispose();
 if(action==='drag')events.pointermove({pointerId:1,clientX:80,clientY:85});
 if(action==='reposition')panel.place({x:.25,y:.1,w:.8,h:.2});
 (events[action]||events.pointerup)?.({pointerId:1});
 assert.equal(root.style.width,action==='dispose'?undefined:action==='drag'?'50%':action==='reposition'?'80%':'65%');
 assert.equal(writes.length,action==='drag'?1:0);
});

test('a delayed style restore does not overwrite fresh font settings or write old preferences back',async()=>{
 const {panel,root,writes,finish}=loadingWindow();
 panel.apply({fontSize:29,chineseColor:'#fcdc14'});
 finish({subtitleSettings:{fontSize:16,chineseColor:'#222222'},captionStyleV34:false,rect:{x:0,y:.05,w:.72,h:.25}});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(root.style['--jtl-size'],'29px');
 assert.equal(root.style['--jtl-zh'],'#fcdc14');
 assert.equal(root.style.width,'72%');
 assert.equal(writes.length,0);
});

test('a caption moved during startup takes precedence over an old stored position without losing the font',async()=>{
 const {panel,root,finish}=loadingWindow();
 panel.place({x:.1,y:.2,w:.65,h:.4});
 finish({subtitleSettings:{fontSize:24},captionStyleV34:true,rect:{x:0,y:.05,w:.72,h:.25}});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(root.style.width,'65%');
 assert.equal(root.style.top,'20%');
 assert.equal(root.style['--jtl-size'],'24px');
});

test('drag and edge resize stay within viewport and save proportional position',async()=>{
 const handlers={};let saved,storageChanged;const styles={};
 const node=()=>({classList:{add(){}},style:{setProperty(k,v){styles[k]=v;}},dataset:{},append(){},replaceChildren(){}});
 const root={...node(),parentElement:{getBoundingClientRect:()=>({left:0,top:0,width:1000,height:600})},getBoundingClientRect:()=>({left:100,top:100,width:500,height:300}),addEventListener:(name,fn)=>handlers[name]=fn,removeEventListener:name=>delete handlers[name],setPointerCapture(){}};
 const window={innerWidth:1000,innerHeight:600};const chrome={storage:{onChanged:{addListener(fn){storageChanged=fn;}},local:{get:async()=>({}),set:async v=>saved=v}}};
 vm.runInNewContext(fs.readFileSync(new URL('../caption-window.js',import.meta.url),'utf8'),{window,chrome,document:{createElement:node}});
 const panel=new window.JtlCaptionWindow(root,'rect');await Promise.resolve();
 panel.render([]);assert.equal(styles.visibility,'hidden');
  panel.apply({captionOpacity:45});assert.equal(styles.opacity,'0.45');
 const pointer=(side='')=>({button:0,pointerId:1,clientX:100,clientY:100,target:{dataset:{side}},preventDefault(){},stopPropagation(){}});
 panel.begin(pointer());handlers.pointermove({clientX:2000,clientY:2000});handlers.pointerup();
 assert.equal(saved.rect.x,.5);assert.equal(saved.rect.y,.5);assert.equal(root.style.left,'50%');
 panel.begin(pointer('se'));handlers.pointermove({clientX:500,clientY:250});handlers.pointerup();assert.equal(saved.rect.w,.9);assert.equal(saved.rect.h,.75);
 panel.place(saved.rect);assert.equal(root.style.width,'90%');assert.equal(root.style.height,'75%');
});

test('hover hiding tracks the full caption rectangle and releases it on exit', async () => {
 const listeners = new Map(), classes = new Set();
 const window = {
  addEventListener(name, listener, {signal}) {
   listeners.set(name, listener);
   signal.addEventListener('abort', () => listeners.delete(name), {once:true});
  },
  requestAnimationFrame: queueMicrotask
 };
 const node = () => ({
  children: [], style: {setProperty() {}}, dataset: {},
  append(...children) { this.children.push(...children); },
  replaceChildren() { this.children.length = 0; },
  insertBefore(child, reference) {
   const index = reference ? this.children.indexOf(reference) : this.children.length;
   this.children.splice(index, 0, child);
  },
  removeChild(child) { this.children.splice(this.children.indexOf(child),1); }
 });
 const root = {
  ...node(), isConnected: true, matches: () => false,
  addEventListener() {},
  getBoundingClientRect: () => ({left:100,top:50,right:400,bottom:250,width:300,height:200}),
  classList: {add: name => classes.add(name), toggle: (name, active) => active ? classes.add(name) : classes.delete(name)}
 };
 const chrome = {storage: {local: {get: async () => ({captionStyleV34: true}), set: async () => {}}}};
 const Observer=class{observe(){}disconnect(){}};
 vm.runInNewContext(fs.readFileSync(new URL('../caption-window.js',import.meta.url),'utf8'), {
  window, chrome, document: {createElement:node, addEventListener(){}}, AbortController, ResizeObserver:Observer, MutationObserver:Observer
 });
 const panel = new window.JtlCaptionWindow(root, 'rect');
 await Promise.resolve();
 panel.render([{original:'字幕', translated:'測試'}]);
 assert.equal(listeners.has('pointermove'),false);
 panel.apply({hideOnHover:true});
 await Promise.resolve();
 const move = (clientX, clientY, altKey=false) => listeners.get('pointermove')({clientX,clientY,altKey,pointerType:'mouse'});
 move(410,240); // Near an empty corner of the box, away from its text.
 assert.equal(classes.has('jtl-pointer-hidden'),true);
 panel.render([{original:'次の文',translated:'下一句'}]);
 assert.equal(classes.has('jtl-pointer-hidden'),true,'new captions stay hidden under a stationary pointer');
 move(415,240);
 assert.equal(classes.has('jtl-pointer-hidden'),true,'movement within the exit margin does not flicker');
 move(419,240);
 assert.equal(classes.has('jtl-pointer-hidden'),false);
 move(100,50,true);
 assert.equal(classes.has('jtl-pointer-hidden'),false,'Alt allows dragging near the box');
 move(100,50);
 assert.equal(classes.has('jtl-pointer-hidden'),true);
 listeners.get('pointerout')({relatedTarget:null,pointerType:'mouse'});
 assert.equal(classes.has('jtl-pointer-hidden'),false);
 move(390,240);
 panel.render([]);
 assert.equal(classes.has('jtl-pointer-hidden'),false);
 panel.dispose();
 assert.equal(listeners.size,0);
});

test('subtitle typography follows the audio languages on row reuse, without editing punctuation', async () => {
 const node=()=>({
  children:[],style:{setProperty(){}},dataset:{},classList:{add(){},toggle(){}},addEventListener(){},
  append(...nodes){this.children.push(...nodes);},replaceChildren(){this.children=[];},
  insertBefore(child){this.children.push(child);},removeAttribute(key){delete this[key];}
 });
 const window={},chrome={storage:{local:{get:async()=>({captionStyleV34:true})}}};
 vm.runInNewContext(fs.readFileSync(new URL('../caption-window.js',import.meta.url),'utf8'),{window,chrome,document:{createElement:node}});
 const panel=new window.JtlCaptionWindow(node(),'rect');
 await Promise.resolve();
 const words={original:'曇り、のち雨。',translated:'早上多雲，下午下雨。'};
 const check=(sourceLanguage,targetLanguage,from,to)=>{
  panel.render([{...words,sourceLanguage,targetLanguage}]);
  const r=panel.rows[0];
  assert.equal(r.original.lang,from);assert.equal(r.translated.lang,to);
  assert.equal(r.original.children[0].textContent,words.original);
  assert.equal(r.translated.children[0].textContent,words.translated);
  assert.equal(panel.rows.length,1);
 };
 check('ja','zh','ja','zh-Hant-TW');
 const pair=panel.rows[0].pair;
 check('zh','ja','zh-Hant-TW','ja');
 assert.equal(panel.rows[0].pair,pair);
 check('yue','zh','yue','zh-Hant-TW');
 check('ja','yue','ja','yue');
 check('ko','en','ko','en');
 check('en','zh-CN','en','zh-CN');
 check('ja ','bad tag',undefined,undefined);
 panel.dispose();
});

function captionNode(){
 return ({
  children:[],dataset:{},style:{setProperty(k,v){this[k]=v;},removeProperty(k){delete this[k];}},classList:{add(){},toggle(){}},addEventListener(){},
  append(...nodes){this.children.push(...nodes);},replaceChildren(){this.children=[];},scrollHeight:300,clientHeight:50,scrollTop:0,
  insertBefore(child,reference){
   if(child===reference)return;
   const old=this.children.indexOf(child);
   if(old!==-1)this.children.splice(old,1);
   const at=reference==null?this.children.length:this.children.indexOf(reference);
   assert.notEqual(at,-1);
   this.children.splice(at,0,child);
  },
  removeChild(child){
   const i=this.children.indexOf(child);
   assert.notEqual(i,-1);
   this.children.splice(i,1);
  },
  removeAttribute(key){delete this[key];}
 });
}

test('single and grouped captions compare display fields without serializing repeated rows', async () => {
 let serialized=0;
 const window={},chrome={storage:{local:{get:async()=>({})}}};
 vm.runInNewContext(fs.readFileSync(new URL('../caption-window.js',import.meta.url),'utf8'),{
  window,chrome,document:{createElement:captionNode},
  JSON:{stringify(...args){serialized++;return JSON.stringify(...args);}}
 });
 const panel=new window.JtlCaptionWindow(captionNode(),'rect');
 await Promise.resolve();
 const first={original:'同じ',translated:'相同',sourceLanguage:'ja',targetLanguage:'zh'};
 panel.render([first]);
 const initial=panel.rows[0];
 assert.equal(initial.translated.children[0].textContent,'相同');
 const rows=[first,{...first},{original:'未完',pending:true},{original:'最後',translated:'末句'}];
 panel.render(rows);
 const before=[...panel.rows];
 assert.equal(before[0],initial);
 assert.notEqual(before[0],before[1]);
 let reads=0;
 Object.defineProperty(panel.lines,'scrollHeight',{get(){reads++;return 300;}});
 serialized=0;
 panel.render(rows.map((row,i)=>({...row,id:i+10,updatedAt:10,expiresAt:13})));
 assert.equal(serialized,0);
 assert.equal(reads,0);
 for(const [i,row] of before.entries())assert.equal(panel.rows[i],row);
 const status=before[2].status;
 panel.render([rows[3],rows[1],{...rows[2],failed:true},rows[0]]);
 assert.equal(panel.rows[0],before[3]);
 assert.equal(panel.rows[1],before[1]);
 assert.equal(panel.rows[3],before[0]);
 assert.notEqual(panel.rows[2].status,status);
 assert.match(panel.rows[2].status.textContent,/重試/);
 panel.render([{...first,translated:'更新'}]);
 assert.equal(panel.rows[0].translated.children[0].textContent,'更新');
 panel.render([]);
 assert.equal(panel.lines.children.length,0);
 panel.render([first]);
 assert.equal(panel.rows[0].original.children[0].textContent,'同じ');
 panel.dispose();
});

test('live preset and local font changes keep the same rows, content and scroll position', async () => {
 const node=captionNode;
 const window={},chrome={storage:{local:{get:async()=>({captionStyleV34:true})}}};
 const faces=new Set();
 class FontFace{constructor(name,source){this.name=name;this.source=source;}}
 const context={window,chrome,FontFace,crypto:{getRandomValues:()=>[11,12,13]},document:{createElement:node,fonts:faces}};
 for(const script of ['caption-fonts.js','caption-window.js']){
  vm.runInNewContext(fs.readFileSync(new URL('../'+script,import.meta.url),'utf8'),context);
 }
 const panel=new window.JtlCaptionWindow(node(),'rect');
 await Promise.resolve();
 const rows=[{original:'ここで、止めて。',translated:'請在這裡，停下來。',sourceLanguage:'ja',targetLanguage:'zh'},
             {original:'Hello',translated:'你好，朋友。',sourceLanguage:'en',targetLanguage:'zh'}];
 panel.render(rows);
 panel.lines.scrollTop=12;
 const first=panel.rows[0],last=panel.rows[1],text=first.translated.children[0];
 assert.match(first.translated.style['font-family'], /PingFang TC/);
 panel.apply({sourceFont:'serif',translatedFont:'kai'});
 assert.match(first.original.style['font-family'],/Mincho/);
 assert.match(last.original.style['font-family'],/Georgia/);
 assert.match(last.translated.style['font-family'],/Kaiti TC/);
 assert.equal(panel.lines.scrollTop,12);
 panel.apply({sourceFont:'mono',translatedFont:'local:Special Font'});
 assert.equal(faces.size,1);
 assert.match([...faces][0].source,/^local\("Special Font"\)/);
 assert.doesNotMatch(first.translated.style['font-family'],/Special Font|url/);
 assert.match(first.translated.style['font-family'],/VocaLume-11-12-13/);
 panel.apply({sourceFont:'auto',translatedFont:'local:fake")url(x)'});
 assert.equal(faces.size,0);
 assert.equal(first.original.style['font-family'],undefined);
 assert.match(first.translated.style['font-family'],/PingFang TC/);
 panel.render(rows);
 assert.equal(first,panel.rows[0]);
 assert.equal(first.translated.children[0],text);
 assert.equal(text.textContent,rows[0].translated);
 panel.apply({sourceFont:'serif',translatedFont:'kai'});
 panel.render([{...rows[0],sourceLanguage:'yue',targetLanguage:'ja'}]);
 assert.equal(panel.lines.children.length,1);
 assert.equal(panel.lines.children[0],first.pair);
 assert.equal(panel.rows[0].original.lang,'yue');
 assert.match(panel.rows[0].original.style['font-family'],/Songti TC/);
 panel.render([{...rows[0],sourceLanguage:'ko',targetLanguage:'yue'}]);
 assert.match(panel.rows[0].original.style['font-family'],/Batang/);
 assert.equal(panel.rows[0].translated.lang,'yue');
 assert.match(panel.rows[0].translated.style['font-family'],/Kaiti TC/);
 panel.apply({translatedFont:'local:Some Font'});
 panel.dispose();
 assert.equal(faces.size,0);
});

test('rolling edits preserve duplicate pairs and order without rebuilding a row Set', () => {
 let rowSets=0;
 class ObservedSet extends Set {
  constructor(values){super(values);if(Array.isArray(values))rowSets++;}
 }
 const window={},chrome={storage:{local:{get:async()=>({})}}};
 vm.runInNewContext(fs.readFileSync(new URL('../caption-window.js',import.meta.url),'utf8'),{
  window,chrome,Set:ObservedSet,document:{createElement:captionNode}
 });
 const view=new window.JtlCaptionWindow(captionNode(),'rect');
 const a={original:'本日',translated:'今天'},b={original:'明日',translated:'明天'};
 const draft={original:'予定',pending:true},done={original:'予定',translated:'行程'};
 view.render([a,b,a,draft]);
 const [first,second,third,last]=view.rows;
 rowSets=0;
 view.lines.scrollTop=18;
 view.render([a,b,a,done]);
 assert.equal(view.rows[3],last);
 assert.equal(last.translated.children[0].textContent,'行程');
 assert.equal(last.status,null);
 assert.equal(view.lines.scrollTop,18);
 view.render([b,a,a,done]);
 for(const [i,item] of [second,first,third,last].entries())assert.equal(view.lines.children[i],item.pair);
 view.lines.scrollTop=250;
 view.render([done,a,a,draft]);
 assert.equal(view.lines.children.length,4);
 assert.equal(view.lines.children[0],last.pair);
 assert.equal(view.lines.children[1],first.pair);
 assert.equal(view.lines.children[2],third.pair);
 assert.ok(!view.lines.children.includes(second.pair));
 assert.notEqual(view.rows[3],last);
 assert.equal(view.rows[3].status.textContent,'正在聆聽／翻譯…');
 assert.equal(view.lines.scrollTop,300);
 assert.equal(rowSets,0);
 view.dispose();
});
