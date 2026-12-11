import {test} from 'node:test';import assert from 'node:assert/strict';import vm from 'node:vm';import fs from 'node:fs';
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

test('an in-player caption box drags within the player and keeps its own saved rectangle',async()=>{
 const handlers={};const saved={};const styles={};
 const node=()=>({classList:{add(){}},style:{setProperty(k,v){styles[k]=v;}},dataset:{},append(){},replaceChildren(){}});
 const parent={getBoundingClientRect:()=>({left:200,top:100,width:800,height:400})};
 const root={...node(),parentElement:parent,getBoundingClientRect:()=>({left:300,top:200,width:400,height:100}),addEventListener:(name,fn)=>handlers[name]=fn,removeEventListener:name=>delete handlers[name],setPointerCapture(){}};
 const store={youtubeCaptionRect:{x:.1,y:.1,w:.5,h:.5}};
 const window={innerWidth:1600,innerHeight:900};
 const chrome={storage:{local:{get:async key=>typeof key==='string'?{[key]:store[key]}:Object.fromEntries(key.map(k=>[k,store[k]])),set:async v=>Object.assign(saved,v)}}};
 vm.runInNewContext(fs.readFileSync(new URL('../caption-window.js',import.meta.url),'utf8'),{window,chrome,document:{createElement:node}});
 const panel=new window.JtlCaptionWindow(root,'youtubePlayerCaptionRect',{relativeToParent:true});await Promise.resolve();
 assert.equal(root.style.left,undefined,'no rectangle saved for the player yet');
 const pointer={button:0,pointerId:1,clientX:300,clientY:200,target:{dataset:{side:''}},preventDefault(){},stopPropagation(){}};
 panel.begin(pointer);handlers.pointermove({clientX:500,clientY:2000});handlers.pointerup();
 // Box moved 200px right inside an 800x400 player at (200,100): x=(100+200)/800, clamped to the bottom.
 assert.equal(saved.youtubePlayerCaptionRect.x,.375);
 assert.equal(saved.youtubePlayerCaptionRect.y,.75);
 assert.equal(saved.youtubeCaptionRect,undefined);
 // Leaving the player restores the viewport rectangle.
 panel.useFrame('youtubeCaptionRect',false);await Promise.resolve();await Promise.resolve();
 assert.equal(root.style.left,'10%');
 panel.resetPlacement();
 assert.equal(root.style.left,'');
});

test('a fixed in-player box ignores saved rectangles and dragging, and marks lines awaiting translation',async()=>{
 const handlers={};const saved={};const styles={};
 const classes=()=>{const set=new Set();return {set,add:name=>set.add(name),toggle:(name,on)=>on?set.add(name):set.delete(name)};};
 const node=()=>({classList:classes(),children:[],style:{setProperty(k,v){styles[k]=v;}},dataset:{},
  append(...items){this.children.push(...items);},replaceChildren(){this.children.length=0;},
  insertBefore(item){this.children.push(item);},removeChild(){}});
 const parent={getBoundingClientRect:()=>({left:200,top:100,width:800,height:400})};
 const root={...node(),parentElement:parent,getBoundingClientRect:()=>({left:300,top:200,width:400,height:100}),addEventListener:(name,fn)=>handlers[name]=fn,removeEventListener:name=>delete handlers[name],setPointerCapture(){}};
 const store={youtubePlayerCaptionRect:{x:.1,y:.1,w:.5,h:.5}};
 const window={innerWidth:1600,innerHeight:900};
 const chrome={storage:{local:{get:async key=>typeof key==='string'?{[key]:store[key]}:Object.fromEntries(key.map(k=>[k,store[k]])),set:async v=>Object.assign(saved,v)}}};
 vm.runInNewContext(fs.readFileSync(new URL('../caption-window.js',import.meta.url),'utf8'),{window,chrome,document:{createElement:node}});
 const panel=new window.JtlCaptionWindow(root,'youtubePlayerCaptionRect',{relativeToParent:true,fixed:true});
 await Promise.resolve();await Promise.resolve();
 assert.equal(root.style.left,undefined,'the stylesheet centres the box; no saved rectangle');
 let prevented=false;
 panel.begin({button:0,pointerId:1,clientX:300,clientY:200,target:{dataset:{side:''}},preventDefault(){prevented=true;},stopPropagation(){}});
 assert.equal(prevented,false,'pointer events are left to the video');
 assert.equal(handlers.pointermove,undefined);
 assert.equal(saved.youtubePlayerCaptionRect,undefined);
 panel.lines.scrollHeight=0;panel.lines.scrollTop=0;panel.lines.clientHeight=0;
 panel.render([{original:'こんにちは',translated:'你好'},{original:'次',pending:true}]);
 const [done,waiting]=panel.lines.children;
 assert.equal(done.classList.set.has('jtl-awaiting'),false);
 assert.equal(waiting.classList.set.has('jtl-awaiting'),true,'the CC style keeps the previous line until this one is translated');
 // Back on a page without the player, the saved viewport rectangle applies again.
 store.youtubeCaptionRect={x:.2,y:.2,w:.5,h:.5};
 panel.useFrame('youtubeCaptionRect',false,false);await Promise.resolve();await Promise.resolve();
 assert.equal(root.style.left,'20%');
});

