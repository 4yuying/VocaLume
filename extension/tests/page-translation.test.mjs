import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

/** Live chat and comment translation with a recyclable node, as a virtualized
 * list gives us: the same element object is reused for a different message. */
function setup(semanticOnly=false,titleConfig=null,subframe=false){
 const chat=[], comments=[], labels=[], requests=[], statusRequests=[], rendered=[], intervals=new Map(), selectors=[], events={}, listeners=[]; let change, navigate;
 let now=Date.now(), nativeText='', nativeContainer, fastRead, nativeMutation;
 const leases=new Map();
 const video={tagName:'VIDEO',paused:false,seeking:false};
 const makeLine=()=>({className:'',textContent:'',dataset:{},children:[],isConnected:false,
  classList:{add(){},remove(){},toggle(){}},style:{setProperty(){}},
  attrs:new Map(),setAttribute(name,value){this.attrs.set(name,value);},append(...kids){this.children.push(...kids);},replaceChildren(...kids){this.children=kids;},
  addEventListener(name,fn){this['on'+name]=fn;},insertAdjacentElement(){},remove(){this.removed=true;this.isConnected=false;}});
 const makeNode=text=>{
  const lines=[];
  const node={textContent:text,isConnected:true,lines,
   closest(selector){return selector==='h1'?node:null;},
   parentElement:{querySelector:selector=>selector.includes('jtl-')?lines.find(l=>!l.removed):null},
   get nextElementSibling(){return lines.find(line=>!line.removed)||null;},
   insertAdjacentElement(_,line){
    line.isConnected=true;line.removed=false;line.parentElement=this.parentElement;
    if(!lines.includes(line))lines.unshift(line);
   }};
  return node;
 };
 const title=titleConfig?makeNode(titleConfig.text):null;
 const body={append(node){node.parentElement=this;node.isConnected=true;}};
 const overlay={...makeLine(),captionWindow:{render:rows=>rendered.push(rows),dispose(){this.disposed=true;}}};
 body.append(overlay);
 const player={toggles:0,classList:{toggle(){player.toggles++;},remove(){}}};
 const document={documentElement:{},body,
  querySelector:selector=>selector==='#movie_player .ytp-caption-window-container'?nativeContainer:selector==='#jtl-subtitles'?(overlay.isConnected?overlay:null):selector==='#movie_player'?player:selector==='#movie_player video'?video:selector===titleConfig?.selector?title:null,
  // Match the live-chat message selector only; the composer selector also
  // mentions yt-live-chat and must not receive these nodes.
  querySelectorAll:selector=>{
   selectors.push(selector);
   if(selector.includes('.ytp-caption-segment'))return nativeText?[{textContent:nativeText}]:[];
   if(selector==='.jtl-title')return title?.lines.filter(line=>!line.removed)||[];
   if(selector.includes('ytd-comment-thread-renderer'))return comments;
   if(selector.includes('.jtl-translation'))return [...labels,...chat.flatMap(n=>n.lines),...comments.flatMap(n=>n.lines),...(selector.includes('.jtl-title')?title?.lines||[]:[])].filter(l=>l.isConnected);
   if(selector===titleConfig?.selector)return [title].filter(node=>node.isConnected);
   if(!semanticOnly&&selector.includes('yt-live-chat-text-message-renderer'))return chat;
   if(semanticOnly&&selector==='[role="log"]')return [{querySelectorAll:()=>chat}];
   if(semanticOnly&&selector.startsWith('[role="log"] :is('))return chat;
   return [];
  },
  createElement:()=>makeLine(),
  addEventListener:(name,fn)=>{
   const prior=events[name];
   events[name]=name==='visibilitychange'&&prior?()=>{prior();fn();}:fn;
   if(name==='yt-navigate-start')navigate=fn;
  }};
 const location=new URL('https://www.youtube.com/watch?v=fixture');
 const window={location};window.top=subframe?{location}:window;
 const chrome={storage:{local:{get:()=>Promise.resolve({websiteTextOptInEnabled:true})},
   onChanged:{addListener:f=>change=f}},
  runtime:{id:'vl',onMessage:{addListener:f=>listeners.push(f)},sendMessage:(message,reply)=>(message.type==='subtitles'?statusRequests:requests).push({message,reply})}};
 let scan;
 const root={nodeType:1,isConnected:true,closest:()=>null,matches:()=>false,querySelectorAll:document.querySelectorAll};
 vm.runInNewContext(['translation-guards.js','dom-changes.js','content.js'].map(file=>fs.readFileSync(new URL(`../${file}`,import.meta.url),'utf8')).join('\n'),
  {chrome,window,location,document,Date:{now:()=>now},MutationObserver:class{constructor(fn){this.fn=fn;}observe(target){if(target===document.documentElement)scan=this.fn;else if(target===nativeContainer)nativeMutation=this.fn;}disconnect(){if(this.fn===nativeMutation)nativeMutation=undefined;}},
   setInterval(fn,delay){intervals.set(delay,fn);return delay;},clearInterval(id){intervals.delete(id);},
   setTimeout(fn,delay){
    if(delay===250)fn();
    if(delay===50)fastRead=fn;
    if(delay>250){leases.set(fn,now+delay);return fn;}
    return delay;
   },clearTimeout(id){if(id===50)fastRead=undefined;leases.delete(id);},console});
 return {chat,comments,labels,title,requests,statusRequests,makeNode,selectors,intervals,mutate:records=>scan(records),
  hasPageObserver:()=>typeof scan==='function',
  change:values=>change(Object.fromEntries(Object.entries(values).map(([key,newValue])=>[key,{newValue}])),'local'),
  scan:()=>scan([{type:'childList',target:root,addedNodes:[root],removedNodes:[]}]),navigate:href=>{if(href)window.location.href=href;navigate?.();},runtime:chrome.runtime,
  rendered,overlay,leases,player,get now(){return now/1000;},
  elapse(ms){
   now+=ms;
   for(const [fn,at] of [...leases])if(at<=now&&leases.delete(fn))fn();
  },
  poll:()=>events.visibilitychange(),
  visible:on=>{document.hidden=!on;events.visibilitychange();},
  changeVideo(id){location.searchParams.set('v',id);},
  push:(item,running,revisionOrNative)=>listeners.forEach(receive=>receive({type:'subtitle-update',item,running,
   ...(typeof revisionOrNative==='boolean'?{nativeCaptions:revisionOrNative}:{nativeRevision:revisionOrNative})},{})),
  mountCC(){nativeContainer={isConnected:true};},
  redraw(text){nativeText=text;nativeMutation?.();},
  frame(){now+=50;const fn=fastRead;fastRead=undefined;fn?.();},
  observing:()=>Boolean(nativeMutation),
  seek(seeking){video.seeking=seeking;events[seeking?'seeking':'seeked']?.({target:video});},
  native(text,time,isPaused=false){nativeText=text;now+=time;video.paused=isPaused;intervals.get(350)?.();},
  toggle:v=>change({websiteTextOptInEnabled:{newValue:v}},'local')};
}

