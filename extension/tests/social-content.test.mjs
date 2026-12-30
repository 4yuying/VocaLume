import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {isStandaloneGreeting} from '../streamer-vocabulary.mjs';

const source=['translation-guards.js','dom-changes.js','social-content.js'].map(file=>fs.readFileSync(new URL(`../${file}`,import.meta.url),'utf8')).join('\n');
const settle=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};

function setup(hostname,japaneseOverride,composerDistractor,semanticOnly=false,genericEnabled=false,languageSettings={},wrappedComposer=false,bilibiliPanelOnly=false){
 const requests=[], statusRequests=[], selectors=[], documentEvents={}, storageListeners=[], rendered=[];
 let now=0, runtimeListener;
 const translationLines=[];
 const controls=[];
 const japanese=japaneseOverride||{textContent:'配信ありがとう',innerText:'配信ありがとう',children:[],isConnected:true,
  querySelector(){return null;},querySelectorAll(){return [];},
  closest:selector=>selector.includes('.jtl-social-')?null:null,
  parentElement:{querySelector:()=>translationLines.find(x=>x.isConnected)},
  insertAdjacentElement(_,line){line.isConnected=true;translationLines.push(line);}};
 const composerHost={append(node){node.isConnected=true;controls.push(node);}};
 const box={value:'今天也很可愛',isConnected:true,focus(){},dispatchEvent(){},addEventListener(){},
  matches(selector){return /textarea|textbox|contenteditable|comment|message|chat|reply/.test(selector);},
  getAttribute(name){return name==='role'?'textbox':name==='placeholder'&&!bilibiliPanelOnly?'Write a comment':'';},
  getBoundingClientRect(){return {width:300,height:40};},
  closest(selector){return selector.includes('.jtl-social-controls')?null:composerHost;},parentElement:composerHost};
 const shell={textContent:'今天也很可愛',isConnected:true,readOnly:false,closest:()=>null,
  getBoundingClientRect(){return {width:300,height:40};},
  dispatchEvent(){throw Error('must not edit the chat-input wrapper');},focus(){}};
 const makeElement=tag=>({tagName:tag.toUpperCase(),children:[],isConnected:false,className:'',textContent:'',dataset:{},style:{setProperty(){}},
  classList:{add(){}},setAttribute(){},addEventListener(name,fn){this['on'+name]=fn;},append(...kids){this.children.push(...kids);},
  querySelector(){return null;},remove(){this.isConnected=false;}});
 const document={documentElement:{},body:{append(node){node.isConnected=true;if(node.id==='jtl-social-subtitles')node.parentElement=document.body;if(node.className==='jtl-social-controls')controls.push(node);}},
  querySelectorAll(selector){
   selectors.push(selector);
   if(selector==='.jtl-social-translation,.jtl-social-controls')return [...translationLines,...controls].filter(node=>node.isConnected);
   if(selector==='.jtl-social-translation')return translationLines.filter(node=>node.isConnected);
   if(wrappedComposer&&selector==='[data-a-target="chat-input"]')return [shell];
   if(hostname.endsWith('discord.com')&&selector==='[id^="message-content-"]')return Array.isArray(japanese)?japanese:[japanese];
   if(!semanticOnly&&(selector.includes('danmaku-content')||selector.includes('chat-message')||selector.includes('chat-line-message-body')||
      ((hostname.includes('facebook')||hostname.includes('instagram'))&&selector.includes('[dir="auto"]'))||
      (hostname==='example.com'&&(selector.includes('comment')||selector.includes('role="article"')))))return Array.isArray(japanese)?japanese:[japanese];
   if(semanticOnly&&selector.startsWith(':is([role="log"]'))return Array.isArray(japanese)?japanese:[japanese];
   if(semanticOnly&&selector.includes('[role="log"]'))return [{querySelectorAll:()=>Array.isArray(japanese)?japanese:[japanese]}];
   if(bilibiliPanelOnly)return selector==='#chat-control-panel-vm textarea'?[box]:[];
   if(selector.includes('chat-input textarea')||selector.includes('comment-input"] textarea')||selector.includes('data-a-target="chat-input"')||
      ((hostname.includes('facebook')||hostname.includes('instagram')||hostname==='example.com')&&(selector.includes('comment')||selector.includes('role="textbox"'))))return [box];
   if(composerDistractor&&selector.includes('textarea:not([disabled])'))return [composerDistractor];
   return [];
  },
  createElement:makeElement,addEventListener(name,fn){documentEvents[name]=fn;},createRange:()=>({selectNodeContents(){}})};
 const window={innerWidth:1200,innerHeight:800,getSelection:()=>({removeAllRanges(){},addRange(){}}),JtlCaptionWindow:class{constructor(){} render(rows){rendered.push(rows);} apply(){}}};window.top=window;
 const chrome={runtime:{lastError:null,onMessage:{addListener(fn){runtimeListener=fn;}},sendMessage(message,reply){(message.type==='subtitles'?statusRequests:requests).push({message,reply});}},
  storage:{local:{get:()=>Promise.resolve({websiteTextOptInEnabled:true,languageSettings,genericSiteAccess:genericEnabled?{[hostname]:true}:{}})},onChanged:{addListener(fn){storageListeners.push(fn);}}}};
 let scan,disconnected=false,expiry,intervalCount=0;
 const root={nodeType:1,isConnected:true,closest:()=>null,matches:()=>false,querySelectorAll:document.querySelectorAll};
 const location={hostname,href:'https://'+hostname+'/first'};
 const segments=new WeakSet(),reader={isSegment:node=>segments.has(node)};
 const layout={observed:0,disconnects:0};
 class ResizeObserver {observe(){layout.observed++;}disconnect(){layout.disconnects++;}}
 vm.runInNewContext(source,{ResizeObserver,__vocalumeReaderInternals:reader,Date:{now:()=>now},VocaLumeStreamerVocabulary:{isStandaloneGreeting},window,document,location,chrome,MutationObserver:class{constructor(fn){scan=fn;}observe(){}disconnect(){disconnected=true;}},setTimeout(fn,delay){if(delay===250||delay===350||delay===0)fn();else expiry=fn;return delay;},clearTimeout(){},setInterval(){intervalCount++;},Event:class{},InputEvent:class{}});
 return {requests,statusRequests,translationLines,controls,box,shell,selectors,rendered,node:japanese,location,segments,layout,reader,
  mutate:records=>scan(records),
  removed(node){
   node.nodeType=1;
   node.isConnected=false;
   scan([{type:'childList',target:root,addedNodes:[],removedNodes:[node]}]);
  },
  scan:()=>scan([{type:'childList',target:root,addedNodes:[root],removedNodes:[]}]),
  removeLine(line){
   line.remove();
   line.nodeType=1;line.closest=selector=>selector.includes('jtl-')?line:null;
   scan([{type:'childList',target:Object.assign(japanese.parentElement,{nodeType:1}),addedNodes:[],removedNodes:[line]}]);
  },
  fullscreen(element){document.fullscreenElement=element;documentEvents.fullscreenchange?.();},body:document.body,
  poll:()=>documentEvents.visibilitychange(), runtime:chrome.runtime,stopped:()=>disconnected,
  intervalCount:()=>intervalCount,expire:()=>expiry(),expiryCallback:()=>expiry,
  compose(type){documentEvents[type]({composedPath:()=>[box]});},
  edit(value){box.value=value;documentEvents.input({composedPath:()=>[box]});},
  advance:ms=>now+=ms, visibility:hidden=>{document.hidden=hidden;documentEvents.visibilitychange();}, push:(item,running)=>runtimeListener({type:'subtitle-update',item,running}),
  update:values=>storageListeners.forEach(fn=>fn(Object.fromEntries(Object.entries(values).map(([key,newValue])=>[key,{newValue}])),'local')),
  languages:value=>storageListeners.forEach(fn=>fn({languageSettings:{newValue:value}},'local')),
  provider:()=>storageListeners.forEach(fn=>fn({cloudTranslation:{newValue:{}}},'local'))};
}

