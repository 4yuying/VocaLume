import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

/** Live chat and comment translation with a recyclable node, as a virtualized
 * list gives us: the same element object is reused for a different message. */
function setup(semanticOnly=false,titleConfig=null){
 const chat=[], requests=[], statusRequests=[], rendered=[], intervals=new Map(), selectors=[], events={}, listeners=[]; let change, navigate;
 let now=Date.now(), nativeText='';
 const video={tagName:'VIDEO',paused:false,seeking:false};
 const makeLine=()=>({className:'',textContent:'',dataset:{},children:[],isConnected:false,
  classList:{add(){},remove(){},toggle(){}},style:{setProperty(){}},
  setAttribute(){},append(...kids){this.children.push(...kids);},replaceChildren(...kids){this.children=kids;},
  addEventListener(name,fn){this['on'+name]=fn;},insertAdjacentElement(){},remove(){this.removed=true;}});
 const makeNode=text=>{
  const lines=[];
  const node={textContent:text,isConnected:true,lines,
   closest(){return node;},
   parentElement:{querySelector:selector=>selector.includes('jtl-')?lines.find(l=>!l.removed):null},
   insertAdjacentElement(_,line){lines.push(line);}};
  return node;
 };
 const title=titleConfig?makeNode(titleConfig.text):null;
 const overlayClasses=new Set(),frames=[];
 const overlayStyle={};
 const overlay={...makeLine(),style:{setProperty:(name,value)=>{overlayStyle[name]=value;}},overlayStyle,classList:{add(){},remove(){},toggle:(name,on)=>on?overlayClasses.add(name):overlayClasses.delete(name),contains:name=>overlayClasses.has(name)},captionWindow:{apply(){},render:rows=>rendered.push(rows),useFrame:(key,relative,fixed)=>frames.push([key,relative,fixed])},overlayClasses,frames};
 const playerClasses=new Set();
 const player={classList:{toggle(name,force){if(force??!playerClasses.has(name))playerClasses.add(name);else playerClasses.delete(name);},remove(name){playerClasses.delete(name);},contains:name=>playerClasses.has(name)},append(child){child.parentElement=player;},contains:()=>true,
  getBoundingClientRect:()=>({left:0,right:1600,width:1600}),video:null,querySelector(selector){return selector==='video'?player.video:null;}};
 const document={documentElement:{},
  querySelector:selector=>selector==='#jtl-subtitles'?overlay:selector==='#movie_player'?player:selector==='#movie_player video'?video:selector===titleConfig?.selector?title:null,
  // Match the live-chat message selector only; the composer selector also
  // mentions yt-live-chat and must not receive these nodes.
  querySelectorAll:selector=>{
   selectors.push(selector);
   if(selector.includes('.ytp-caption-segment'))return nativeText?[{textContent:nativeText}]:[];
   if(selector==='.jtl-title')return title?.lines.filter(line=>!line.removed)||[];
   if(selector===titleConfig?.selector)return [title].filter(node=>node.isConnected);
   if(!semanticOnly&&selector.includes('yt-live-chat-text-message-renderer'))return chat;
   if(semanticOnly&&selector==='[role="log"]')return [{querySelectorAll:()=>chat}];
   if(semanticOnly&&selector.startsWith('[role="log"] :is('))return chat;
   return [];
  },
  createElement:()=>makeLine(),
  addEventListener:(name,fn)=>{events[name]=fn;if(name==='yt-navigate-start')navigate=fn;}};
 const location=new URL('https://www.youtube.com/watch?v=fixture');
 const window={location};window.top=window;
 const chrome={storage:{local:{get:()=>Promise.resolve({websiteTextOptInEnabled:true})},
   onChanged:{addListener:f=>change=f}},
  runtime:{onMessage:{addListener:f=>listeners.push(f)},sendMessage:(message,reply)=>(message.type==='subtitles'?statusRequests:requests).push({message,reply})}};
 let scan;
 const root={nodeType:1,isConnected:true,closest:()=>null,matches:()=>false,querySelectorAll:document.querySelectorAll};
 vm.runInNewContext(['caption-window.js','translation-guards.js','dom-changes.js','content.js'].map(file=>fs.readFileSync(new URL(`../${file}`,import.meta.url),'utf8')).join('\n'),
  {chrome,window,location,document,Date:{now:()=>now},MutationObserver:class{constructor(fn){scan=fn;}observe(){}disconnect(){}},
   setInterval(fn,delay){intervals.set(delay,fn);return delay;},clearInterval(id){intervals.delete(id);},setTimeout(fn,delay){if(delay===250)fn();return 0;},clearTimeout(){},console});
 return {chat,title,requests,statusRequests,makeNode,selectors,intervals,overlay,player,playerClasses,location,events,setBody:body=>{document.body=body;},setFullscreen:element=>{document.fullscreenElement=element;},
  mutate:records=>scan(records),
  scan:()=>scan([{type:'childList',target:root,addedNodes:[root],removedNodes:[]}]),navigate:href=>{if(href)window.location.href=href;navigate?.();},runtime:chrome.runtime,
  rendered,poll:()=>events.visibilitychange(),
  changeVideo(id){location.searchParams.set('v',id);},
  push:(item,running,revisionOrNative)=>listeners.forEach(receive=>receive({type:'subtitle-update',item,running,
   ...(typeof revisionOrNative==='boolean'?{nativeCaptions:revisionOrNative}:{nativeRevision:revisionOrNative})},{})),
  seek(seeking){video.seeking=seeking;events[seeking?'seeking':'seeked']?.({target:video});},
  native(text,time,isPaused=false){nativeText=text;now+=time;video.paused=isPaused;intervals.get(350)?.();},
  toggle:v=>change({websiteTextOptInEnabled:{newValue:v}},'local'),
  toggleSettings:settings=>change({subtitleSettings:{newValue:settings}},'local')};
}