const settle=async()=>{for(let i=0;i<4;i++)await Promise.resolve();};

test('a newer stop wins even when the first stored settings snapshot arrives late',async()=>{
 for(const option of ['translationEnabled','extensionEnabled','websiteTextOptInEnabled']){
  const t=setup();t.chat.push(t.makeNode('後から来る設定です。'));
  t.change({[option]:false});await settle();
  assert.equal(t.hasPageObserver(),false,option);
  assert.equal(t.requests.length,0,option);
  assert.equal(t.chat[0].nextElementSibling,null);
 }
});

test('simultaneous opt-in and stop never queue a transient translation',async()=>{
 for(const option of ['translationEnabled','extensionEnabled']){
  const t=setup();await settle();t.toggle(false);
  t.chat.push(t.makeNode('手を振っています。'));
  t.change({websiteTextOptInEnabled:true,[option]:false});
  await settle();assert.equal(t.requests.length,0,option);
 }
});

test('resume with a language change does not send a pre-stop chat backlog',async()=>{
 const t=setup();await settle();t.change({translationEnabled:false});
 t.chat.push(t.makeNode('これは古いコメントです。'));
 t.change({translationEnabled:true,languageSettings:{readSource:'ja',readTarget:'en'}});
 await settle();assert.equal(t.requests.length,0);
 const next=t.makeNode('再開してから書きました。');
 Object.assign(next,{nodeType:1,closest:()=>null,querySelectorAll:()=>[],matches:s=>s.includes('yt-live-chat-text-message-renderer')});
 t.mutate([{type:'childList',target:{nodeType:1,isConnected:true,closest:()=>null},addedNodes:[next],removedNodes:[]}]);
 await settle();assert.equal(t.requests.length,1);
 assert.equal(t.requests[0].message.text,next.textContent);assert.equal(t.requests[0].message.direction,'ja-en');
});

test('removing just a chat source leaves no orphaned line in a shared container',async()=>{
 const t=setup();await settle();
 const a=t.makeNode('また来週も会えます。');a.nodeType=1;a.closest=()=>null;t.chat.push(a);t.scan();await settle();
 t.requests[0].reply({ok:true,text:'下週也能再見。'});await settle();
 assert.ok(a.nextElementSibling?.isConnected);
 a.isConnected=false;t.chat.length=0;
 t.mutate([{type:'childList',target:{nodeType:1,isConnected:true,closest:()=>null},addedNodes:[],removedNodes:[a]}]);await settle();
 assert.equal(a.nextElementSibling,null);
});

test('semantic chat removes just its own translation when the source changes language',async()=>{
 const t=setup(true);await settle();
 const node=t.makeNode('また会いましょう');node.children=[];node.querySelectorAll=()=>[];node.closest=()=>null;
 t.chat.push(node);t.scan();await settle();
 t.requests[0].reply({ok:true,text:'下次見'});await settle();
 assert.equal(node.nextElementSibling.textContent,'中：下次見');
 node.textContent='已經到家了';t.scan();await settle();
 assert.equal(node.nextElementSibling,null);assert.equal(t.requests.length,1);
});

test('disabling site text removes only VocaLume labels and keeps site content',async()=>{
 const t=setup();await settle();
 const native={textContent:'網站原有標籤',className:'jtl-translation',isConnected:true,remove(){this.isConnected=false;}};
 t.labels.push(native);t.chat.push(t.makeNode('先ほど着きました'));t.scan();await settle();
 t.toggle(false);
 assert.equal(native.isConnected,true);
 assert.equal(t.chat[0].nextElementSibling,null);
 t.requests[0].reply({ok:true,text:'舊結果'});await settle();assert.equal(t.chat[0].nextElementSibling,null);
});