test('a translation cannot overwrite a new draft that repeats the earlier text',async()=>{
 const t=setup('www.instagram.com');await settle();
 const [button,status]=t.controls[0].children;
 const original=t.box.value;
 void button.onclick({preventDefault(){},stopPropagation(){}});
 const request=t.requests.find(r=>r.message.type==='make-draft');
 t.edit('');
 t.edit(original);
 request.reply({ok:true,text:{draft:'前の下書き'}});await settle();
 assert.equal(t.box.value,original);
 assert.match(status.textContent,/原文已修改/);
});

test('a newer stop cancels stale startup settings on social sites',async()=>{
 for(const key of ['translationEnabled','extensionEnabled','websiteTextOptInEnabled']){
  const t=setup('www.twitch.tv');t.update({[key]:false});await settle();
  assert.equal(t.requests.length,0,key);
 }
});

test('social opt-in and power changes take effect as a single update',async()=>{
 const t=setup('www.twitch.tv');t.update({websiteTextOptInEnabled:false});await settle();
 const before=t.requests.length;
 t.node.textContent='この文章を送信しないでください。';
 t.update({websiteTextOptInEnabled:true,translationEnabled:false});await settle();
 assert.equal(t.requests.length,before);
 t.update({translationEnabled:true,languageSettings:{readSource:'ja',readTarget:'en'}});await settle();
 assert.equal(t.requests.length,before);
});

test('idle social tabs do not poll, and pushed captions still expire',async()=>{
 const t=setup('example.com');await settle();
 assert.equal(t.intervalCount(),0);
 assert.equal(t.statusRequests.length,0);
 t.visibility(true);t.advance(20_000);assert.equal(t.statusRequests.length,0);
 t.visibility(false);assert.equal(t.statusRequests.length,1,'returning to the tab refreshes immediately');
 t.statusRequests[0].reply({ok:true,text:{running:false,items:[]}});await settle();
 t.push({original:'こんにちは',translated:'你好',expiresAt:22},true);
 assert.equal(t.rendered.at(-1)[0].translated,'你好');
 t.advance(2005);t.expire();
 assert.equal(t.rendered.at(-1).length,0);
 assert.equal(t.statusRequests.length,1,'display and expiry do not query the background worker');
});

test('a hidden tab cannot show stale captions until its next successful poll',async()=>{
 const t=setup('example.com');await settle();
 t.push({original:'まだ話しています',expiresAt:3},true);
 t.visibility(true);t.push({original:'別の文です',expiresAt:5},true);
 t.advance(6000);t.visibility(false);
 assert.equal(t.rendered.at(-1).length,0);
 assert.equal(t.statusRequests.length,1);
 t.statusRequests[0].reply({ok:true,text:{running:true,items:[{original:'新しい話です',expiresAt:10}]}});await settle();
 assert.equal(t.rendered.at(-1)[0].original,'新しい話です');
});

test('social caption timers cannot erase a newer lease, and silent rows do not hold the window',async()=>{
 const t=setup('example.com');await settle();
 t.push({original:'一つ目',expiresAt:1},true);
 const first=t.expiryCallback();
 t.advance(500);
 t.push({recordingRows:[{original:'本当に'},{original:'本当に'}],expiresAt:4},true);
 t.advance(600);first();
 assert.equal(t.rendered.at(-1).length,2);
 t.push({recordingRows:[{original:' '},{original:'まだです',expired:true}],expiresAt:5},true);
 assert.equal(t.rendered.at(-1).length,0);
});

test('leaving fullscreen restores tracking after the host was removed',async()=>{
 const t=setup('example.com');await settle();
 let box,restored=0;
 t.fullscreen({append(node){box=node;node.isConnected=true;node.parentElement=this;}});
 t.push({original:'前',translated:'譯文',expiresAt:15},true);
 box.controller.syncPointerTracking=()=>restored++;
 box.remove();box.parentElement=null;
 t.fullscreen(null);
 assert.equal(box.parentElement,t.body);
 assert.equal(restored,1);
 assert.equal(t.rendered.at(-1)[0].translated,'譯文');
 t.fullscreen(null);
 assert.equal(restored,1);
});

test('the caption window follows the page into and out of full screen',async()=>{
 const t=setup('example.com');await settle();
 let box;const stage={append(node){box=node;node.parentElement=stage;}};
 t.fullscreen(stage);assert.equal(box,undefined,'nothing to move before the first caption');
 t.fullscreen(null);t.push({original:'こんにちは',translated:'你好',expiresAt:20},true);
 t.fullscreen(stage);assert.equal(box.id,'jtl-social-subtitles');
 t.fullscreen(null);assert.equal(box.parentElement,t.body);
});

test('a detached social caption reuses its controller on the next update',async()=>{
 const t=setup('example.com');await settle();
 const mounted=[],stage={append(el){el.isConnected=true;el.parentElement=this;mounted.push(el);}};
 t.fullscreen(stage);
 t.push({original:'前半',expiresAt:10},true);
 const first=mounted[0],oldExpiry=t.expiryCallback();
 let restored=0;
 first.controller.syncPointerTracking=()=>restored++;
 first.remove();first.parentElement=null;
 t.push({original:'後半',expiresAt:15},true);
 oldExpiry();
 assert.equal(mounted.at(-1),first);
 assert.equal(first.isConnected,true);
 assert.equal(restored,1);
 assert.equal(t.rendered.at(-1)[0].original,'後半');
});

test('an older idle status response cannot erase a pushed caption',async()=>{
 const t=setup('example.com');await settle();void t.poll();
 t.push({original:'こんにちは',translated:'你好',expiresAt:20});
 assert.equal(t.rendered.at(-1)[0].translated,'你好');
 t.statusRequests[0].reply({ok:true,text:{running:false,items:[]}});await settle();
 assert.equal(t.rendered.at(-1)[0].translated,'你好');
});

test('changing reading language cannot reuse an older request or let its cleanup forget newer work',async()=>{
 const t=setup('www.twitch.tv');await settle();
 t.languages({readTarget:'en'});await settle();
 t.languages({readTarget:'zh'});await settle();
 assert.deepEqual(t.requests.map(r=>r.message.direction),['ja-zh','ja-en','ja-zh']);
 t.requests[0].reply({ok:true,text:'舊設定結果'});t.requests[1].reply({ok:true,text:'old English result'});await settle();
 assert.equal(t.translationLines.find(line=>line.isConnected).textContent,'中：翻譯中…');
 t.scan();await settle();assert.equal(t.requests.length,3,'old completion must not unmark the newer source');
 t.requests[2].reply({ok:true,text:'目前設定結果'});await settle();
 assert.equal(t.translationLines.find(line=>line.isConnected).textContent,'中：目前設定結果');
});

test('queued translations capture their own language and obsolete queues do not occupy new requests',async()=>{
 const nodes=Array.from({length:5},(_,index)=>({textContent:`新しいコメント${index}です`,innerText:`新しいコメント${index}です`,isConnected:true,
  querySelector(){return null;},querySelectorAll(){return [];},closest:()=>null,parentElement:{querySelector(){return null;}},insertAdjacentElement(){}}));
 const t=setup('www.twitch.tv',nodes);await settle();
 t.languages({readTarget:'en'});await settle();assert.equal(t.requests.length,3);
 for(let i=0;i<3;i++){t.requests[i].reply({ok:true,text:'舊結果'});await settle();}
 assert.equal(t.requests.length,6);
 assert.ok(t.requests.slice(3).every(r=>r.message.direction==='ja-en'));
 for(let i=3;i<8;i++){t.requests[i].reply({ok:true,text:'new translation'});await settle();}
 assert.equal(t.requests.length,8,'five current messages plus the three already active old messages');
});