const settle=async()=>{for(let i=0;i<4;i++)await Promise.resolve();};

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

test('on watch pages the caption overlay mounts inside the YouTube player and leaves it elsewhere',async()=>{
 const t=setup();await settle();
 t.push({id:1,original:'今',translated:'現在',expiresAt:Date.now()/1000+30},true);
 assert.equal(t.overlay.parentElement,t.player);
 assert.ok(t.overlay.overlayClasses.has('jtl-in-player'));
 assert.deepEqual(t.overlay.frames.at(-1),['youtubePlayerCaptionRect',true,true]);
 // SPA navigation to a non-watch page falls back to a viewport-fixed overlay on <body>.
 const body={append(child){child.parentElement=body;}};
 t.setBody(body);
 t.location.pathname='/feed/subscriptions';
 t.events['yt-navigate-finish']();
 assert.equal(t.overlay.parentElement,body);
 assert.ok(!t.overlay.overlayClasses.has('jtl-in-player'));
 assert.deepEqual(t.overlay.frames.at(-1),['youtubeCaptionRect',false,false]);
 // Returning to a live page re-attaches it to the player.
 t.location.pathname='/live/abc';
 t.events['yt-navigate-finish']();
 assert.equal(t.overlay.parentElement,t.player);
});

test('in YouTube fullscreen the overlay stays in the player inside the fullscreen container',async()=>{
 const t=setup();await settle();
 // YouTube makes an ancestor of #movie_player (ytd-app) the fullscreen element.
 const app={contains:node=>node===t.player,append(child){child.parentElement=app;}};
 t.setFullscreen(app);
 t.push({id:1,original:'今',translated:'現在',expiresAt:Date.now()/1000+30},true);
 t.events.fullscreenchange();
 assert.equal(t.overlay.parentElement,t.player);
 assert.ok(t.overlay.overlayClasses.has('jtl-in-player'));
 // Another element in fullscreen (not containing the player) hosts the overlay instead.
 const other={contains:()=>false,append(child){child.parentElement=other;}};
 t.setFullscreen(other);
 t.events.fullscreenchange();
 assert.equal(t.overlay.parentElement,other);
 assert.ok(!t.overlay.overlayClasses.has('jtl-in-player'));
});