test('an unchanged comment and chat reused by another video lose only extension-owned UI',async()=>{
 const t=setup();await settle();
 const chat=t.makeNode('お知らせがあります'),comment=t.makeNode('昨日も見ました');
 const native={className:'jtl-translation',isConnected:true,remove(){this.isConnected=false;}};
 t.labels.push(native);t.comments.push(comment);t.chat.push(chat);t.scan();await settle();
 const old=comment.nextElementSibling;
 const work=old.onclick();await settle();
 t.requests[0].reply({ok:true,text:'有消息要宣布'});t.requests[1].reply({ok:true,text:'昨天也看了'});
 await work;await settle();
 assert.ok(chat.nextElementSibling&&comment.nextElementSibling);
 t.navigate('https://www.youtube.com/watch?v=another');
 assert.equal(chat.nextElementSibling,null);
 assert.equal(comment.nextElementSibling,null);
 assert.equal(native.isConnected,true);
 assert.equal(comment.textContent,'昨日も見ました');
 t.scan();await settle();
 assert.notEqual(comment.nextElementSibling,old);
 assert.equal(comment.nextElementSibling.className,'jtl-comment-action');
 assert.equal(t.requests.length,3);
 t.requests[2].reply({ok:true,text:'我有件事要說'});await settle();
 assert.equal(chat.nextElementSibling.textContent,'中：我有件事要說');
});
test('a recycled comment resets the action, clears the old line and waits for another click',async()=>{
 const t=setup();await settle();
 const comment=t.makeNode('昨日も見ました');t.comments.push(comment);t.scan();await settle();
 const old=comment.nextElementSibling;assert.equal(old.className,'jtl-comment-action');
 const work=old.onclick();await settle();
 assert.equal(t.requests.length,1);
 comment.textContent='これは別の話です';t.scan();await settle();
 assert.equal(old.isConnected,false);
 assert.equal(comment.nextElementSibling.className,'jtl-comment-action');
 t.requests[0].reply({ok:true,text:'昨天也看了'});await work;await settle();
 assert.equal(t.requests.length,1);
 assert.equal(comment.lines.filter(line=>line.isConnected).length,1);
 await old.onclick();await settle();assert.equal(t.requests.length,1);
 const next=comment.nextElementSibling.onclick();await settle();
 assert.equal(t.requests[1].message.text,comment.textContent);
 t.requests[1].reply({ok:true,text:'這是另一件事'});await next;
 assert.equal(comment.nextElementSibling.textContent,'中：這是另一件事');
 // All-Han messages may be ambiguous. A manual action can remain, never
 // the previous text or its result. A definite target-language line needs neither.
 comment.textContent='不用翻了';t.scan();await settle();
 assert.equal(comment.lines.some(l=>l.isConnected&&l.className==='jtl-translation'),false);
 assert.equal(t.requests.length,2);
 comment.textContent='這則留言已經是中文了';t.scan();await settle();
 assert.equal(comment.nextElementSibling,null);
});

test('two comments sharing one container still have independent on-demand actions',async()=>{
 const t=setup();await settle();
 const a=t.makeNode('それを買いました。'),b=t.makeNode('そこへ行きました。');
 const parent={querySelector:()=>[...a.lines,...b.lines].find(l=>l.isConnected)};
 a.parentElement=b.parentElement=parent;t.comments.push(a,b);t.scan();await settle();
 assert.equal(a.nextElementSibling?.className,'jtl-comment-action');
 assert.equal(b.nextElementSibling?.className,'jtl-comment-action');
 assert.equal(t.requests.length,0);
});

test('adjacent chat messages keep their own line with responses in reverse order',async()=>{
 const t=setup();await settle();
 const a=t.makeNode('どこで待っていますか？'),b=t.makeNode('入口の横で待っています。');
 const parent={querySelector:()=>[...a.lines,...b.lines].find(l=>l.isConnected)};
 a.parentElement=b.parentElement=parent;
 t.chat.push(a,b);t.scan();await settle();
 assert.equal(t.requests.length,2);
 t.requests[1].reply({ok:true,text:'你在哪裡等？'});await settle();
 t.requests[0].reply({ok:true,text:'我在入口旁邊等。'});await settle();
 assert.equal(a.nextElementSibling?.textContent,'中：你在哪裡等？');
 assert.equal(b.nextElementSibling?.textContent,'中：我在入口旁邊等。');
 a.textContent='謝謝，我看到了';t.scan();await settle();
 assert.equal(a.nextElementSibling,null);
 assert.equal(b.nextElementSibling?.textContent,'中：我在入口旁邊等。');
});

test('a recycled neighbour cannot remove a duplicate translation or overwrite a site-owned label',async()=>{
 const t=setup();await settle();
 const a=t.makeNode('よく聞こえますよ'),b=t.makeNode(a.textContent);
 const label={className:'jtl-translation',textContent:'Live',isConnected:true};
 const parent={querySelector:()=>label};
 a.parentElement=b.parentElement=parent;
 t.chat.push(a,b);t.scan();await settle();
 assert.equal(label.textContent,'Live');assert.equal(t.requests.length,1);
 a.textContent='大丈夫ですか？';t.scan();await settle();
 t.requests[0].reply({ok:true,text:'聽得很清楚喔'});await settle();
 t.requests[1].reply({ok:true,text:'你還好嗎？'});await settle();
 assert.equal(a.nextElementSibling?.textContent,'中：你還好嗎？');
 assert.equal(b.nextElementSibling?.textContent,'中：聽得很清楚喔');
 assert.equal(a.lines.length,1);assert.equal(b.lines.length,1);
 assert.equal(label.textContent,'Live');
});

test('a single caption can return after a recording group without keeping its old rows',async()=>{
 const t=setup();await settle();
 const item={id:1,original:'はじめよう',translated:'開始吧',expiresAt:t.now+5};
 t.push(item);
 t.push({recordingRows:[{original:'はい'},{original:'はい'}],expiresAt:t.now+5});
 assert.equal(t.rendered.at(-1).length,2);
 t.push({...item});
 assert.deepEqual(Array.from(t.rendered.at(-1),x=>x.original),['はじめよう']);
 t.elapse(5010);
 assert.equal(t.rendered.at(-1).length,0);
});

test('an expired or blank recording and a missing single-cue deadline hide immediately',async()=>{
 for(const stale of [
  {recordingRows:[{original:'終了'}],expired:true},
  {recordingRows:[{original:'   '},{translated:'\n'}]},
  {original:'　',translated:' '},
  {original:'時刻不明',expiresAt:undefined},
  {original:'時刻不明',expiresAt:Infinity}
 ]){
  const t=setup();await settle();
  t.push({original:'話しています',updatedAt:t.now});
  t.push({expiresAt:t.now+3,...stale});
  assert.equal(t.rendered.at(-1).length,0,JSON.stringify(stale));
 }
});