test('a queued shared translation survives when its first message is recycled but another still needs it',async()=>{
 const nodes=Array.from({length:5},(_,index)=>({textContent:index<2?'同じコメントです':`新しいコメント${index}です`,innerText:index<2?'同じコメントです':`新しいコメント${index}です`,isConnected:true,
  querySelector(){return null;},querySelectorAll(){return [];},closest:()=>null,parentElement:{querySelector(){return null;}},insertAdjacentElement(){}}));
 const t=setup('www.twitch.tv',nodes);await settle();assert.equal(t.requests.length,3);
 nodes[1].isConnected=false;
 t.requests[0].reply({ok:true,text:'中文'});await settle();
 assert.equal(t.requests[3].message.text,'同じコメントです');
 for(let i=1;i<4;i++)t.requests[i].reply({ok:true,text:'同一則留言'});
 await settle();assert.equal(t.requests.length,4,'one live subscriber retains the shared request without wasting a retry');
});

test('Twitch and general social reading skip Chinese sentences containing a kana name',async()=>{
 const node=text=>({textContent:text,innerText:text,children:[],isConnected:true,querySelector(){return null;},querySelectorAll(){return [];},closest:()=>null,parentElement:{querySelector:()=>null},insertAdjacentElement(){}});
 for(const hostname of ['www.twitch.tv','www.facebook.com','www.instagram.com']){
  const t=setup(hostname,[node('我很喜歡まほろちゃん'),node('まほろ'),node('まほろの歌が好きです。')]);await settle();
  assert.deepEqual(t.requests.filter(r=>r.message.type==='translate').map(r=>r.message.text),['まほろの歌が好きです。']);
 }
});

test('romanized creator greetings are recognized in Twitch chat without treating ordinary English as Japanese',async()=>{
 const node=text=>({textContent:text,innerText:text,children:[],isConnected:true,querySelector(){return null;},querySelectorAll(){return [];},closest:()=>null,parentElement:{querySelector:()=>null},insertAdjacentElement(){}});
 const t=setup('www.twitch.tv',[node('Konmaho!'),node('This is konmahogany wood')]);await settle();
 const requests=t.requests.filter(r=>r.message.type==='translate');
 assert.equal(requests.length,1);assert.equal(requests[0].message.text,'Konmaho!');
});

test('recycled social messages clear old translations when the new message is already Chinese',async()=>{
 const t=setup('www.twitch.tv');await settle();t.requests[0].reply({ok:true,text:'謝謝直播'});await settle();
 t.node.textContent=t.node.innerText='我喜歡まほろ的歌';t.scan();await settle();
 assert.equal(t.translationLines.filter(line=>line.isConnected).length,0);
 assert.equal(t.requests.length,1);
 t.node.textContent=t.node.innerText='配信ありがとう';t.scan();await settle();
 assert.equal(t.translationLines.find(line=>line.isConnected).textContent,'中：謝謝直播');
});

test('an old social request cannot remove the translation for newer text in the same node',async()=>{
 const t=setup('www.twitch.tv');await settle();
 t.node.textContent=t.node.innerText='まほろは明日来ません。';t.scan();await settle();
 t.requests[1].reply({ok:true,text:'まほろ明天不會來。'});await settle();
 t.requests[0].reply({ok:true,text:'謝謝直播'});await settle();
 assert.equal(t.translationLines.find(line=>line.isConnected).textContent,'中：まほろ明天不會來。');
 t.scan();await settle();assert.equal(t.requests.length,2);
});

test('social live chat limits restored history and starts newest messages first',async()=>{
 const nodes=Array.from({length:40},(_,index)=>({textContent:`新しいコメント${index}です`,innerText:`新しいコメント${index}です`,isConnected:true,
  querySelector(){return null;},querySelectorAll(){return [];},closest:()=>null,
  parentElement:{querySelector(){return null;}},insertAdjacentElement(){}}));
 const t=setup('live.bilibili.com',nodes);await settle();
 const translated=t.requests.filter(request=>request.message.type==='translate');
 assert.equal(translated.length,3);
 assert.deepEqual(translated.map(request=>request.message.text),[
  '新しいコメント39です','新しいコメント38です','新しいコメント37です'
 ]);
});

test('semantic live region keeps chat translation working after site selectors change',async()=>{
 const t=setup('www.tiktok.com',null,null,true);await settle();
 const request=t.requests.find(x=>x.message.type==='translate');
 assert.equal(request.message.text,'配信ありがとう');
 request.reply({ok:true,text:'謝謝直播'});await settle();
 assert.equal(t.translationLines[0].textContent,'中：謝謝直播');
});

test('social live chat treats a blank success as a failure',async()=>{
 const t=setup('www.tiktok.com');await settle();
 assert.equal(t.translationLines[0].textContent,'中：翻譯中…');
 t.requests[0].reply({ok:true,text:' '});await settle();
 assert.equal(t.requests.filter(x=>x.message.type==='translate').length,1);
 assert.equal(t.translationLines[0].textContent,'中：翻譯暫時失敗。');
 t.translationLines[0].children[0].onclick({preventDefault(){},stopPropagation(){}});await settle();
 t.requests[1].reply({ok:true,text:'謝謝直播'});await settle();
 assert.equal(t.translationLines[0].textContent,'中：謝謝直播');
});

test('social live chat stops after background recovery is exhausted',async()=>{
 const t=setup('live.bilibili.com');await settle();
 t.requests[0].reply({ok:false,error:'background retries exhausted'});await settle();
 assert.equal(t.translationLines[0].textContent,'中：翻譯暫時失敗。');
 assert.equal(t.requests.filter(x=>x.message.type==='translate').length,1);
 t.scan();await settle();assert.equal(t.requests.length,1);
 const retry=t.translationLines[0].children[0];assert.equal(retry.textContent,'再試一次');
 retry.onclick({preventDefault(){},stopPropagation(){}});await settle();assert.equal(t.requests.length,2);
 t.requests[1].reply({ok:true,text:'恢復翻譯'});await settle();
 assert.equal(t.translationLines[0].textContent,'中：恢復翻譯');
});

test('a provider settings correction retries visible failed text without refreshing the tab',async()=>{
 const t=setup('live.bilibili.com');await settle();
 t.requests[0].reply({ok:false,error:'invalid credentials'});await settle();
 assert.equal(t.translationLines[0].textContent,'中：翻譯暫時失敗。');
 t.provider();await settle();
 assert.equal(t.requests.filter(x=>x.message.type==='translate').length,2);
 t.requests[1].reply({ok:true,text:'謝謝直播'});await settle();
 assert.equal(t.translationLines.filter(line=>line.isConnected).length,1);
 assert.equal(t.translationLines.find(line=>line.isConnected).textContent,'中：謝謝直播');
});

test('Instagram reports a stale extension context clearly and stops invalid requests without editing the draft',async()=>{
 const t=setup('www.instagram.com');await settle();
 let attempts=0;
 t.runtime.sendMessage=()=>{attempts++;throw new Error('Extension context invalidated.');};
 await t.controls[0].children[0].onclick({preventDefault(){},stopPropagation(){}});
 assert.match(t.controls[0].children[1].textContent,/擴充功能已重新載入.*保留未送出的留言.*重新整理/);
 assert.equal(t.controls[0].children[0].disabled,true);
 assert.equal(t.box.value,'今天也很可愛');
 assert.equal(t.stopped(),true);
 t.scan();t.visibility(false);await settle();
 assert.equal(attempts,1);
});