test('in the player the captions centre on the video picture, which live chat in fullscreen can narrow',async()=>{
 const t=setup();await settle();
 // Fullscreen with live chat: the picture fills only the left 1200px of a 1600px player.
 t.player.video={getBoundingClientRect:()=>({left:0,right:1200,width:1200})};
 t.push({id:1,original:'今',translated:'現在',expiresAt:Date.now()/1000+30},true);
 t.setFullscreen?.(null);t.events['yt-navigate-finish']();
 assert.equal(t.overlay.overlayStyle['--vocalume-video-center'],'600px');
 assert.equal(t.overlay.overlayStyle['--vocalume-video-width'],'1200px');
 // Without a measurable picture the stylesheet falls back to the player centre.
 t.player.video=null;t.events['yt-navigate-finish']();
 assert.equal(t.overlay.overlayStyle['--vocalume-video-center'],'');
});

test('the Original preset shows one caption at a time and clears it; Enhanced rolls two sentences',async()=>{
 const t=setup();await settle();
 const at=Date.now()/1000;
 const caption=(id,original,translated,extra={})=>({id,original,translated,updatedAt:at,expiresAt:at+5,final:true,...extra});
 const texts=()=>Array.from(t.rendered.at(-1)||[],row=>row.original);
 // Enhanced, the default: the completed sentence stays above the next one.
 t.push(caption(1,'今日は','今天'),true);t.push(caption(2,'雨です','下雨'),true);
 assert.deepEqual(texts(),['今日は','雨です']);
 // Original: upstream's single caption, replaced by the next and cleared by an empty update.
 t.toggleSettings({captionPreset:'original'});
 assert.deepEqual(texts(),[],'switching starts clean');
 t.push(caption(3,'明日は','明天'),true);
 assert.deepEqual(texts(),['明日は']);
 t.push(caption(4,'晴れ','',{pending:true,final:false}),true);
 assert.deepEqual(texts(),['晴れ'],'the next caption replaces it at once');
 t.push(null,true);
 assert.deepEqual(texts(),[]);
 // Back to Enhanced: two sentences again.
 t.toggleSettings({captionPreset:'enhanced'});
 t.push(caption(5,'また','再'),true);t.push(caption(6,'ね','見'),true);
 assert.deepEqual(texts(),['また','ね']);
});

test('App captions in the player hide YouTube\'s own CC line so the two never paint on one line',async()=>{
 const t=setup();await settle();
 // Shared App audio (nativeCaptions off): our two-line captions show.
 const now=Date.now()/1000;
 t.push({id:1,source:'shared',original:'エブリンだね',translated:'是艾芙琳啊',final:true,updatedAt:now,expiresAt:now+30},true,false);
 assert.equal(t.playerClasses.has('jtl-native-active'),true,'YouTube\'s caption line is hidden under ours');
 // Captions stop: YouTube's own CC comes back.
 t.push(null,false);
 assert.equal(t.playerClasses.has('jtl-native-active'),false);
});

test('a stopped session clears the player captions, even when a late finished line still arrives',async()=>{
 const t=setup();await settle();
 t.push({recordingRows:[{original:'何ですか',translated:'是什麼？'}]},true);
 assert.equal(t.rendered.at(-1).length,1);
 // Stop: the last drained sentence arrives after capture ended.
 t.push({recordingRows:[{original:'何ですか',translated:'是什麼？'}]},false);
 assert.deepEqual(Array.from(t.rendered.at(-1)),[]);
 assert.equal(t.intervals.has(700),false,'no more polling once ready');
});