test('an older timeout cannot erase a renewed caption or a new mode',async()=>{
 const t=setup();await settle();
 const item={id:33,original:'もう一度',pending:true,updatedAt:t.now};
 t.push(item);
 const first=[...t.leases].find(([,at])=>Math.abs(at-t.now*1000-3000)<10)?.[0];
 assert.ok(first);
 t.elapse(1500);t.push({...item,updatedAt:t.now});
 first();
 assert.equal(t.rendered.at(-1)[0]?.original,item.original);
 assert.equal(t.rendered.length,1);
 t.elapse(1600);
 assert.equal(t.rendered.at(-1)[0]?.original,item.original);
 t.push({recordingRows:[{}, {original:'これは残す'}, {original:'  '}],expiresAt:t.now+2});
 assert.equal(t.rendered.at(-1).length,1);
 assert.equal(t.rendered.at(-1)[0].original,'これは残す');
 t.elapse(1500);assert.equal(t.rendered.at(-1).length,1);
 t.elapse(510);assert.equal(t.rendered.at(-1).length,0);
});

test('caption dedupe respects field boundaries and final failure state',async()=>{
 const t=setup();await settle();
 const item={id:6,original:'A:B',translated:'C',expiresAt:t.now+3};
 t.push(item);t.push({...item,original:'A',translated:'B:C'});
 assert.equal(t.rendered.at(-1)[0].translated,'B:C');
 t.push({...item,original:'A',translated:'B:C',failed:1});
 assert.equal(t.rendered.at(-1)[0].failed,1);
});

test('Chinese containing a Japanese name and name-only chat do not add translation rows',async()=>{
 const t=setup();await settle();
 for(const text of ['這是中文','我喜歡まほろ的歌','まほろちゃん今天辛苦了','鹿乃まほろ','まほろ'])t.chat.push(t.makeNode(text));
 const japanese=t.makeNode('まほろは明日来ません。');t.chat.push(japanese);
 t.scan();await settle();
 assert.deepEqual(t.requests.map(r=>r.message.text),['まほろは明日来ません。']);
 assert(t.chat.slice(0,-1).every(node=>node.lines.length===0));
});

test('an unchanged message is translated once however often the page mutates',async()=>{
 const t=setup();await settle();
 const node=t.makeNode('こんばんは、配信ありがとう');
 t.chat.push(node);
 t.scan();await settle();
 assert.equal(t.requests.length,1);
 t.requests[0].reply({ok:true,text:'晚安，謝謝你的直播'});await settle();
 assert.equal(node.lines.length,1);
 assert.equal(node.lines[0].textContent,'中：晚安，謝謝你的直播');
 // Repeated scans must not re-request or add a second line.
 t.scan();t.scan();await settle();
 assert.equal(t.requests.length,1);
 assert.equal(node.lines.length,1);
});

test('added and recycled YouTube chat messages translate without querying the page',async()=>{
 const t=setup();await settle();
 const parent={nodeType:1,isConnected:true,closest:()=>null};
 const message=t.makeNode('最初のコメントです');
 Object.assign(message,{
  nodeType:1,parentElement:{...parent,querySelector:selector=>selector.includes('jtl-')?message.lines.find(line=>!line.removed):null},
  matches:selector=>selector.includes('yt-live-chat-text-message-renderer'),
  closest:selector=>message.matches(selector)?message:null,querySelectorAll:()=>[]
 });
 const wholePageQueries=t.selectors.length;
 t.mutate([{type:'childList',target:parent,addedNodes:[message],removedNodes:[]}]);
 assert.equal(t.requests[0].message.text,'最初のコメントです');
 t.requests[0].reply({ok:true,text:'第一則留言'});await settle();
 message.textContent='別のコメントです';
 t.mutate([{type:'characterData',target:{nodeType:3,parentElement:message}}]);
 assert.equal(t.requests[1].message.text,'別のコメントです');
 t.requests[1].reply({ok:true,text:'另一則留言'});await settle();
 assert.equal(message.lines[0].textContent,'中：另一則留言');
 assert.equal(t.selectors.length,wholePageQueries);
});

test('recycling a translated chat node for Chinese clears its old line without another request',async()=>{
 const t=setup();await settle();const node=t.makeNode('まほろの配信です。');t.chat.push(node);
 t.scan();await settle();t.requests[0].reply({ok:true,text:'這是まほろ的直播。'});await settle();
 node.textContent='我很喜歡まほろちゃん';t.scan();await settle();
 assert.equal(node.lines.filter(line=>!line.removed).length,0);
 assert.equal(t.requests.length,1);
 node.textContent='まほろの配信です。';t.scan();await settle();
 assert.equal(node.lines.find(line=>!line.removed).textContent,'中：這是まほろ的直播。');
});

test('a recycled node discards the late result and translates its new message',async()=>{
 const t=setup();await settle();
 const node=t.makeNode('最初のコメントです');
 t.chat.push(node);
 t.scan();await settle();
 assert.equal(t.requests.length,1);
 // The virtualized list reuses this element for a different message.
 node.textContent='別のコメントになりました';
 t.requests[0].reply({ok:true,text:'這是第一則留言'});await settle();
 assert.equal(node.lines.filter(line=>!line.removed).length,0,'a result for text that is gone must not be written');
 t.scan();await settle();
 assert.equal(t.requests.length,2);
 t.requests[1].reply({ok:true,text:'變成另一則留言了'});await settle();
 assert.equal(node.lines.filter(line=>!line.removed).length,1);
 assert.equal(node.lines.find(line=>!line.removed).textContent,'中：變成另一則留言了');
});