test('a runtime context error in Instagram reading is not retried as a transient translation failure',async()=>{
 const t=setup('www.instagram.com');await settle();
 t.runtime.lastError={message:'Extension context invalidated.'};
 t.requests[0].reply();await settle();
 assert.equal(t.requests.length,1);
 assert.match(t.translationLines[0].textContent,/重新整理此頁恢復翻譯/);
 assert.equal(t.translationLines[0].children.length,0);
 assert.equal(t.stopped(),true);
});

test('long social chat is translated once instead of being silently skipped',async()=>{
 const source='今日は長い話をします。'.repeat(45);
 const t=setup('live.bilibili.com',{textContent:source,innerText:source,children:[],isConnected:true,
  querySelector(){return null;},querySelectorAll(){return [];},closest:()=>null,
  parentElement:{querySelector:()=>t?.translationLines?.find(x=>x.isConnected)},insertAdjacentElement(_,line){line.isConnected=true;t.translationLines.push(line);}});
 await settle();
 const request=t.requests.find(x=>x.message.type==='translate');
 assert.equal(request.message.text,source);
 request.reply({ok:true,text:'今天要說一段很長的話。'});await settle();
 assert.equal(t.translationLines.length,1);
 assert.equal(t.translationLines[0].textContent,'中：今天要說一段很長的話。');
});

test('Bilibili page scans cannot steal the button from the focused live composer',async()=>{
 const distractor={value:'',isConnected:true,focus(){},dispatchEvent(){},matches(){return false;},
  getBoundingClientRect(){return {width:300,height:40};},closest(){return null;},parentElement:{append(){}}};
 const t=setup('live.bilibili.com',null,distractor);await settle();
 const original=t.controls[0];
 // Repeated mutation scans discover the same composer but must retain the
 // existing control and its bound Chinese source.
 await settle();
 assert.equal(t.controls.filter(control=>control.isConnected).length,1);
 assert.equal(t.controls[0],original);
 const button=original.children[0];
 button.onclick({preventDefault(){},stopPropagation(){}});await settle();
 assert.equal(t.requests.find(x=>x.message.type==='make-draft').message.text,'今天也很可愛');
});

test('TikTok fallback chat containers translate the message without nickname metadata',async()=>{
 const lines=[];
 const messageLeaf={textContent:'今日も声きれい',innerText:'今日も声きれい',children:[],isConnected:true,closest:()=>null,
  parentElement:{querySelector:()=>lines.find(x=>x.isConnected)},insertAdjacentElement(_,line){line.isConnected=true;lines.push(line);}};
 const nickname={textContent:'カールじい〜 No.2',innerText:'カールじい〜 No.2',children:[],closest:()=>({})};
 const container={textContent:'カールじい〜 No.2 今日も声きれい',innerText:'カールじい〜 No.2 今日も声きれい',isConnected:true,
  children:[nickname,messageLeaf],closest:()=>null,querySelector:()=>null,querySelectorAll:()=>[nickname,messageLeaf]};
 const t=setup('www.tiktok.com',container);await settle();
 const request=t.requests.find(x=>x.message.type==='translate');
 assert.equal(request.message.text,'今日も声きれい');
 request.reply({ok:true,text:'今天的聲音也很好聽'});await settle();
 assert.equal(lines[0].textContent,'中：今天的聲音也很好聽');
});

for(const [site,hostname] of [['Bilibili','live.bilibili.com'],['TikTok','www.tiktok.com']]){
 test(`${site} translates Japanese page text and installs a CH/JP composer`,async()=>{
  const t=setup(hostname);await settle();
  const ja=t.requests.find(x=>x.message.type==='translate');
  assert.ok(ja,`${site} Japanese text was discovered`);
  ja.reply({ok:true,text:'謝謝直播'});await settle();
  assert.equal(t.translationLines[0].textContent,'中：謝謝直播');
  assert.equal(t.controls.length,1);
  const button=t.controls[0].children[0];
  button.onclick({preventDefault(){},stopPropagation(){}});await settle();
  const draft=t.requests.find(x=>x.message.type==='make-draft');
  assert.equal(draft.message.text,'今天也很可愛');
  draft.reply({ok:true,text:{draft:'今日もとても可愛いですね！',mode:'可愛禮貌'}});await settle();
  assert.equal(t.box.value,'今日もとても可愛いですね！');
 });
}

test('Twitch discovers stream chat and installs a translated composer',async()=>{
 const t=setup('www.twitch.tv');await settle();
 const request=t.requests.find(x=>x.message.type==='translate');
 assert.ok(request,'Twitch Japanese chat was discovered');
 request.reply({ok:true,text:'謝謝直播'});await settle();
 assert.equal(t.translationLines[0].textContent,'中：謝謝直播');
 assert.equal(t.controls.length,1);
});

test('Twitch edits the nested text input rather than its chat-input wrapper',async()=>{
 const t=setup('www.twitch.tv',null,null,false,false,{},true);await settle();
 t.controls[0].children[0].onclick({preventDefault(){},stopPropagation(){}});await settle();
 const draft=t.requests.find(x=>x.message.type==='make-draft');
 assert.ok(draft);
 draft.reply({ok:true,text:{draft:'今日も可愛いですね！',mode:'本機草稿'}});await settle();
 assert.equal(t.box.value,'今日も可愛いですね！');
 assert.equal(t.shell.textContent,'今天也很可愛');
});

for(const [site,hostname,genericEnabled] of [['Facebook','www.facebook.com',false],['Instagram','www.instagram.com',false],['general website','example.com',true]]){
 test(`${site} translates matching comments and installs a reviewable composer`,async()=>{
  const t=setup(hostname,null,null,false,genericEnabled);await settle();
  const request=t.requests.find(x=>x.message.type==='translate');
  assert.ok(request,`${site} comment was discovered`);
  request.reply({ok:true,text:'謝謝直播'});await settle();
  assert.equal(t.translationLines[0].textContent,'中：謝謝直播');
  assert.equal(t.controls.length,1);
 });
}

test('general websites such as ChatGPT stay quiet until the user enables that hostname',async()=>{
 const t=setup('chatgpt.com');await settle();
 assert.equal(t.requests.filter(x=>x.message.type==='translate').length,0);
 assert.equal(t.translationLines.length,0);
 assert.equal(t.controls.length,0);
});

test('all-sites manifest uses the general adapter without double-injecting on dedicated sites',()=>{
 const manifest=JSON.parse(fs.readFileSync(new URL('../manifest.json',import.meta.url),'utf8'));
 const general=manifest.content_scripts.find(entry=>entry.matches?.includes('https://*/*'));
 assert.ok(general);
 assert.ok(general.js.includes('social-content.js'));
 assert.equal(general.all_frames,true);
 assert.ok(general.exclude_matches.includes('https://www.youtube.com/*'));
 assert.ok(general.exclude_matches.includes('https://*.tiktok.com/*'));
});


