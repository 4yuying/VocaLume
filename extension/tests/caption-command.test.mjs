import * as taiwanChinese from '../taiwan-chinese.mjs';
import * as youtubeGlossary from '../youtube-glossary.mjs';
import * as cloudApi from '../cloud-api.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import {RecordingQueue} from '../recording-queue.mjs';
import {ResultGate} from '../stream-core.mjs';
import {CueCursor} from '../cue-cursor.mjs';
import * as policy from '../translation-policy.mjs';

const source=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
const manifest=JSON.parse(fs.readFileSync(new URL('../manifest.json',import.meta.url),'utf8'));

function load({streamError}={}){
 let listener,command;const tabMessages=[],captured=[];
 const chrome={
  storage:{local:{get:async()=>({subtitleSettings:{captionMode:'realtime',captionInput:'audio'}}),set:async()=>{}}},
  tabs:{sendMessage:async(id,m,options)=>{if(m.type==='caption-command-result')tabMessages.push({id,m,options});},onRemoved:{addListener(){}},
   get:async id=>({id,url:'https://www.youtube.com/watch?v=x'}),query:async()=>[{id:9}]},
  offscreen:{hasDocument:async()=>true},
  tabCapture:{getMediaStreamId:async({targetTabId})=>{if(streamError)throw new Error(streamError);captured.push(targetTabId);return 'stream';}},
  commands:{onCommand:{addListener:fn=>command=fn},getAll:async()=>[{name:'reader-page',shortcut:'⌥A'},{name:'toggle-captions',shortcut:'⌥⇧V'}]},
  runtime:{getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>listener=f},sendMessage:async()=>({ok:true})}
 };
 vm.runInNewContext(source,{...cloudApi,...taiwanChinese,...youtubeGlossary,chrome,RecordingQueue,ResultGate,CueCursor,...policy,
  URLSearchParams,AbortSignal,AbortController,Date,setTimeout,clearTimeout});
 const call=(m,s={})=>new Promise(resolve=>listener(m,s,resolve));
 return {call,press:tab=>command('toggle-captions',tab),command:(name,tab)=>command(name,tab),tabMessages,captured};
}

test('the caption shortcut is declared with a key that avoids YouTube and desktop-app hotkeys',()=>{
 const entry=manifest.commands['toggle-captions'];
 assert.equal(entry.suggested_key.default,'Alt+Shift+V');
 assert.equal(entry.suggested_key.mac,'Alt+Shift+V');
 const suggested=Object.values(manifest.commands).filter(item=>item.suggested_key);
 assert.ok(suggested.length<=4,'Chrome allows at most four suggested shortcuts');
 const keys=suggested.map(item=>item.suggested_key.default);
 assert.equal(new Set(keys).size,keys.length,'no duplicate suggested keys');
});

test('the keyboard command starts tab-audio capture for that tab and a second press stops it',async()=>{
 const t=load();
 await t.press({id:7});
 assert.deepEqual(t.captured,[7],'tab capture is requested for the commanded tab');
 assert.equal(t.tabMessages.length,1);
 assert.equal(t.tabMessages[0].id,7);
 assert.equal(t.tabMessages[0].options.frameId,0);
 assert.equal(t.tabMessages[0].m.action,'start');
 assert.equal(t.tabMessages[0].m.ok,true);
 assert.equal(t.tabMessages[0].m.running,true);
 assert.equal((await t.call({type:'subtitles'},{tab:{id:7}})).text.running,true);
 await t.press({id:7});
 assert.equal(t.tabMessages[1].m.action,'stop');
 assert.equal(t.tabMessages[1].m.running,false);
 assert.equal((await t.call({type:'subtitles'},{tab:{id:7}})).text.running,false);
 // Other commands belong to the reader tools.
 await t.command('reader-page',{id:7});
 assert.equal(t.tabMessages.length,2);
});

test('a failed command start is reported into the page and the active shortcut can be read',async()=>{
 const t=load({streamError:'Extension has not been invoked for the current page (see activeTab permission).'});
 await t.press({id:7});
 assert.equal(t.tabMessages[0].m.ok,false);
 assert.equal(t.tabMessages[0].m.error,'請先在影片分頁點一下翻譯助手圖示，再按開始語音。');
 const reply=await t.call({type:'caption-shortcut'},{tab:{id:7}});
 assert.equal(reply.ok,true);
 assert.equal(reply.text.shortcut,'⌥⇧V');
});
