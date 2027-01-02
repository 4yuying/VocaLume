import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {shouldTranslateReading} from '../translation-guards.mjs';
const source=fs.readFileSync(new URL('../x-content.js',import.meta.url),'utf8');
const localize=source.slice(source.indexOf('  const pageUi'),source.indexOf('  const langLabel'));
test('disabling X cleans only controls created for our posts and composers',()=>{
 const make=()=>({isConnected:true,jtlSource:{},remove(){this.isConnected=false;}});
 const ownPost=make(),ownDraft=make(),host=make();
 const start=source.indexOf('  let translateOn='),stop=source.indexOf('\n  }',source.indexOf('  function setWebsiteText(',start))+4;
 const disable=vm.runInNewContext(source.slice(start,stop)+'\nsetWebsiteText',{
   websiteTextOptInEnabled:true,textEpoch:0,
   posts:new WeakMap([[ownPost.jtlSource,ownPost]]),composers:new WeakMap([[ownDraft.jtlSource,ownDraft]]),
   postControls:new Set([ownPost]),document:{querySelectorAll:()=>[ownPost,ownDraft,host]},scan(){}
 });
 disable(false);
 assert.equal(ownPost.isConnected,false);
 assert.equal(ownDraft.isConnected,false);
 assert.equal(host.isConnected,true);
});
const body={};const locate=vm.runInNewContext(source.slice(source.indexOf('  function composerToolbar'),source.indexOf('  function addComposer'))+'\ncomposerToolbar',{document:{body}});
for (const state of ['waiting','finished']) test('a recycled post drops its '+state+' translation until the next explicit click',async()=>{
 const controls=[], requests=[];
 const node={isConnected:true,textContent:'明日も来てください。',insertAdjacentElement(_,el){
  this.nextElementSibling=el;el.isConnected=true;controls.push(el);
 }};
 const document={createElement:()=>({children:[],classList:{add(){}},setAttribute(){},append(...children){this.children.push(...children);},remove(){this.isConnected=false;}})};
 const add=vm.runInNewContext(localize+source.slice(source.indexOf('  function addPost'),source.indexOf('  function installPanel'))+'\naddPost',{
  document,posts:new WeakMap(),postControls:new Set(),read:n=>n.textContent,matchesReadLanguage:text=>shouldTranslateReading(text,'ja','zh'),
  languageSettings:{readSource:'ja',readTarget:'zh'},langLabel:x=>x,button:(_,click)=>({click,classList:{add(){}},setAttribute(){}}),
  textEpoch:1,websiteTextOptInEnabled:true,direction:()=> 'ja-zh',message:request=>new Promise((resolve,reject)=>requests.push({request,resolve,reject}))
 });
 add(node);
 const old=controls[0].children[0].click();
 if(state==='finished'){requests[0].resolve('明天也要來。');await old;}
 node.textContent='今日はもう帰ります。';add(node);
 assert.equal(controls[0].isConnected,false);
 assert.equal(controls.length,2);
 assert.equal(requests.length,1);
 await controls[0].children[0].click();
 assert.equal(requests.length,1);
 const fresh=controls[1].children[0].click();
 assert.equal(requests[1].request.text,node.textContent);
 requests[1].resolve('今天要回家了。');await fresh;
 if(state==='waiting'){requests[0].reject(new Error('old'));await old;}
 assert.equal(controls[1].children[1].textContent,'今天要回家了。');
});

test('X offers reading translation for a Japanese sentence but not Chinese containing a kana name',()=>{
 const controls=[];
 const node=text=>({textContent:text,insertAdjacentElement(_,control){control.isConnected=true;controls.push(control);}});
 const document={createElement:()=>({children:[],classList:{add(){}},setAttribute(){},append(...children){this.children.push(...children);},remove(){this.isConnected=false;}})};
 const add=vm.runInNewContext(localize+source.slice(source.indexOf('  function addPost'),source.indexOf('  function installPanel'))+'\naddPost',{
  document,posts:new WeakMap(),postControls:new Set(),read:node=>node.textContent,matchesReadLanguage:text=>shouldTranslateReading(text,'ja','zh'),
  languageSettings:{readSource:'ja',readTarget:'zh'},langLabel:x=>x,button:()=>({classList:{add(){}},setAttribute(){}})
 });
 for(const text of ['這已經是中文','我喜歡まほろちゃん','まほろ'])add(node(text));
 assert.equal(controls.length,0);
 const japanese=node('まほろの歌が好きです。');add(japanese);assert.equal(controls.length,1);
 japanese.textContent='我很喜歡まほろ的歌';add(japanese);assert.equal(controls[0].isConnected,false);
});
test('X reply control mounts outside clipped editor next to its own toolbar',()=>{
 const toolbar={};const outer={parentElement:body,querySelectorAll:()=>[{}],querySelector:()=>toolbar};
 const clipped={parentElement:outer,querySelectorAll:()=>[{}],querySelector:()=>null};
 assert.equal(locate({parentElement:clipped}),toolbar);
});
test('X composer does not steal a toolbar from another open reply editor',()=>{
 const unrelated={parentElement:body,querySelectorAll:()=>[{},{}],querySelector:()=>({})};
 assert.equal(locate({parentElement:unrelated}),null);
});