test('an existing translation line is reused rather than duplicated',async()=>{
 const t=setup();await settle();
 const node=t.makeNode('一回目のコメント');
 t.chat.push(node);
 t.scan();await settle();t.requests[0].reply({ok:true,text:'第一次'});await settle();
 node.textContent='二回目です';
 t.scan();await settle();
 t.requests[1].reply({ok:true,text:'第二次'});await settle();
 assert.equal(node.lines.length,1);
 assert.equal(node.lines[0].textContent,'中：第二次');
});

test('turning website text off drops a result that is already in flight',async()=>{
 const t=setup();await settle();
 const node=t.makeNode('途中で切ります');
 t.chat.push(node);
 t.scan();await settle();
 t.toggle(false);
 t.requests.at(-1).reply({ok:true,text:'中途關閉'});await settle();
 assert.equal(node.lines.filter(line=>!line.removed).length,0);
});

test('a restored chat backlog is bounded and newest messages are translated first',async()=>{
 const t=setup();await settle();
 for(let i=0;i<40;i++)t.chat.push(t.makeNode(`新しいコメント${i}です`));
 t.scan();await settle();
 assert.equal(t.requests.length,3,'only a small number of translations may run concurrently');
 assert.deepEqual(t.requests.map(r=>r.message.text),[
  '新しいコメント39です','新しいコメント38です','新しいコメント37です'
 ]);
 t.requests[0].reply({ok:true,text:'最新'});await settle();
 assert.equal(t.requests.length,4);
 assert.equal(t.requests[3].message.text,'新しいコメント36です');
});

test('a queued live-chat message that left the screen is skipped',async()=>{
 const t=setup();await settle();
 for(let i=0;i<5;i++)t.chat.push(t.makeNode(`画面のコメント${i}です`));
 t.scan();await settle();
 assert.equal(t.requests.length,3);
 t.chat[1].isConnected=false; // next queued item after the three active jobs
 t.requests[0].reply({ok:true,text:'最新'});await settle();
 assert.equal(t.requests.length,4);
 assert.equal(t.requests[3].message.text,'画面のコメント0です');
});

test('a queued duplicate remains valid after its first consumer leaves the screen',async()=>{
 const t=setup();await settle();
 const first=t.makeNode('同じコメントです'), second=t.makeNode(first.textContent);
 t.chat.push(second,first,...['次のコメントです','次々のコメントです','最後のコメントです'].map(t.makeNode));
 t.scan();await settle();
 assert.equal(t.requests.length,3);
 first.isConnected=false;
 t.requests[0].reply({ok:true,text:'最新'});await settle();
 assert.equal(t.requests.length,4);
 assert.equal(t.requests[3].message.text,second.textContent);
 assert.equal(second.lines[0].textContent,'中：翻譯中…');
 t.requests[3].reply({ok:true,text:'這是同一則留言'});await settle();
 assert.equal(second.lines[0].textContent,'中：這是同一則留言');
});

for(const hidden of [false,true])test('extension invalidation retires YouTube timers and the CC observer, hidden='+hidden,async()=>{
 const t=setup();await settle();
 t.mountCC();
 const line={id:'a',original:'最初の字幕',expiresAt:t.now+5};
 t.push(line,true,0);t.poll();
 const pending=t.statusRequests.at(-1);
 assert.ok(t.observing());assert.ok(t.leases.size>0);
 if(hidden)t.visible(false);
 t.redraw('次の字幕');
 t.runtime.id=undefined;
 await t.intervals.get(700)();
 assert.equal(t.intervals.size,0);assert.equal(t.leases.size,0);assert.equal(t.observing(),false);
 assert.equal(t.overlay.captionWindow.disposed,true);assert.equal(t.overlay.isConnected,false);
 const count=t.rendered.length;
 t.frame();t.elapse(6000);pending.reply({ok:true,text:{running:true,items:[line]}});
 await settle();
 assert.equal(t.rendered.length,count);assert.equal(t.requests.length,0);
 assert.equal(t.intervals.size,0);
});

test('a background tab drops a detached player subtree without stopping its capture',async()=>{
 const t=setup();await settle();
 t.push({id:1,original:'元の動画',expiresAt:t.now+5},true,false);
 t.visible(false);t.overlay.isConnected=false;
 await t.intervals.get(700)();
 assert.equal(t.overlay.captionWindow.disposed,true);
 assert.equal(t.statusRequests.length,0);
 assert.ok(t.intervals.has(700));
 t.push(null,false);assert.equal(t.intervals.size,0);
});

test('a detached YouTube window is reused after a player container replacement',async()=>{
 const t=setup();await settle();
 const first={id:1,original:'最初',expiresAt:t.now+5};
 t.push(first,true,false);
 t.overlay.isConnected=false;t.overlay.parentElement=null;
 t.push({...first,id:2,original:'次の字幕'},true,false);
 assert.equal(t.overlay.isConnected,true);
 assert.equal(t.rendered.at(-1)[0].id,2);
 assert.ok(!t.overlay.captionWindow.disposed);
 t.push(null,false);assert.equal(t.leases.size,0);
});

test('returning to YouTube never paints a hidden tab caption while waiting for fresh status',async()=>{
 const t=setup();await settle();
 const first={id:'a',original:'しばらく待って',expiresAt:t.now+5};
 t.push(first,true,false);
 assert.equal(t.rendered.at(-1)[0].id,'a');
 t.visible(false);
 assert.equal(t.rendered.at(-1).length,0);
 const cleared=t.rendered.length,toggles=t.player.toggles;
 t.push({...first,id:'b'},true,false);
 t.push({recordingRows:[first,first,first,first],expiresAt:first.expiresAt},true,false);
 assert.equal(t.rendered.length,cleared);
 assert.equal(t.leases.size,0);
 assert.equal(t.player.toggles,toggles);
 assert.equal(t.rendered.at(-1).length,0);
 assert.ok(t.intervals.has(700),'hiding a tab does not stop capture');
 t.visible(true);
 assert.equal(t.rendered.at(-1).length,0);
 t.statusRequests.at(-1).reply({ok:true,text:{running:true,nativeCaptions:false,items:[{...first,id:'c'}]}});
 await settle();
 assert.equal(t.rendered.at(-1)[0].id,'c');
});

