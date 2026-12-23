"""Round 11: speed only. Prompt, grouping and output text stay those of round 10.
The start-up load is ported from Sakutto 1.15.2 (MIT), src/entrypoints/background.ts warmStoredModel."""
bg='extension/background.js';comp='desktop-app/src/main/extension-companion.ts'
prep='desktop-app/src/main/prepare-text-model.ts';work='desktop-app/src/main/slm-worker.ts'
EDITS=[
(bg,""" if(m.type==='prepare-text' && s.id===chrome.runtime.id && s.url===chrome.runtime.getURL('popup.html')){
  const epoch=translationEpoch;
  chrome.storage.local.get(['extensionEnabled','translationEnabled','speechMode']).then(async saved=>{
   if(!canTranslate()||saved.speechMode!=='desktop'||running||drainingSession)return;
   lastStatusAt=Date.now();
   await supportsSourceOnly();
   if(epoch!==translationEpoch||desktopPaused)return;
   if(canTranslate()&&saved.translationEnabled!==false&&saved.extensionEnabled!==false&&saved.speechMode==='desktop'&&!running&&!drainingSession)
    return desktop.request('prepare-text',{launch:false},4000);
  }).catch(()=>{}); // Optional on 4.7.0 and when the desktop app is closed.
  send({ok:true});return;
 }
""",""" if(m.type==='prepare-text' && s.id===chrome.runtime.id && s.url===chrome.runtime.getURL('popup.html')){
  prepareDesktopText();
  send({ok:true});return;
 }
"""),
(bg,"""// A restarted service worker no longer owns any previous capture.
""","""// Loads the desktop text model only. No page is read and no text is sent.
function prepareDesktopText(startup=false){
 const epoch=translationEpoch;
 return chrome.storage.local.get(['extensionEnabled','translationEnabled','speechMode']).then(async saved=>{
  if(!canTranslate()||saved.speechMode!=='desktop'||running||drainingSession)return;
  lastStatusAt=Date.now();
  await supportsSourceOnly();
  if(epoch!==translationEpoch||desktopPaused)return;
  if(canTranslate()&&saved.translationEnabled!==false&&saved.extensionEnabled!==false&&saved.speechMode==='desktop'&&!running&&!drainingSession)
   return desktop.request('prepare-text',{launch:false,...(startup&&{startup:true})},4000);
 }).catch(()=>{}); // Optional on 4.7.0 and when the desktop app is closed.
}
// As in Sakutto (MIT, warmStoredModel): browser start, install and update load the model,
// a worker restart or a page load does not. Choosing the desktop engine counts as a start.
chrome.runtime.onStartup?.addListener(()=>{void prepareDesktopText(true);});
chrome.runtime.onInstalled?.addListener(()=>{void prepareDesktopText(true);});
chrome.storage.onChanged?.addListener((changes,area)=>{
 if(area==='local'&&changes.speechMode?.newValue==='desktop'&&changes.speechMode.oldValue!=='desktop')void prepareDesktopText(true);
});

// A restarted service worker no longer owns any previous capture.
"""),
(comp,"isLocalCaptionMode(store.get('translationEngine'))).catch(() => {})\n                result = { accepted: true }",
 "isLocalCaptionMode(store.get('translationEngine')), m.startup === true ? STARTUP_LEASE_MS : undefined).catch(() => {})\n                result = { accepted: true }"),
(comp,"const TRANSLATOR_IDLE_MS = 10 * 60_000\n","const TRANSLATOR_IDLE_MS = 10 * 60_000\n/** A model loaded at browser start is released after five unused minutes, as in Sakutto. */\nconst STARTUP_LEASE_MS = 5 * 60_000\n"),
(comp,"let m: { pagePrompt?: boolean;","let m: { startup?: boolean; pagePrompt?: boolean;"),
(prep,"export async function prepareTextModel(ctx: AppContext, wanted: () => boolean): Promise<boolean> {","export async function prepareTextModel(ctx: AppContext, wanted: () => boolean, leaseMs?: number): Promise<boolean> {"),
(prep,"  }, eligible).catch(() => {}) // A foreground request owns any load error.","  }, eligible, leaseMs).catch(() => {}) // A foreground request owns any load error."),
(work,"    try {\n      direct = await PageMetal.open(","    // The character tables (Simplified and Traditional input) are slow on first use. Read them while the\n    // decoder process loads the model, not after the first selection is decoded.\n    setImmediate(() => { for (const script of ['内', '內']) normalizeTaiwanChinese(script) })\n    try {\n      direct = await PageMetal.open("),
]
TEST='extension/tests/startup-load.test.mjs'
TESTS=r'''import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import * as cloud from '../cloud-api.mjs';
import * as policy from '../translation-policy.mjs';
import * as taiwan from '../taiwan-chinese.mjs';
import * as youtubeGlossary from '../youtube-glossary.mjs';
import {RecordingQueue} from '../recording-queue.mjs';
import {ResultGate} from '../stream-core.mjs';
import {CueCursor} from '../cue-cursor.mjs';
const source=fs.readFileSync(new URL('../background.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'');
const settle=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
function worker(saved={}){
 const h={sent:[],changed:[]};
 class NativeClient{async request(op,f){h.sent.push([op,f]);return op==='status'?{translationEnabled:true,supportsTranscriptionOnly:true}:{accepted:true};}close(){}}
 const event=name=>({addListener:f=>{if(name)h[name]=f;}});
 const chrome={storage:{local:{get:async()=>({speechMode:'desktop',...saved}),set:async()=>{}},onChanged:{addListener:f=>h.changed.push(f)}},
  tabs:{sendMessage:async()=>{},onRemoved:event(),onUpdated:event('updated')},
  runtime:{id:'vl',getURL:p=>'x/'+p,onMessage:event('message'),onStartup:event('startup'),onInstalled:event('installed'),sendMessage:async()=>({ok:true})}};
 vm.runInNewContext(source,{...cloud,...policy,...taiwan,...youtubeGlossary,NativeClient,RecordingQueue,ResultGate,CueCursor,chrome,URLSearchParams,AbortSignal,AbortController,Date,console,setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){}});
 h.loads=()=>h.sent.filter(([op])=>op==='prepare-text').map(([,f])=>({...f}));
 return h;
}
test('browser start, install and choosing the desktop engine load the model without any text',async()=>{
 for(const act of [h=>h.startup(),h=>h.installed({reason:'update'}),h=>h.changed.forEach(f=>f({speechMode:{newValue:'desktop'}},'local'))]){
  const h=worker();await settle();assert.deepEqual(h.loads(),[],'a worker restart alone loads nothing');
  act(h);await settle();assert.deepEqual(h.loads(),[{launch:false,startup:true}]);
 }
});
test('nothing is loaded for the browser engine, a paused translator, a page load or an unrelated change',async()=>{
 for(const saved of [{speechMode:'browser'},{translationEnabled:false},{extensionEnabled:false}]){
  const h=worker(saved);h.startup();h.installed({reason:'install'});await settle();assert.deepEqual(h.loads(),[],JSON.stringify(saved));
 }
 const h=worker();h.updated?.(3,{status:'complete'},{url:'https://a.example/'});
 h.changed.forEach(f=>{f({speechMode:{newValue:'desktop',oldValue:'desktop'}},'local');f({speechMode:{newValue:'desktop'}},'sync');});
 await settle();assert.deepEqual(h.loads(),[]);
});
test('opening the panel keeps its short lease',async()=>{
 const h=worker();h.message({type:'prepare-text'},{id:'vl',url:'x/popup.html'},()=>{});await settle();
 assert.deepEqual(h.loads(),[{launch:false}]);
});
'''
def apply(files):
 files[TEST]=TESTS
 for f,a,b in EDITS:
  s=files[f];assert s.count(a)==1,(f,s.count(a),a[:70]);files[f]=s.replace(a,b)
 return files