test('Tab translates the focused X composer, preserves edits and never posts',async()=>{
 let keydown,finish,nativeInput;const requests=[];
 const box={isConnected:true,textContent:'今天不能待到結束。',addEventListener:(name,fn)=>{if(name==='keydown')keydown=fn;if(name==='input')nativeInput=fn;},removeEventListener(){nativeInput=null;},focus(){},closest(){return null;}};
 const host={parentElement:null,querySelectorAll:()=>[box],querySelector:()=>null,insertAdjacentElement(_,controls){controls.isConnected=true;}};box.parentElement={parentElement:host,querySelectorAll:()=>[box],querySelector:()=>null};
 const document={body:{},activeElement:box,createRange:()=>({selectNodeContents(){}}),execCommand:(_,__,value)=>{box.textContent=value;nativeInput?.({isTrusted:true});return true;},createElement:tag=>({tagName:tag,hidden:false,children:[],classList:{add(){}},setAttribute(){},append(...children){this.children.push(...children);}})};
 const window={getSelection:()=>({removeAllRanges(){},addRange(){}})};
 const button=(label,action)=>({textContent:label,disabled:false,hidden:false,setAttribute(){},classList:{add(){}},click:action});
 const context={document,window,button,composers:new WeakMap(),read:box=>box.textContent,websiteTextOptInEnabled:true,textEpoch:0,langLabel:x=>x,languageSettings:{typeSource:'zh',typeTarget:'ja'},direction:()=> 'zh-ja',matchesLanguage:t=>/[\u3400-\u9fff]/.test(t),setTimeout:resolve=>resolve(),message:m=>{requests.push(m);return new Promise(resolve=>finish=resolve);}};
 const add=vm.runInNewContext(localize+source.slice(source.indexOf('  function composerToolbar'),source.indexOf('  function addPost'))+'\naddComposer',context);add(box);
 let prevented=0;
 keydown({key:'Tab',preventDefault(){prevented++;},stopPropagation(){}});
 assert.equal(prevented,1);assert.equal(requests[0].type,'make-draft');
 finish({draft:'今日は最後までいられません。',mode:'本機草稿'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(box.textContent,'今日は最後までいられません。');assert.equal(requests.length,1);
 keydown({key:'Tab',preventDefault(){throw Error('Tab must leave the translated editor');}});
 box.textContent='我改了原文';keydown({key:'Tab',preventDefault(){},stopPropagation(){}});box.textContent='還有新內容';finish({draft:'古い翻訳',mode:'本機草稿'});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(box.textContent,'還有新內容');
 keydown({key:'Tab',preventDefault(){},stopPropagation(){}});
 document.activeElement={};box.contains=()=>false;
 finish({draft:'別の下書き',mode:'本機草稿'});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(box.textContent,'還有新內容');
 keydown({key:'Tab',isComposing:true,preventDefault(){throw Error('IME must pass through');}});
});


test('X capture shortcut reaches only its own mounted editor before competing handlers',()=>{
 const box={}, child={}, unrelated={};let count=0,received;
 const composers=new WeakMap([[box,{isConnected:true,translateKey:event=>{count++;received=event;}}]]);
 const start=source.indexOf('  function dispatchComposerKey');
 const end=source.indexOf('  // Run before document/editor',start);
 const dispatch=vm.runInNewContext(source.slice(start,end)+'\ndispatchComposerKey',{composers});
 const event={composedPath:()=>[child,box]};dispatch(event);
 assert.equal(count,1);assert.equal(received,event);
 dispatch({composedPath:()=>[unrelated]});assert.equal(count,1);
 composers.get(box).isConnected=false;dispatch(event);assert.equal(count,1);
});

test('X Spaces controls stay outside native positioning and are reused on repeated scans',()=>{
 let adds=0, hostWrites=0;
 const make=()=>({isConnected:false,children:[],setAttribute(){},append(...nodes){this.children.push(...nodes);},remove(){this.isConnected=false;}});
 const host={isConnected:true,classList:{add(){hostWrites++;},remove(){hostWrites++;}},append(){hostWrites++;}};
 const body={append(node){node.isConnected=true;adds++;}};
 const document={body,createElement:make};
 const code=source.slice(source.indexOf('  function installPanel'),source.indexOf('  function renderSubtitles'));
 // Use the real mounting/synchronization logic with a stable native dialog.
 const api=vm.runInNewContext('let panel,captionBox,listening=false,spaceHost,spaceControl,spacePath,subtitleSignature;\n'+localize+code+'\nfindSpaceHost=()=>({host}); ({syncSpacePanel,getPanel:()=>panel})',{
  document,host,location:{pathname:'/'},button:make,window:{JtlCaptionWindow:class{}},refreshSubtitles(){},message(){throw Error('must not start a model');}
 });
 api.syncSpacePanel();const original=api.getPanel();
 for(let i=0;i<20;i++)api.syncSpacePanel();
 assert.equal(api.getPanel(),original);
 assert.equal(adds,2); // One caption surface and one control panel.
 assert.equal(hostWrites,0);
 const css=fs.readFileSync(new URL('../x-content.css',import.meta.url),'utf8');
 assert.doesNotMatch(css,/\.jtl-space-host\s*\{/);
 assert.match(css,/\.jtl-x-live\s*\{\s*position:\s*fixed/);
});

function pollingFixture() {
 let reply, reject, renders=0, writes=0, now=0;
 const shared=fs.readFileSync(new URL('../dom-changes.js',import.meta.url),'utf8');
 const timers=[],visible=[];
 const tracked=()=>{let text='';return {get textContent(){return text;},set textContent(value){writes++;text=value;}};};
 const toggle=tracked(),status=tracked();
 const panel={isConnected:true,querySelector:s=>s==='button'?toggle:status};
 const captionBox={controller:{render(rows){renders++;visible.push(rows);}}};
 const api=vm.runInNewContext(shared+'\nlet listening=false,subtitleSignature,subtitleRevision=0,subtitleExpiryTimer; let panel=initialPanel,captionBox=initialCaption;\n'+localize+'const subtitleLease=domChanges.captionLease?.();\n'+source.slice(source.indexOf('  function renderSubtitles(data)'),source.indexOf('  const composerSelector'))+'\n({poll:refreshSubtitles,close(){panel.isConnected=false;panel=null;captionBox=null;},replace(value){panel=value;},getListening:()=>listening})',{
  initialPanel:panel,initialCaption:captionBox,document:{hidden:false},Date:{now:()=>now},JSON,clearTimeout(){},
  setTimeout(fn){timers.push(fn);return timers.length;},
  message:()=>new Promise((resolve,fail)=>{reply=resolve;reject=fail;})
 });
 return {api,panel,timers,visible,now:()=>now,advance:ms=>now+=ms,respond:data=>reply(data),reject:error=>reject(error),counts:()=>({renders,writes})};
}
test('a late X subtitle timeout cannot restart a stopped Space or clear the next cue',async()=>{
 const t=pollingFixture();
 const show=async text=>{
  const request=t.api.poll();
  t.respond({running:Boolean(text),items:text?[{original:text,expiresAt:t.now()/1000+2}]:[]});
  await request;
 };
 await show('一つ目');t.advance(500);await show('二つ目');
 assert.equal(t.timers.length,2);
 t.advance(1500);
 t.timers[0]();
 assert.equal(t.visible.at(-1)[0]?.original,'二つ目');
 await show(null);t.advance(500);t.timers[1]();
 assert.equal(t.api.getListening(),false);
 assert.equal(t.visible.at(-1).length,0);
});

test('X revisions sharing a deadline use a single timer and expire the latest view',async()=>{
 const t=pollingFixture();
 for(const original of ['一つ','一つ目']){
  const pending=t.api.poll();
  t.respond({running:true,items:[{original,expiresAt:2}]});
  await pending;
  t.advance(500);
 }
 assert.equal(t.timers.length,1);
 assert.equal(t.visible.at(-1)[0].original,'一つ目');
 t.advance(1000);t.timers[0]();
 assert.equal(t.visible.at(-1).length,0);
 assert.equal(t.api.getListening(),true);
});

test('an empty X recording never leaves a visible blank group',async()=>{
 const t=pollingFixture();const request=t.api.poll();
 t.respond({running:true,items:[{recordingRows:[{original:' '},{translated:'  '}],expiresAt:t.now()/1000+2}]});
 await request;assert.equal(t.visible.at(-1).length,0);
 assert.equal(t.api.getListening(),true);
});
test('X discards subtitle results after closing or replacing the Space',async()=>{
 for(const fail of [false,true]){
  const t=pollingFixture();const pending=t.api.poll();t.api.close();
  if(fail)t.reject(Error('disconnected'));else t.respond({running:true,items:[]});
  await pending;assert.deepEqual(t.counts(),{renders:0,writes:0});
 }
 const t=pollingFixture();const pending=t.api.poll();
 t.api.replace({isConnected:true,querySelector(){throw Error('stale response reached new panel');}});
 t.respond({running:true,items:[]});await pending;
 assert.equal(t.api.getListening(),false);
});
test('X does not rewrite unchanged subtitle status or rerender the same rows',async()=>{
 const t=pollingFixture();
 for(let i=0;i<3;i++){const pending=t.api.poll();t.respond({running:false,items:[]});await pending;}
 assert.deepEqual(t.counts(),{renders:1,writes:2});
});

test('X finds post text with or without data-testid="tweetText", once per post',()=>{
 const isPostBody=vm.runInNewContext(source.slice(source.indexOf('  const postSelector'),source.indexOf('  function scan'))+'\nisPostBody',{});
 // A minimal element: a tag, attributes and a parent, with closest/matches/querySelector over them.
 const el=(attrs={},parent=null)=>{
  const node={attrs,parentElement:parent,children:[]};if(parent)parent.children.push(node);
  const test=(n,part)=>{part=part.trim();if(part==='article')return n.attrs.tag==='article';if(part==='div[lang]')return n.attrs.tag==='div'&&'lang' in n.attrs;
   const m=part.match(/^\[([\w-]+)="([^"]+)"\]$/);if(m)return n.attrs[m[1]]===m[2];if(part==='.jtl-x-controls')return n.attrs.class==='jtl-x-controls';return false;};
  const any=(n,selector)=>selector.split(',').some(part=>test(n,part));
  node.matches=selector=>any(node,selector);
  node.closest=selector=>{for(let n=node;n;n=n.parentElement)if(any(n,selector))return n;return null;};
  node.querySelector=selector=>{const walk=n=>{for(const c of n.children){if(any(c,selector))return c;const f=walk(c);if(f)return f;}return null;};return walk(node);};
  return node;
 };
 const article=el({tag:'article'});
 const legacy=el({tag:'div',lang:'ja','data-testid':'tweetText'},article);
 assert.equal(isPostBody(legacy),true,'existing tweetText posts still work');
 const article2=el({tag:'article'});
 const bare=el({tag:'div',lang:'ja'},article2);
 const inner=el({tag:'div',lang:'ja'},bare);
 assert.equal(isPostBody(bare),true,'a post without tweetText gets a button');
 assert.equal(isPostBody(inner),false,'only the outermost lang block, not a nested one');
 const wrapper=el({tag:'div',lang:'ja'},el({tag:'article'}));
 el({tag:'div',lang:'ja','data-testid':'tweetText'},wrapper);
 assert.equal(isPostBody(wrapper),false,'a block that holds a tweetText leaves the button to it');
 const quoted=el({tag:'div',lang:'ja'},el({tag:'div'},article2));
 assert.equal(isPostBody(quoted),true,'a quoted post beside the main text gets its own button, as tweetText posts do');
 const composer=el({tag:'div',lang:'ja'},el({tag:'div',contenteditable:'true'},el({tag:'article'})));
 assert.equal(isPostBody(composer),false,'the composer is not a post');
 const ours=el({tag:'div',lang:'ja'},el({tag:'div',class:'jtl-x-controls'},el({tag:'article'})));
 assert.equal(isPostBody(ours),false,'VocaLume controls are never post text');
});

function imeComposer(){
 const events=new Map(),requests=[],composers=new WeakMap();
 const host={querySelectorAll:()=>[box],querySelector:()=>null,insertAdjacentElement(_,c){c.isConnected=true;}};
 const box={isConnected:true,textContent:'還有一班車。',closest:()=>null,parentElement:{...host,parentElement:host},
  focus(){document.activeElement=box;},contains:()=>false,
  addEventListener(name,fn){if(!events.has(name))events.set(name,new Set());events.get(name).add(fn);},
  removeEventListener(name,fn){events.get(name)?.delete(fn);}};
 const emit=(name,e={})=>events.get(name)?.forEach(fn=>fn(e));
 let edits=0;
 const document={body:{},activeElement:box,createRange:()=>({selectNodeContents(){}}),
  execCommand(_,__,v){edits++;box.textContent=v;emit('input',{isTrusted:true});return true;},
  createElement:()=>({children:[],setAttribute(){},append(...children){this.children.push(...children);}})};
 const context={document,window:{getSelection:()=>({addRange(){},removeAllRanges(){}})},composers,
  button:(_,click)=>({click,classList:{add(){}},setAttribute(){}}),read:n=>n.textContent,
  websiteTextOptInEnabled:true,textEpoch:0,languageSettings:{typeSource:'zh',typeTarget:'ja'},direction:()=> 'zh-ja',
  matchesLanguage:()=>true,setTimeout:resolve=>resolve(),
  message:m=>new Promise(resolve=>requests.push({m,resolve}))};
 const add=vm.runInNewContext(localize+source.slice(source.indexOf('  function composerToolbar'),source.indexOf('  function addPost'))+'\naddComposer',context);
 add(box);
 return {box,emit,requests,controls:()=>composers.get(box),edits:()=>edits,
  remount(){composers.get(box).isConnected=false;add(box);},
  tab(extra={}){emit('keydown',{key:'Tab',preventDefault(){},stopPropagation(){},...extra});}};
}

test('X leaves legacy IME Tab alone, even across toolbar remounts',async()=>{
 const h=imeComposer(),never=()=>assert.fail('IME owns this key');
 h.tab({keyCode:229,preventDefault:never});
 h.emit('compositionstart');h.remount();h.tab({preventDefault:never});
 assert.equal(h.requests.length,0);
 h.emit('compositionend');h.tab();
 assert.equal(h.requests.length,1);
 h.requests[0].resolve({draft:'もう一本あります。'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.edits(),1);
});

for(const edit of ['composition','retype'])test('X rejects a late Tab response after '+edit,async()=>{
 const h=imeComposer(),original=h.box.textContent;
 h.tab();
 if(edit==='composition'){h.emit('compositionstart');h.emit('compositionend');}
 else{h.box.textContent='';h.emit('input');h.box.textContent=original;h.emit('input');}
 h.requests[0].resolve({draft:'古い下書きです。'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.edits(),0);
 assert.equal(h.box.textContent,original);
 assert.equal(h.controls().children[2].hidden,true);
 assert.equal(h.controls().children[3].hidden,true);
});

test('X cannot apply a reviewed preview after the editor starts a new composition',async()=>{
 const h=imeComposer();
 const [button,,,apply]=h.controls().children;
 const pending=button.click();
 h.requests[0].resolve({draft:'元の案です。'});await pending;
 assert.equal(apply.hidden,false);
 h.emit('compositionstart');h.emit('compositionend');await apply.click();
 assert.equal(h.edits(),0);
});

test('X appends a bilingual line beside a short linked post without replacing original nodes',async()=>{
 const link={href:'#station'},icon={alt:'🚃'},body='駅で会おう🚃';
 const node={isConnected:true,textContent:body,children:[link,icon],insertAdjacentElement(position,el){
  assert.equal(position,'afterend');this.nextElementSibling=el;el.isConnected=true;
 }};
 const posts=new WeakMap(),postControls=new Set();
 const document={createElement:()=>({children:[],setAttribute(){},append(...children){this.children.push(...children);},remove(){this.isConnected=false;}}),
  querySelectorAll:()=>[node.nextElementSibling]};
 const context={document,posts,postControls,composers:new WeakMap(),read:n=>n.textContent,matchesReadLanguage:text=>shouldTranslateReading(text,'ja','zh'),
  button:(_,click)=>({click,classList:{add(){}},setAttribute(){}}),textEpoch:0,websiteTextOptInEnabled:true,
  direction:()=> 'ja-zh',message:async m=>{assert.equal(m.text,body);return '車站見🚃';}};
 const api=vm.runInNewContext(localize+source.slice(source.indexOf('  function addPost'),source.indexOf('  function installPanel'))+
  source.slice(source.indexOf('  function removeOwnedControls'),source.indexOf('  function setWebsiteText'))+'\n({addPost,removeOwnedControls})',context);
 api.addPost(node);
 const controls=node.nextElementSibling;
 await controls.children[0].click();
 assert.equal(controls.children[1].textContent,'車站見🚃');
 api.removeOwnedControls();
 assert.equal(controls.isConnected,false);
 assert.equal(node.textContent,body);
 assert.equal(node.children[0],link);assert.equal(link.href,'#station');
 assert.equal(node.children[1],icon);assert.equal(icon.alt,'🚃');
});

test('post reads exclude hidden and editable text while the explicit draft remains editable',()=>{
 const shared=fs.readFileSync(new URL('../dom-changes.js',import.meta.url),'utf8');
 const a=source.indexOf('  function read('),b=source.indexOf('  function composerToolbar',a);
 assert.ok(a>0&&b>a);
 const read=vm.runInNewContext(shared+'\nconst domChanges=globalThis.VocaLumeDomChanges;\n'+source.slice(a,b)+'\nread');
 const post={innerText:'',get textContent(){throw Error('hidden fallback');}};
 assert.equal(read(post,true),'');
 post.innerText='今日はいい天気です。';
 assert.equal(read(post,true),post.innerText);
 post.isContentEditable=true;
 assert.equal(read(post,true),'');
 assert.equal(read(post),post.innerText);
});

test('X Space redraws reuse one caption controller and release it even if the panel was detached first',()=>{
 let constructed=0,disposed=0,restored=0,stops=0,cancelled=0,polls=0,visible;
 const make=()=>({isConnected:false,setAttribute(){},append(){},remove(){this.isConnected=false;}});
 const host=make();host.isConnected=true;
 const document={createElement:make,body:{append(n){n.isConnected=true;}},addEventListener(name,fn){visible=fn;}};
 const code=source.slice(source.indexOf('  function installPanel'),source.indexOf('  function renderSubtitles'));
 const resume=source.slice(source.indexOf("  document.addEventListener('visibilitychange'"),source.indexOf("  window.addEventListener('popstate'"));
 const api=vm.runInNewContext('let panel,captionBox,listening=true,spaceHost,spaceControl,spacePath,subtitleSignature,subtitleRevision=0;\n'+
  localize+code+'\nconst scan=()=>syncSpacePanel();\n'+resume+'\nfindSpaceHost=()=>host.isConnected?{host}:null; ({syncSpacePanel,get:()=>[panel,captionBox]})',{
    document,host,location:{pathname:'/'},button:make,subtitleLease:{cancel(){cancelled++;}},
    window:{JtlCaptionWindow:class{constructor(){constructed++;}syncPointerTracking(){restored++;}dispose(){disposed++;}}},
    refreshSubtitles(){polls++;},message(m){assert.equal(m.action,'stop');stops++;return Promise.resolve();}
  });
 visible();
 assert.equal(polls,1,'a newly found Space needs one status request');
 const [panel,caption]=api.get();
 visible();
 assert.equal(polls,2,'the existing panel also refreshes on return');
 for(let i=0;i<12;i++){
  panel.remove();visible();
  assert.equal(api.get()[0],panel);
  assert.equal(api.get()[1],caption);
  assert.ok(panel.isConnected&&caption.isConnected);
 }
 assert.equal(polls,14,'no second status request when returning to a detached panel');
 caption.remove();api.syncSpacePanel({});
 assert.equal(restored,1);
 assert.equal(constructed,1);
 assert.equal(stops,0);
 panel.remove();host.isConnected=false;
 api.syncSpacePanel({});api.syncSpacePanel({});
 assert.equal(disposed,1);
 assert.equal(cancelled,1);
 assert.equal(stops,1);
 assert.equal(caption.isConnected,false);
});