test('hidden YouTube still forwards cue changes, renewals and stop without repainting',async()=>{
 const t=setup();await settle();
 t.push({original:'最初',expiresAt:t.now+5},true);
 t.visible(false);
 const cleared=t.rendered.length,toggles=t.player.toggles;
 t.native('配信ありがとう',0);
 t.native('配信ありがとう',700);
 t.native('またね',350);
 t.push(null,false);
 assert.deepEqual(t.requests.map(x=>x.message.text),['配信ありがとう','配信ありがとう','またね']);
 assert.equal(t.rendered.length,cleared);
 assert.equal(t.player.toggles,toggles);
 assert.equal(t.intervals.size,0);
});

test('an older subtitle poll cannot clear a newly pushed caption',async()=>{
 const t=setup();await settle();
 t.poll();
 const caption={id:2,original:'今',translated:'新字幕',expiresAt:Date.now()/1000+30};
 t.push(caption);
 t.statusRequests[0].reply({ok:true,text:{running:false,items:[]}});
 await settle();
 assert.equal(t.rendered.length,1);
 assert.equal(t.rendered[0][0],caption);
});

test('YouTube native cue timing reaches the caption worker and clears once on pause',async()=>{
 const t=setup();await settle();
 assert.equal(t.intervals.size,0);
 t.push(null,true);
 assert.ok(t.intervals.has(350));
 t.native('配信ありがとう',0);
 t.native('配信ありがとう',350);
 t.native('配信ありがとう',350);
 t.native('またね',350);
 t.native('またね',350,true);
 t.native('またね',350,true);
 assert.deepEqual(t.requests.map(entry=>entry.message.text),['配信ありがとう','配信ありがとう','またね','']);
 assert.equal(t.requests.every(entry=>entry.message.rolling),true);
 t.push(null,false);
 assert.equal(t.intervals.size,0);
});

test('YouTube shared capture disables local native cue work',async()=>{
 const t=setup();await settle();
 t.push(null,true,false);
 assert.equal(t.intervals.has(350),false);
 t.native('配信ありがとう',350);
 assert.equal(t.requests.length,0);
});

test('seeking clears the overlay immediately and rejects late pushes and stale player text',async()=>{
 const t=setup();await settle();
 const old={id:1,original:'前の動画です',translated:'上一部影片',expiresAt:Date.now()/1000+30};
 const current={id:2,original:'次の動画です',translated:'下一部影片',expiresAt:Date.now()/1000+30};
 t.push(old,true,0);
 t.native(old.original,350);
 t.seek(true);
 assert.equal(t.rendered.at(-1).length,0);
 const reset=t.requests.at(-1);
 assert.equal(reset.message.type,'subtitle-reset');
 assert.equal(reset.message.nativeRevision,1);
 t.push(old,true,0);
 assert.equal(t.rendered.at(-1).length,0);
 reset.reply({ok:true,text:{running:true,nativeRevision:1}});
 await settle();t.seek(false);
 t.native(old.original,1200);
 assert.equal(t.requests.at(-1),reset,'old DOM text was not submitted again');
 t.push(old,true,0);
 assert.equal(t.rendered.at(-1).length,0);
 t.native(current.original,350);
 assert.equal(t.requests.at(-1).message.nativeRevision,1);
 assert.equal(t.requests.at(-1).message.text,current.original);
 t.push(current,true,1);
 assert.equal(t.rendered.at(-1)[0],current);
 t.push(null,false,1);
});

test('a new video key within the same player invalidates old captions even without navigation events',async()=>{
 const t=setup();await settle();
 const old={id:1,original:'前の動画です',translated:'上一部影片',expiresAt:Date.now()/1000+30};
 t.push(old,true,0);
 t.native(old.original,350);
 t.changeVideo('next');
 t.native(old.original,350);
 assert.equal(t.rendered.at(-1).length,0);
 const reset=t.requests.at(-1);
 assert.equal(reset.message.type,'subtitle-reset');
 reset.reply({ok:true,text:{running:true,nativeRevision:1}});
 await settle();
 t.native('新しい字幕です。',350);
 assert.equal(t.requests.at(-1).message.text,'新しい字幕です。');
 assert.equal(t.requests.at(-1).message.nativeRevision,1);
 t.push(null,false,1);
});

test('a new content document resets an old running capture before rendering its first poll',async()=>{
 const t=setup();await settle();
 const old={id:1,original:'前の動画です',translated:'上一部影片',expiresAt:Date.now()/1000+30};
 t.poll();
 t.statusRequests[0].reply({ok:true,text:{running:true,nativeRevision:3,items:[old]}});
 await settle();
 assert.equal(t.rendered.at(-1).length,0);
 const reset=t.requests.at(-1);
 assert.equal(reset.message.type,'subtitle-reset');
 assert.equal(reset.message.nativeRevision,4);
 reset.reply({ok:true,text:{running:true,nativeRevision:4}});
 await settle();
 t.push(null,false,4);
});