test('Discord translates the complete Korean message body, not its channel or metadata',async()=>{
 const body={textContent:'안녕하세요.\n오늘도 감사합니다.',innerText:'안녕하세요.\n오늘도 감사합니다.',children:[{textContent:'안녕하세요.'},{textContent:'오늘도 감사합니다.'}],isConnected:true,
  closest:()=>null,querySelector:()=>null,
  querySelectorAll:()=>{throw Error('must keep the complete Discord message, not choose a leaf');},
  parentElement:{querySelector:()=>null},insertAdjacentElement(){}};
 const t=setup('discord.com',body,null,false,false,{readSource:'ko',readTarget:'zh'});await settle();
 const requests=t.requests.filter(r=>r.message.type==='translate');
 assert.equal(requests.length,1);
 assert.equal(requests[0].message.direction,'ko-zh');
 assert.equal(requests[0].message.text,'안녕하세요.\n오늘도 감사합니다.');
 assert.ok(!t.selectors.some(s=>s.includes('h1')||s.includes('aria-live')||s==='[role="log"]'));
 requests[0].reply({ok:true,text:'你好。今天也謝謝你。'});await settle();
});

test('Discord leaves Korean messages alone when the reader explicitly selected Japanese',async()=>{
 const body={textContent:'안녕하세요',innerText:'안녕하세요',isConnected:true,closest:()=>null,querySelectorAll(){return[];}};
 const t=setup('discord.com',body);await settle();
 assert.equal(t.requests.filter(r=>r.message.type==='translate').length,0);
});


test('holding the reply button drags it without translating or modifying the draft', async () => {
 const t=setup('www.instagram.com');await settle();
 const controls=t.controls[0], button=controls.children[0];
 controls.getBoundingClientRect=()=>({left:100,top:200,width:100,height:30});
 const event={button:0,pointerId:1,clientX:110,clientY:210,preventDefault(){},stopPropagation(){}};
 let captures=0;
 button.setPointerCapture=()=>{captures++;};
 // A relocated button must capture again after entering the floating layer.
 controls.parentElement={};
 const before=t.requests.length;
 button.onpointerdown(event);
 button.onpointermove({...event,clientX:210,clientY:260});
 button.onpointerup(event);
 await button.onclick(event);
 assert.equal(captures,2);
 assert.equal(controls.dataset.placement,'floating');
 assert.equal(controls.style.left,'200px');
 assert.equal(controls.style.top,'250px');
 assert.equal(t.requests.length,before);
 assert.equal(t.box.value,'今天也很可愛');
});


test('Bilibili live finds the danmaku editor inside its chat panel without a placeholder',async()=>{
 const t=setup('live.bilibili.com',null,null,false,false,{},false,true);
 await settle();
 assert.equal(t.controls.length,1);
 t.controls[0].children[0].onclick({preventDefault(){},stopPropagation(){}});
 await settle();
 const draft=t.requests.find(x=>x.message.type==='make-draft');
 assert.equal(draft.message.text,'今天也很可愛');
 draft.reply({ok:true,text:{draft:'今日もとても可愛いですね！'}});
 await settle();
 assert.equal(t.box.value,'今日もとても可愛いですね！');
});

test('Twitch never sends its own pending status as a message, and the first reply still shows',async()=>{
 const lines=[];
 const leaf={textContent:'バーニングゴジラ期',innerText:'バーニングゴジラ期',children:[],isConnected:true,querySelector(){return null;},querySelectorAll(){return [];},closest:()=>null,
  parentElement:{querySelector:()=>lines.find(line=>line.isConnected)},
  insertAdjacentElement(_,line){line.isConnected=true;line.closest=selector=>selector.includes('jtl-social-translation')?line:null;line.querySelectorAll=()=>[];line.insertAdjacentElement=()=>{};line.parentElement={querySelector:()=>null};lines.push(line);}};
 // The chat row holds the message leaf and, once added, the extension's own translation line.
 const row={textContent:'',get innerText(){return leaf.textContent+lines.map(line=>line.textContent).join('');},children:[],isConnected:true,querySelector(){return null;},
  querySelectorAll:()=>[leaf,...lines.filter(line=>line.isConnected)],closest:()=>null,parentElement:{querySelector:()=>null},insertAdjacentElement(){}};
 const t=setup('www.twitch.tv',row);await settle();
 const sent=()=>t.requests.filter(r=>r.message.type==='translate').map(r=>r.message.text);
 assert.deepEqual(sent(),['バーニングゴジラ期']);
 assert.match(lines[0].textContent,/翻譯中/);
 t.scan();await settle();
 assert.deepEqual(sent(),['バーニングゴジラ期'],'the pending status line is never a message');
 t.requests[0].reply({ok:true,text:'燃燒哥吉拉期'});await settle();
 assert.equal(lines.filter(line=>line.isConnected).length,1);
 assert.equal(lines[0].textContent,'中：燃燒哥吉拉期');
});

for (const site of ['www.twitch.tv', 'www.instagram.com', 'discord.com']) {
 test(site+' retires just the removed source and ignores the associated late reply',async()=>{
  const t=setup(site);await settle();
  assert.equal(t.translationLines.length,1);
  const line=t.translationLines[0];
  assert.ok(line.isConnected);
  t.removed(t.node);
  assert.equal(line.isConnected,false);
  t.requests[0].reply({ok:true,text:'舊的一則'});await settle();
  assert.equal(line.isConnected,false);
 });
}

test('a website label and control with the same CSS class stay intact on language change and stop',async()=>{
 const t=setup('www.twitch.tv');await settle();
 const foreign={isConnected:true,textContent:'網頁說明',remove(){this.isConnected=false;}};
 const control={isConnected:true,remove(){this.isConnected=false;}};
 t.translationLines.push(foreign);t.controls.push(control);
 t.languages({readSource:'ko',readTarget:'zh'});
 await settle();
 assert.ok(foreign.isConnected&&control.isConnected);
 t.update({translationEnabled:false});
 assert.ok(foreign.isConnected&&control.isConnected);
 assert.equal(foreign.textContent,'網頁說明');
});

test('a foreign sibling is never reused as a translation slot',async()=>{
 const foreign={isConnected:true,textContent:'網頁說明',style:{setProperty(){}},classList:{add(){}},dataset:{}};
 const lines=[foreign];
 const parent={querySelectorAll:()=>lines.filter(line=>line.isConnected)};
 const node={textContent:'今日はありがとう',innerText:'今日はありがとう',children:[],isConnected:true,
  querySelector(){return null;},querySelectorAll(){return [];},closest:()=>null,parentElement:parent,
  insertAdjacentElement(_,line){line.isConnected=true;lines.push(line);}};
 const t=setup('www.twitch.tv',node);await settle();
 t.requests[0].reply({ok:true,text:'今天謝謝你'});await settle();
 assert.equal(foreign.textContent,'網頁說明');
 assert.equal(lines.length,2);
 assert.equal(lines[1].textContent,'中：今天謝謝你');
});

test('moving a chat message to another parent moves exactly its own live line',async()=>{
 const first=[],second=[];
 const parent=lines=>({lines,querySelectorAll:()=>lines.filter(line=>line.isConnected)});
 const node={textContent:'また明日ね',innerText:'また明日ね',children:[],isConnected:true,
  querySelector(){return null;},querySelectorAll(){return [];},closest:()=>null,parentElement:parent(first),
  insertAdjacentElement(_,line){line.isConnected=true;line.parentElement=this.parentElement;this.parentElement.lines.push(line);}};
 const t=setup('www.twitch.tv',node);await settle();
 node.parentElement=parent(second);t.scan();await settle();
 t.requests[0].reply({ok:true,text:'明天見'});await settle();
 assert.equal(t.requests.length,1);
 assert.equal(first.length,1);
 assert.equal(second.length,1);
 assert.equal(first[0],second[0]);
 assert.equal(second[0].textContent,'中：明天見');
});