test('the in-player captions use a centred, click-through YouTube CC style that clears the control bar',()=>{
 const css=fs.readFileSync(new URL('../content.css',import.meta.url),'utf8').replace(/\s+/g,' ');
 const rule=selector=>css.match(new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+' ?\\{([^}]*)\\}'))?.[1]??'';
 const box=rule('#movie_player>#jtl-subtitles.jtl-in-player.jtl-caption-window');
 assert.match(box,/left:var\(--vocalume-video-center,50%\)!important/);
 assert.match(box,/transform:translateX\(-50%\)!important/);
 assert.match(box,/width:fit-content!important/);
 assert.match(box,/max-width:calc\(var\(--vocalume-video-width,100%\) \* \.82\)!important/);
 assert.match(box,/background:transparent!important/);
 assert.match(box,/pointer-events:none!important/);
 assert.match(box,/z-index:45!important/,'below .ytp-chrome-bottom (59) and the VocaLume panel');
 assert.match(rule('#movie_player:not(.ytp-autohide)>#jtl-subtitles.jtl-in-player.jtl-caption-window'),/bottom:max\(var\(--vocalume-bottom,6%\),var\(--vocalume-controls-clearance,64px\)\)!important/);
 assert.match(css,/#movie_player>#jtl-subtitles\.jtl-in-player \*\{pointer-events:none!important;\}/);
 assert.match(css,/#movie_player>#jtl-subtitles\.jtl-in-player \.jtl-resize\{display:none!important;\}/);
 assert.match(rule('#movie_player>#jtl-subtitles.jtl-in-player .jtl-lines'),/overflow:hidden!important;scrollbar-width:none!important/);
 assert.match(rule('#movie_player>#jtl-subtitles.jtl-in-player .jtl-pair'),/display:none/);
 assert.match(css,/\.jtl-pair:nth-last-child\(-n\+2\)\{display:block;\}/,'two sentences at most');
 assert.match(css,/\.jtl-pair:nth-last-child\(2\)\{opacity:\.78;/,'the previous sentence is softer');
 assert.match(rule('#movie_player>#jtl-subtitles.jtl-in-player :is(.jtl-spoken,.jtl-chinese)>span'),/background:var\(--jtl-bg,rgba\(8,8,8,\.75\)\)!important/,'the chosen background wins over page styles');
 assert.match(css,/\.jtl-pair\.jtl-awaiting \.jtl-spoken>span::after\{content:" …"/,'a quiet marker instead of a status line');
 assert.match(rule('#movie_player>#jtl-subtitles.jtl-in-player :is(.jtl-spoken,.jtl-chinese)'),/text-wrap:balance/,'no lone trailing character on its own pill');
 assert.match(rule('#movie_player>#jtl-subtitles.jtl-in-player :is(.jtl-spoken,.jtl-chinese)>span'),/box-decoration-break:clone/);
});

test('panel display choices become classes the stylesheet acts on',async()=>{
 const set=new Set();
 const node=()=>({classList:{add:name=>set.add(name),toggle:(name,on)=>on?set.add(name):set.delete(name)},style:{setProperty(){}},dataset:{},append(){},replaceChildren(){}});
 const root={...node(),addEventListener(){}};
 const window={};
 const chrome={storage:{local:{get:async()=>({captionStyleV34:true}),set:async()=>{}}}};
 vm.runInNewContext(fs.readFileSync(new URL('../caption-window.js',import.meta.url),'utf8'),{window,chrome,document:{createElement:node}});
 const panel=new window.JtlCaptionWindow(root,'rect');await Promise.resolve();
 panel.apply({textDisplay:'translation'});
 assert.ok(set.has('jtl-translation-only'));
 panel.apply({});
 assert.ok(!set.has('jtl-translation-only'),'bilingual by default');
 const css=fs.readFileSync(new URL('../caption-window.css',import.meta.url),'utf8')+fs.readFileSync(new URL('../content.css',import.meta.url),'utf8');
 assert.match(css,/\.jtl-caption-window\.jtl-translation-only \.jtl-spoken\{display:none!important\}/);
 assert.match(css,/#jtl-subtitles\.jtl-in-player\.jtl-translation-only \.jtl-pair\.jtl-awaiting\{display:none;\}/);
});

const loadBuffer=()=>{const window={};vm.runInNewContext(fs.readFileSync(new URL('../caption-window.js',import.meta.url),'utf8'),{window,chrome:{},document:{}});return window.JtlCaptionBuffer;};
const cue=(id,original,translated='',more={})=>({id,original,translated,pending:!translated,expiresAt:1e9,...more});
const texts=rows=>Array.from(rows,row=>row.translated||row.original);

test('the Original preset shows upstream\'s waiting text instead of the awaiting marker',async()=>{
 const node=()=>({classList:{set:new Set(),add(name){this.set.add(name);},toggle(name,on){on?this.set.add(name):this.set.delete(name);}},children:[],style:{setProperty(){}},dataset:{},textContent:'',
  append(...items){this.children.push(...items);},replaceChildren(...items){this.children=[...items];},insertBefore(item){this.children.push(item);},removeChild(){},setAttribute(){}});
 const root={...node(),parentElement:{},getBoundingClientRect:()=>({}),addEventListener(){},removeEventListener(){}};
 const window={innerWidth:1600,innerHeight:900};
 const chrome={storage:{local:{get:async()=>({}),set:async()=>{}}}};
 vm.runInNewContext(fs.readFileSync(new URL('../caption-window.js',import.meta.url),'utf8'),{window,chrome,document:{createElement:node}});
 const box=new window.JtlCaptionWindow(root,'youtubePlayerCaptionRect',{relativeToParent:true,fixed:true});
 await Promise.resolve();await Promise.resolve();
 box.lines.scrollHeight=0;box.lines.scrollTop=0;box.lines.clientHeight=0;
 box.apply({captionPreset:'original'});
 box.render([{original:'次',pending:true}]);
 assert.equal(box.rows[0].message,'正在聆聽／翻譯…');
 assert.equal(box.lines.children[0].classList.set.has('jtl-awaiting'),false);
 box.apply({captionPreset:'enhanced'});
 box.render([{original:'次の',pending:true}]);
 assert.equal(box.rows[0].message,'');
 assert.equal(box.lines.children[0].classList.set.has('jtl-awaiting'),true);
});

test('minimum hold is clamp(2500, characters x 180, 5500) ms',()=>{
 const Buffer=loadBuffer();
 assert.equal(Buffer.holdMs('短い'),2500);
 assert.equal(Buffer.holdMs('一'.repeat(20)),3600);
 assert.equal(Buffer.holdMs('一'.repeat(60)),5500);
});

test('a completed line stays above the next utterance instead of being replaced by a placeholder',()=>{
 const Buffer=loadBuffer(),buffer=new Buffer();
 // Background lines expire after 3 s; this 23-character line is held 4.14 s.
 const line='這是一句比較長的翻譯字幕，需要多一點時間閱讀喔';
 buffer.update(cue(1,'最初の文',line,{expiresAt:3}),0);
 buffer.update(cue(2,'次の文が始まり'),500);
 assert.deepEqual(texts(buffer.rows(500)),[line,'次の文が始まり'],'the earlier translation stays while the next is heard');
 assert.deepEqual(texts(buffer.rows(3300)),[line,'次の文が始まり'],'held past the background expiry for its minimum reading time');
 assert.equal(buffer.nextChange(3300),Buffer.holdMs(line));
 buffer.update(cue(2,'次の文が始まりました','下一句開始了',{expiresAt:10}),3400);
 assert.deepEqual(texts(buffer.rows(3400)),[line,'下一句開始了']);
 assert.deepEqual(texts(buffer.rows(Buffer.holdMs(line))),['下一句開始了'],'after its hold the earlier line leaves');
});

test('strictly two sentences: a new sentence pushes the previous top one off',()=>{
 const Buffer=loadBuffer(),buffer=new Buffer();
 buffer.update(cue(1,'一','第一句'),0);
 buffer.update(cue(2,'二','第二句'),100);
 assert.deepEqual(texts(buffer.rows(200)),['第一句','第二句']);
 buffer.update(cue(3,'三'),300);
 assert.deepEqual(texts(buffer.rows(300)),['第二句','三'],'never three lines');
 buffer.update(cue(3,'三','第三句'),400);
 buffer.update(cue(4,'四'),500);
 assert.deepEqual(texts(buffer.rows(500)),['第三句','四']);
});

test('the bottom sentence moves up when the next starts, and stays for its hold while nothing newer arrives',()=>{
 const Buffer=loadBuffer(),buffer=new Buffer();
 buffer.update(cue(1,'一','第一句',{expiresAt:1}),0);
 assert.deepEqual(texts(buffer.rows(2000)),['第一句'],'held past the background expiry');
 assert.deepEqual(texts(buffer.rows(2500)),[]);
});

test('an unfinished preview is replaced by the newer one, and YouTube captions revise one cue',()=>{
 const Buffer=loadBuffer(),buffer=new Buffer();
 buffer.update(cue(1,'あの'),0);buffer.update(cue(2,'あのね'),100);
 assert.deepEqual(texts(buffer.rows(100)),['あのね']);
 buffer.update(cue(5,'こんに','你',{source:'native'}),200);
 buffer.update(cue(6,'こんにちは','你好',{source:'native'}),300);
 assert.deepEqual(texts(buffer.rows(300)),['あのね','你好']);
 buffer.update({id:2,expired:true},400);
 assert.deepEqual(texts(buffer.rows(400)),['你好'],'an abandoned unfinished caption leaves');
});