test('a blank live-chat reply is not cached or rendered as a successful translation',async()=>{
 const t=setup();await settle();const node=t.makeNode('もう一度翻訳してください');
 t.chat.push(node);t.scan();await settle();
 assert.equal(node.lines[0].textContent,'中：翻譯中…');
 t.requests[0].reply({ok:true,text:' '});await settle();
 assert.equal(t.requests.length,1);
 assert.equal(node.lines[0].textContent,'中：翻譯暫時失敗。');
 const retry=node.lines[0].children[0];
 retry.onclick({preventDefault(){},stopPropagation(){}});await settle();
 t.requests[1].reply({ok:true,text:'請再翻譯一次'});await settle();
 assert.equal(node.lines[0].textContent,'中：請再翻譯一次');
});

test('a terminal background failure stops instead of creating a retry loop',async()=>{
 const t=setup();await settle();const node=t.makeNode('翻訳が失敗するコメントです');
 t.chat.push(node);t.scan();await settle();
 t.requests[0].reply({ok:false,error:'background retries exhausted'});await settle();
 assert.equal(node.lines[0].textContent,'中：翻譯暫時失敗。');
 t.scan();t.scan();await settle();
 assert.equal(t.requests.length,1);
 const retry=node.lines[0].children[0];assert.equal(retry.textContent,'再試一次');
 retry.onclick({preventDefault(){},stopPropagation(){}});await settle();
 assert.equal(t.requests.length,2);
 retry.onclick({preventDefault(){},stopPropagation(){}});await settle();assert.equal(t.requests.length,2);
 t.requests[1].reply({ok:true,text:'重試成功'});await settle();
 assert.equal(node.lines[0].textContent,'中：重試成功');
});

test('a synchronous messaging failure does not strand subsequent chat translations',async()=>{
 const t=setup();await settle();
 const send=t.runtime.sendMessage;
 let blocked=0;
 t.runtime.sendMessage=(message,reply)=>{
  if(message.type==='translate' && blocked++<3) throw new Error('Extension message could not be sent');
  send(message,reply);
 };
 for(let i=0;i<4;i++) t.chat.push(t.makeNode(`コメントの番号は${i}です。`));
 t.scan();await settle();
 assert.equal(t.requests.length,1);
 t.requests[0].reply({ok:true,text:'留言編號是零。'});await settle();
 assert.equal(t.chat[0].lines[0].textContent,'中：留言編號是零。');
});

test('YouTube live chat survives selector changes through its semantic log region',async()=>{
 const t=setup(true);await settle();
 const node=t.makeNode('新しい配信コメントです');node.children=[];node.querySelectorAll=()=>[];node.closest=()=>null;
 t.chat.push(node);t.scan();await settle();
 assert.equal(t.requests.length,1);
 assert.equal(t.requests[0].message.text,'新しい配信コメントです');
});

test('YouTube live chat keeps a multi-line Japanese message as one translated row',async()=>{
 const t=setup();await settle();
 const node=t.makeNode('今日は長い話をします。\nまず最初の話です。\n次に二つ目の話です。');
 t.chat.push(node);t.scan();await settle();
 assert.equal(t.requests.length,1);
 t.requests[0].reply({ok:true,text:'今天要說一段很長的話。首先是第一件事。接著是第二件事。'});await settle();
 assert.equal(node.lines.length,1);
 assert.equal(node.lines[0].textContent,'中：今天要說一段很長的話。首先是第一件事。接著是第二件事。');
});

test('YouTube title translation supports the current alternate heading structure',async()=>{
 const t=setup(false,{selector:'#above-the-fold #title h1',text:'雑談しながら配信します'});await settle();
 assert.equal(t.requests.length,1);
 assert.equal(t.requests[0].message.text,'雑談しながら配信します');
 t.requests[0].reply({ok:true,text:'一邊聊天一邊直播'});await settle();
 assert.equal(t.title.lines[0].textContent,'中：一邊聊天一邊直播');
});

test('a title node rebuilt while translation is pending can be retried',async()=>{
 const t=setup(false,{selector:'ytd-watch-metadata h1 yt-formatted-string',text:'新しい配信です'});await settle();
 assert.equal(t.requests.length,1);
 t.title.isConnected=false;
 t.requests[0].reply({ok:true,text:'新的直播'});await settle();
 t.title.isConnected=true;t.scan();await settle();
 assert.equal(t.requests.length,1,'the cached result should be reused without a second network request');
 assert.equal(t.title.lines.find(line=>!line.removed).textContent,'中：新的直播');
});


test('a Japanese title is removed when a reused heading changes to Chinese',async()=>{
 const t=setup(false,{selector:'#above-the-fold #title h1',text:'日本語の配信です'});await settle();
 t.requests[0].reply({ok:true,text:'日文直播'});await settle();
 t.title.textContent='中文影片標題';t.scan();await settle();
 assert.equal(t.title.lines.filter(l=>!l.removed).length,0);
});

test('a slower old translation cannot remove or overwrite a newer reused line',async()=>{
 const t=setup(false,{selector:'#above-the-fold #title h1',text:'古い配信です'});await settle();
 t.title.textContent='新しい配信です';t.scan();await settle();
 t.requests[1].reply({ok:true,text:'新的直播'});await settle();
 t.requests[0].reply({ok:true,text:'舊的直播'});await settle();
 assert.equal(t.title.lines.find(l=>!l.removed).textContent,'中：新的直播');
 t.scan();await settle();assert.equal(t.requests.length,2);
});


test('a title translated before a language change is restored when it returns',async()=>{
 const t=setup(false,{selector:'#above-the-fold #title h1',text:'日本語の配信です'});await settle();
 t.requests[0].reply({ok:true,text:'日文直播'});await settle();
 t.title.textContent='中文影片';t.scan();await settle();
 t.title.textContent='日本語の配信です';t.scan();await settle();
 assert.equal(t.title.lines.find(l=>!l.removed).textContent,'中：日文直播');
 assert.equal(t.requests.length,1);
});