test('two chat messages under one parent each keep their own translation line',async()=>{
 const lines=[];
 const parent={querySelectorAll:()=>lines.filter(line=>line.isConnected)};
 const message=text=>({textContent:text,innerText:text,children:[],isConnected:true,querySelector(){return null;},querySelectorAll(){return [];},closest:()=>null,parentElement:parent,
  insertAdjacentElement(_,line){line.isConnected=true;lines.push(line);}});
 const first=message('配信ありがとう'),second=message('おつかれさま');
 const t=setup('www.twitch.tv',[first,second]);await settle();
 const requests=t.requests.filter(r=>r.message.type==='translate');
 assert.equal(requests.length,2);
 for(const request of requests)request.reply({ok:true,text:request.message.text==='配信ありがとう'?'謝謝直播':'辛苦了'});
 await settle();t.scan();await settle();
 assert.deepEqual(lines.filter(line=>line.isConnected).map(line=>line.textContent).sort(),['中：謝謝直播','中：辛苦了'].sort());
 assert.equal(t.requests.filter(r=>r.message.type==='translate').length,2);
});

// 4.7.0 preview on Twitch: after 「下次什麼時候開台？」 the reply button never finished, while the same
// make-draft message sent from DevTools answered. Every way the click can end must leave a visible result.
const replyStatus=t=>t.controls.filter(c=>c.isConnected).at(-1).children[1].textContent;
const click={preventDefault(){},stopPropagation(){}};
const reply=async(t,setupBox)=>{t.box.value='下次什麼時候開台？';setupBox?.(t);await settle();};

test('Twitch: a draft still lands when the page remounts the reply controls while it is translating',async()=>{
 const t=setup('www.twitch.tv',null,null,false,false,{typeSource:'zh',typeTarget:'ko'});await settle();
 await reply(t);
 void t.controls[0].children[0].onclick(click);
 const draft=t.requests.find(r=>r.message.type==='make-draft');
 assert.equal(draft.message.direction,'zh-ko');
 // Twitch re-renders its chat-input area: the extension's row is dropped and the next scan adds a new one.
 t.controls[0].remove();t.scan();
 assert.equal(t.controls.filter(c=>c.isConnected).length,1);
 assert.equal(replyStatus(t),'翻譯中…','the new row shows the request still running');
 assert.equal(t.controls.at(-1).children[0].disabled,true);
 draft.reply({ok:true,text:{draft:'다음에는 언제 방송하나요?',mode:'本機翻譯草稿 · 請確認語氣'}});await settle();
 assert.equal(t.box.value,'다음에는 언제 방송하나요?');
 assert.equal(replyStatus(t),'已放入譯文，確認後自行送出');
 assert.equal(t.controls.at(-1).children[0].disabled,false);
});

test('Twitch: a slow press that does not move is still a click and translates',async()=>{
 const t=setup('www.twitch.tv',null,null,false,false,{typeSource:'zh',typeTarget:'ko'});await settle();
 await reply(t);
 const button=t.controls[0].children[0];
 t.controls[0].getBoundingClientRect=()=>({left:100,top:200,width:100,height:30});
 button.setPointerCapture=()=>{};t.controls[0].parentElement={};
 const press={button:0,pointerId:1,clientX:110,clientY:210,...click};
 // The test clock fires the 350 ms hold at once, as a busy page does between press and release.
 button.onpointerdown(press);button.onpointermove({...press,clientX:112,clientY:211});button.onpointerup(press);
 void button.onclick(press);
 assert.ok(t.requests.find(r=>r.message.type==='make-draft'),'the click was not swallowed');
});

test('Twitch: a draft request that never answers ends with a visible timeout and a usable button',async()=>{
 const t=setup('www.twitch.tv',null,null,false,false,{typeSource:'zh',typeTarget:'ko'});await settle();
 await reply(t);
 const button=t.controls[0].children[0];
 void button.onclick(click);await settle();
 assert.equal(replyStatus(t),'翻譯中…');
 t.expire();await settle();
 assert.equal(replyStatus(t),'翻譯逾時，請再試一次。');
 assert.equal(button.disabled,false);
 // A reply that arrives after the timeout does not overwrite the reply box.
 t.requests.find(r=>r.message.type==='make-draft').reply({ok:true,text:{draft:'다음에는 언제 방송하나요?'}});await settle();
 assert.equal(t.box.value,'下次什麼時候開台？');
});

test('Twitch: after a remount, retyping the same text still counts as a change to the pending draft',async()=>{
 const t=setup('www.twitch.tv',null,null,false,false,{typeSource:'zh',typeTarget:'ko'});await settle();
 await reply(t);
 void t.controls[0].children[0].onclick(click);
 const draft=t.requests.find(r=>r.message.type==='make-draft');
 t.controls[0].remove();t.scan();
 // The user clears the box and types the same sentence again while the old request runs.
 t.edit('');t.edit('下次什麼時候開台？');
 draft.reply({ok:true,text:{draft:'다음에는 언제 방송하나요?'}});await settle();
 assert.equal(t.box.value,'下次什麼時候開台？');
 assert.equal(replyStatus(t),'原文已修改，請重新翻譯');
});

test('Twitch reads the full message once across fragments, row metadata and semantic matches',async()=>{
 const lines=[];
 const bodyMatch=selector=>selector.includes('chat-line-message-body');
 const leaf=text=>({innerText:text,children:[],isConnected:true,querySelectorAll:()=>[],
  closest:selector=>bodyMatch(selector)?body:selector==='.chat-line__message'?row:null,
  parentElement:{querySelector:()=>null},insertAdjacentElement(){}});
 const pieces=[leaf('今日は配信を見られて'),leaf('嬉しい！')];
 const body={...leaf('今日は配信を見られて嬉しい！'),children:pieces,matches:bodyMatch,
  querySelectorAll:()=>pieces,insertAdjacentElement(_,line){line.isConnected=true;lines.push(line);}};
 const name={...leaf('あかりさん'),closest:selector=>selector==='.chat-line__message'?row:null};
 const row={...name,innerText:'あかりさん：今日は配信を見られて嬉しい！',
  querySelector:selector=>bodyMatch(selector)?body:null,
  querySelectorAll:selector=>selector.includes('jtl-social')?lines:[name,body,...pieces]};
 body.parentElement=row;
 const t=setup('www.twitch.tv',[row,body,...pieces,name]);await settle();
 assert.deepEqual(t.requests.map(r=>r.message.text),['今日は配信を見られて嬉しい！']);
 t.requests[0].reply({ok:true,text:'今天能看到直播好開心！'});await settle();
 assert.deepEqual(lines.map(line=>line.textContent),['中：今天能看到直播好開心！']);
});

for(const phase of ['pending','complete'])test('Twitch restores a '+phase+' translation after a redraw without another request',async()=>{
 const t=setup('www.twitch.tv');await settle();
 const line=t.translationLines[0];
 if(phase==='complete'){t.requests[0].reply({ok:true,text:'謝謝直播'});await settle();}
 t.removeLine(line);await settle();
 if(phase==='pending'){t.requests[0].reply({ok:true,text:'謝謝直播'});await settle();}
 assert.equal(t.requests.length,1);
 assert.equal(line.isConnected,true);
 assert.equal(line.textContent,'中：謝謝直播');
 t.removeLine(line);await settle();
 assert.equal(line.isConnected,false,'do not fight a page repeatedly removing the same line');
 t.scan();await settle();
 assert.equal(t.requests.length,1);
 assert.equal(t.translationLines.find(row=>row.isConnected).textContent,'中：謝謝直播');
});

test('Twitch never restores a translation under a recycled message',async()=>{
 const t=setup('www.twitch.tv');await settle();
 const line=t.translationLines[0];
 t.node.textContent=t.node.innerText='新しいメッセージです。';
 t.removeLine(line);await settle();
 assert.equal(line.isConnected,false);
 t.scan();await settle();
 t.requests[1].reply({ok:true,text:'新的一則留言。'});
 t.requests[0].reply({ok:true,text:'謝謝直播'});await settle();
 assert.equal(t.translationLines.find(row=>row.isConnected).textContent,'中：新的一則留言。');
});