test('repeated chat on another YouTube video is translated in its channel context',async()=>{
 const t=setup();await settle();
 const text='こんばんは、カノです';
 t.chat.push(t.makeNode(text));t.scan();await settle();
 t.requests[0].reply({ok:true,text:'晚安，我是小鹿'});await settle();
 t.navigate('https://www.youtube.com/watch?v=another');
 const next=t.makeNode(text);
 t.chat.splice(0,1,next);t.scan();await settle();
 const latest=t.requests.filter(request=>request.message.type==='translate').at(-1);
 assert.notEqual(latest,t.requests[0],'the first channel’s cached translation does not cross video navigation');
 latest.reply({ok:true,text:'晚安，我是鹿乃'});await settle();
 assert.equal(next.lines[0].textContent,'中：晚安，我是鹿乃');
});

test('native CC redraws share one quick read, detach on stop and never leak across a seek',async()=>{
 const t=setup();await settle();
 t.mountCC();t.push(null,true,0);
 assert.equal(t.observing(),true);
 t.redraw('今夜');t.redraw('今夜は雪です。');
 assert.equal(t.requests.length,0);
 t.frame();
 assert.deepEqual(t.requests.map(r=>r.message.text),['今夜は雪です。']);
 t.native('今夜は雪です。',300);
 assert.equal(t.requests.length,1,'the fallback poll must not duplicate the new caption');
 t.redraw('古い未確定字幕');t.seek(true);t.frame();
 assert.equal(t.observing(),false);
 assert.deepEqual(t.requests.map(r=>r.message.type),['native-caption','subtitle-reset']);
 t.requests.at(-1).reply({ok:true,text:{running:true,nativeRevision:1}});
 await settle();t.redraw('新しい動画です。');t.seek(false);
 assert.equal(t.observing(),true);
 t.redraw('停止後は送らない');t.push(null,false,1);t.frame();
 assert.equal(t.observing(),false);
 assert.equal(t.requests.at(-1).message.text,'新しい動画です。');
});

test('YouTube live chat never sends a hidden fallback, editor descendant or sensitive label',async()=>{
 const t=setup();await settle();
 const node=t.makeNode('この文字は非表示です。');
 node.innerText='';
 t.chat.push(node);t.scan();await settle();
 assert.equal(t.requests.length,0);
 node.innerText='認\u200b証コードです。';
 t.scan();await settle();
 assert.equal(t.requests.length,0);
 node.innerText='もうすぐ始まります。';
 node.firstElementChild={};
 node.querySelector=s=>s.includes('[contenteditable]')?node.firstElementChild:null;
 t.scan();await settle();
 assert.equal(t.requests.length,0);
 node.firstElementChild=null;
 t.scan();await settle();
 assert.equal(t.requests.length,1);
 assert.equal(t.requests[0].message.text,node.innerText);
 assert.equal(node.lines[0].attrs.get('data-vlr'),'');
 node.inert=true;
 t.requests[0].reply({ok:true,text:'即將開始。'});await settle();
 assert.equal(node.lines.filter(line=>line.isConnected).length,0);
 node.inert=false;
 t.scan();await settle();
 assert.equal(node.lines.find(line=>line.isConnected).textContent,'中：即將開始。');
});

test('queued YouTube messages are rechecked before sending and old replies cannot repaint a recycled editor',async()=>{
 const t=setup();await settle();
 for(let i=0;i<5;i++)t.chat.push(t.makeNode('本日の配信を楽しみにしています。'+i));
 t.scan();await settle();
 assert.equal(t.requests.length,3);
 for(const node of t.chat)node.isContentEditable=true;
 for(const r of t.requests.slice())r.reply({ok:true,text:'期待今天的直播。'});
 await settle();await settle();
 assert.equal(t.requests.length,3);
 assert.ok(t.chat.every(node=>node.lines.every(line=>!line.isConnected)));
});

test('a new video without navigation events cannot reuse a pending live message owner',async()=>{
 const t=setup();await settle();
 const node=t.makeNode('今日も配信ありがとう。');
 t.chat.push(node);t.scan();await settle();
 assert.equal(t.requests.length,1);
 t.changeVideo('next');t.scan();await settle();
 assert.equal(t.requests.length,2);
 t.requests[0].reply({ok:true,text:'上個影片'});await settle();
 assert.equal(node.lines.filter(l=>l.isConnected).length,1);
 assert.doesNotMatch(node.lines.find(l=>l.isConnected).textContent,/上個影片/u);
 t.requests[1].reply({ok:true,text:'這個影片'});await settle();
 assert.equal(node.lines.find(l=>l.isConnected).textContent,'中：這個影片');
 t.scan();await settle();
 assert.equal(t.requests.length,2);
});

test('a returning live chat frame recovers missed rows once without top-frame polling',async()=>{
 const t=setup(false,null,true);await settle();
 const queries=()=>t.selectors.filter(s=>s.includes('yt-live-chat-text-message-renderer')).length;
 const before=queries();
 t.visible(false);
 const row=t.makeNode('新しい配信を楽しみにしています。');t.chat.push(row);
 await settle();
 assert.equal(queries(),before);
 assert.equal(t.requests.length,0);
 t.visible(true);await settle();
 assert.equal(queries(),before+1);
 assert.deepEqual(t.requests.map(r=>r.message.text),[row.textContent]);
 t.requests[0].reply({ok:true,text:'期待新直播。'});await settle();
 t.visible(false);t.visible(true);await settle();
 assert.equal(t.requests.length,1);
 assert.equal(row.lines.filter(l=>l.isConnected).length,1);
 t.toggle(false);t.visible(false);
 t.chat.push(t.makeNode('停止中のコメントです。'));
 t.visible(true);await settle();
 assert.equal(t.requests.length,1);
 assert.equal(t.statusRequests.length,0);
 assert.equal(t.intervals.size,0);
});