test('a cancelled IME session with no input event invalidates a pending social draft',async()=>{
 const t=setup('www.instagram.com');await settle();
 const [button,status]=t.controls[0].children,original=t.box.value;
 t.controls[0].translateWithTab({keyCode:229,preventDefault(){assert.fail('leave IME Tab alone');}});
 const request=button.onclick(click);
 t.compose('compositionstart');t.compose('compositionend');
 t.requests.find(r=>r.message.type==='make-draft').reply({ok:true,text:{draft:'また後で。'}});
 await request;
 assert.equal(t.box.value,original);
 assert.match(status.textContent,/原文已修改/);
});

test('an inline social post keeps the whole sentence and the original link and emoji on restore',async()=>{
 const label={textContent:'広場',href:'#square'},emoji={alt:'🌸'};
 const part={textContent:'明日は',children:[],closest:()=>null};
 const original='明日は広場で会おう🌸';
 const node={isConnected:true,innerText:original,textContent:original,children:[part,label,emoji],
  matches:s=>s.includes('span[dir="auto"]'),closest:()=>null,querySelector:()=>null,querySelectorAll:()=>[part],
  parentElement:{},insertAdjacentElement(position,line){assert.equal(position,'afterend');line.isConnected=true;t.translationLines.push(line);}};
 const t=setup('www.instagram.com',node);await settle();
 const req=t.requests.find(r=>r.message.type==='translate');
 assert.equal(req.message.text,original);
 req.reply({ok:true,text:'明天廣場見🌸'});await settle();
 assert.equal(t.translationLines[0].textContent,'中：明天廣場見🌸');
 t.update({translationEnabled:false});await settle();
 assert.equal(t.translationLines[0].isConnected,false);
 assert.equal(node.innerText,original);
 assert.equal(node.children[1],label);assert.equal(label.href,'#square');
 assert.equal(node.children[2],emoji);assert.equal(emoji.alt,'🌸');
});

for (const kind of ['ancestor','descendant','design','inherited']) test('social reading excludes protected '+kind+' before inspecting text',async()=>{
 const guarded = selector => selector.includes('[contenteditable]') && selector.includes('[data-private]');
 let reads=0;
 const node={isConnected:true,children:[],get innerText(){reads++;return 'まだ投稿していません。';},
  firstElementChild:kind==='descendant'?{}:null,ownerDocument:{designMode:kind==='design'?'on':'off'},isContentEditable:kind==='inherited',
  closest:s=>kind==='ancestor'&&guarded(s)?{}:null,querySelector:s=>kind==='descendant'&&guarded(s)?{}:null,
  querySelectorAll:()=>[],insertAdjacentElement(){}};
 for(const semantic of [false,true]){
  const t=setup('www.instagram.com',node,undefined,semantic);await settle();
  assert.equal(t.requests.length,0);
 }
 assert.equal(reads,0);
});

test('a queued social message becoming editable is not sent or repainted',async()=>{
 const rows=Array.from({length:5},(_,i)=>({isConnected:true,innerText:'今日はいい天気です。'+i,children:[],
  closest:()=>null,querySelector:()=>null,querySelectorAll:()=>[],
  insertAdjacentElement(_,line){line.isConnected=true;this.line=line;}}));
 const t=setup('www.instagram.com',rows);await settle();
 assert.equal(t.requests.length,3);
 for(const row of rows)row.isContentEditable=true;
 for(const request of t.requests.slice())request.reply({ok:true,text:'今天天氣很好'});
 await settle();await settle();
 assert.equal(t.requests.length,3);
 assert.ok(rows.every(row=>!row.line.isConnected));
});

test('a live reader line cannot change a pending or finished social message key',async()=>{
 const output={nodeType:1,innerText:'天氣…',matches:s=>s.includes('.vlr-tr[data-vlr]'),
  closest:s=>s.includes('.vlr-tr[data-vlr]')?output:null,getClientRects:()=>[{}]};
 let source='今日は晴れています。';
 const node={isConnected:true,children:[output],firstElementChild:output,lastElementChild:output,lastChild:output,
  childNodes:[{nodeType:3,get nodeValue(){return source;}},output],
  get innerText(){return source+'\n'+output.innerText;},closest:()=>null,
  matches:s=>s.includes('span[dir="auto"]'),querySelector:s=>s==='.vlr-tr[data-vlr]'?output:null,
  querySelectorAll:()=>[output],parentElement:{},
  insertAdjacentElement(_,line){line.isConnected=true;t.translationLines.push(line);}};
 const t=setup('www.instagram.com',node);await settle();
 const sent=()=>t.requests.filter(r=>r.message.type==='translate').map(r=>r.message.text);
 assert.deepEqual(sent(),[source]);
 output.innerText='今天天氣晴朗。';
 t.scan();await settle();
 t.requests[0].reply({ok:true,text:'今天是晴天。'});await settle();
 assert.equal(t.translationLines[0].textContent,'中：今天是晴天。');
 t.scan();await settle();
 assert.deepEqual(sent(),[source]);
 const old=source;
 source='明日は雨です。';
 t.scan();await settle();
 assert.deepEqual(sent(),[old,source]);
});

test('nested reader output is excluded without unwrapping links or exposing hidden text',()=>{
 const start=source.indexOf('(() => {\n  const extensionUi ='),end=source.indexOf('})();',source.indexOf('globalThis.VocaLumeDomChanges =',start));
 assert.ok(start>=0&&end>start);
 const read=vm.runInNewContext(source.slice(start,end+5)+'\nglobalThis.VocaLumeDomChanges.sourceText',{
  getComputedStyle:n=>({display:n.hidden?'none':'inline',visibility:'visible'})
 });
 const text=nodeValue=>({nodeType:3,nodeValue});
 const element=(tagName,...childNodes)=>({nodeType:1,tagName,childNodes,
  firstElementChild:childNodes.find(child=>child.nodeType===1),closest:()=>null,matches:()=>false});
 const output=element('SPAN',text('不應讀取的譯文'));
 output.matches=s=>s.includes('.vlr-tr[data-vlr]');
 const link=element('A',text('港'),output);
 const hidden=Object.assign(element('SPAN',text('隱藏文字')),{hidden:true});
 const node=element('P',text('今日も'),link,hidden,text('へ。'),element('BR'),text('また明日。'));
 Object.assign(node,{firstElementChild:link,lastChild:node.childNodes.at(-1),querySelector:s=>output.matches(s)?output:null});
 assert.equal(read(node),'今日も港へ。\nまた明日。');
 assert.equal(link.childNodes[1],output);
});

test('social adapters reject blank rendered text, private labels and hidden rows before dispatch',async()=>{
 const node={isConnected:true,innerText:'',get textContent(){throw Error('read hidden fallback');},
  children:[],closest:()=>null,querySelector:()=>null,querySelectorAll:()=>[],parentElement:{},
  insertAdjacentElement(_,line){line.isConnected=true;this.line=line;}};
 const t=setup('www.twitch.tv',node);await settle();
 assert.equal(t.requests.length,0);
 node.innerText='今日の確認番号：１２３４';
 t.scan();await settle();
 assert.equal(t.requests.length,0);
 node.innerText='今日はどこに集まりますか？';
 t.scan();await settle();
 assert.equal(t.requests.length,1);
 const old=node.line;
 node.hidden=true;
 t.scan();await settle();
 assert.equal(old.isConnected,false);
 t.requests[0].reply({ok:true,text:'今天在哪集合？'});await settle();
 assert.equal(old.isConnected,false);
 node.hidden=false;
 t.scan();await settle();
 assert.notEqual(old,node.line);
 assert.equal(node.line.isConnected,true);
 assert.equal(node.line.textContent,'中：今天在哪集合？');
 assert.equal(t.requests.length,1);
});

test('same-document channel switch with identical chat text discards the old reply and cache',async()=>{
 const t=setup('www.twitch.tv');await settle();
 assert.equal(t.requests.length,1);
 const old=t.translationLines[0];
 t.location.href='https://www.twitch.tv/another';
 t.scan();await settle();
 assert.equal(old.isConnected,false);
 assert.equal(t.requests.length,2);
 t.requests[0].reply({ok:true,text:'舊頻道'});await settle();
 const fresh=t.translationLines.find(row=>row.isConnected);
 assert.ok(fresh);
 assert.doesNotMatch(fresh.textContent,/舊頻道/u);
 t.requests[1].reply({ok:true,text:'新頻道'});await settle();
 assert.equal(fresh.textContent,'中：新頻道');
 t.scan();await settle();
 assert.equal(t.requests.length,2);
 t.location.href='https://www.twitch.tv/third';
 t.scan();await settle();
 assert.equal(t.requests.length,3);
 assert.equal(fresh.isConnected,false);
});

test('a detached editor gets one document search, then unrelated chat stays scoped until remount',async()=>{
 const t=setup('www.twitch.tv');await settle();
 assert.equal(t.layout.observed,2);
 const first=t.controls[0];
 t.box.closest=()=>null;
 t.removed(t.box);await settle();
 assert.equal(first.isConnected,false);
 assert.equal(t.layout.disconnects,1);
 const queries=t.selectors.length;
 const parent={nodeType:1,isConnected:true,closest:()=>null};
 for(let i=0;i<40;i++)t.mutate([{type:'characterData',target:{nodeType:3,parentElement:parent}}]);
 assert.equal(t.selectors.length,queries,'no further document.querySelectorAll calls');
 assert.equal(t.requests.length,1);
 t.box.isConnected=true;
 const added={nodeType:1,isConnected:true,closest:()=>null,matches:()=>false,
  querySelectorAll:s=>s==='[data-a-target="chat-input"] textarea'?[t.box]:[]};
 t.mutate([{type:'childList',target:parent,addedNodes:[added],removedNodes:[]}]);
 assert.equal(t.controls.filter(n=>n.isConnected).length,1);
 assert.notEqual(t.controls.at(-1),first);
 assert.equal(t.layout.observed,4);
 assert.equal(t.selectors.length,queries);
});

test('a permission change for a different website preserves this pending request and draft',async()=>{
 const t=setup('example.com',null,null,false,true);await settle();
 const line=t.translationLines[0], controls=t.controls[0], draft=t.box.value;
 assert.equal(t.requests.length,1);
 const queries=t.selectors.length;
 for(let i=0;i<8;i++)t.update({genericSiteAccess:{'example.com':true,'elsewhere.example':!!(i%2)}});
 await settle();
 assert.equal(t.selectors.length,queries);
 assert.equal(t.requests.length,1);
 assert.equal(t.controls[0],controls);
 assert.ok(controls.isConnected);
 assert.equal(t.box.value,draft);
 t.requests[0].reply({ok:true,text:'謝謝直播'});await settle();
 assert.equal(line.textContent,'中：謝謝直播');
 t.update({genericSiteAccess:{'elsewhere.example':true}});await settle();
 assert.equal(line.isConnected,false);
 assert.equal(controls.isConnected,false);
 t.scan();await settle();
 assert.equal(t.requests.length,1);
});

test('a recycled semantic-only message removes stale output even if the replacement is already translated',async()=>{
 const t=setup('www.tiktok.com',null,null,true);await settle();
 t.requests[0].reply({ok:true,text:'謝謝直播'});await settle();
 const line=t.translationLines[0];
 t.node.innerText=t.node.textContent='我已經到家了。';
 t.scan();await settle();
 assert.equal(line.isConnected,false);
 assert.equal(t.requests.length,1);
 t.node.innerText=t.node.textContent='また明日会いましょう。';
 t.scan();await settle();
 assert.equal(t.requests.length,2);
 assert.equal(t.requests[1].message.text,t.node.innerText);
});

test('reader BR wrappers are not new semantic messages and edits still update the whole source',async()=>{
 const messages=[],lines=[];
 const text=nodeValue=>({nodeType:3,nodeValue});
 const tag=(tagName,children=[])=>({nodeType:1,tagName,isConnected:true,childNodes:children,
  get children(){return this.childNodes.filter(n=>n.nodeType===1);},get firstElementChild(){return this.children[0];},
  matches:()=>false,querySelector:()=>null,querySelectorAll:()=>[],closest:()=>null,
  insertAdjacentElement(_,line){line.isConnected=true;lines.push(line);}});
 const a=text('本日のライブをとても楽しみにしています。'),b=text('集合場所は駅の前でよいでしょうか。'),c=text('明日も晴れるといいですね。');
 const row=tag('DIV',[a,tag('BR'),b,tag('BR'),c]);
 row.closest=s=>s.startsWith(':is([role="log"]')?row:null;
 row.querySelectorAll=()=>row.children.filter(n=>n.tagName==='SPAN');
 messages.push(row);
 const t=setup('www.tiktok.com',messages,null,true);await settle();
 const expected=()=>[a,b,c].map(n=>n.nodeValue).join('\n');
 assert.deepEqual(t.requests.map(r=>r.message.text),[expected()]);
 t.requests[0].reply({ok:true,text:'第一版'});await settle();
 const wrappers=[a,b,c].map(n=>{
  const el=tag('SPAN',[n]);el.parentElement=row;el.innerText=n.nodeValue;
  el.closest=s=>s.startsWith(':is([role="log"]')?el:null;
  t.segments.add(el);return el;
 });
 row.childNodes=[wrappers[0],tag('BR'),wrappers[1],tag('BR'),wrappers[2]];
 messages.push(...wrappers);
 t.scan();await settle();
 assert.equal(t.requests.length,1);
 assert.equal(lines.length,1);
 const segment=wrappers[1],original=b.nodeValue,written='集合地點在車站前嗎？';
 Object.assign(segment,{parentNode:row,firstChild:b,lastChild:b,hasAttribute:k=>k==='data-vlr-block'});
 row.parentNode={};
 const slot={node:b,parent:segment,block:row,host:row.parentNode,original,written};
 const entry={run:1,source:original,swaps:[{base:segment,host:row,slots:[slot]}]};
 t.reader.page={active:true,mode:'replace',route:t.location.href,run:1,blocks:new Map([[segment,entry]])};
 b.nodeValue=segment.innerText=written;
 t.mutate([{type:'characterData',target:{nodeType:3,parentElement:segment}}]);await settle();
 assert.equal(t.requests.length,1,'one completed reader swap must not submit a mixed-language row');
 assert.equal(lines[0].textContent,'中：第一版');
 b.nodeValue=wrappers[1].innerText='会場は駅の隣に変更されました。';
 t.mutate([{type:'characterData',target:{nodeType:3,parentElement:wrappers[1]}}]);
 await settle();
 assert.equal(t.requests.length,2);
 assert.equal(t.requests[1].message.text,expected());
 t.requests[1].reply({ok:true,text:'更新版'});await settle();
 row.childNodes=[a,tag('BR'),b,tag('BR'),c];messages.splice(1);
 t.scan();await settle();
 assert.equal(t.requests.length,2);
 assert.equal(lines.length,1);
 assert.equal(lines[0].textContent,'中：更新版');
});
