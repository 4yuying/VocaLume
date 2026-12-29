import assert from 'node:assert/strict';
import test from 'node:test';
import {installReaderTools, regionPixels} from '../reader-background.mjs';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const area = {x:21,y:79,w:200,h:123,vw:960,vh:540};
const tab = {id:5,active:true,windowId:7,url:'https://reader.invalid/'};
const sender = {id:'test',frameId:0,tab};
const request = {type:'reader-capture',area};
function harness() {
  const listen = new Set(), noop = {addListener(){}};
  let onMessage;
  const calls = [];
  const options = {enabled:true, ready:true, captures:0, onCapture:()=>{}};
  const tracked = {addListener:fn=>listen.add(fn),removeListener:fn=>listen.delete(fn)};
  const chrome = {
    runtime:{id:'test',getURL:key=>'chrome-extension://test/'+key,onMessage:{addListener(fn){onMessage=fn;}}},
    storage:{local:{get:async()=>({translationEnabled:options.enabled})},onChanged:noop},
    contextMenus:{onClicked:noop},commands:{onCommand:noop},
    tabs:{
      sendMessage:async()=>{}, onActivated:tracked, onUpdated:tracked,
      get:async()=>({...tab,active:!options.moved}),
      captureVisibleTab:async(id,opt)=>{
        options.captures++; assert.equal(id,7); assert.equal(opt.format,'png');
        options.onCapture();
        return 'data:image/png;base64,AAAA';
      }
    }
  };
  installReaderTools({chrome,regionReady:async()=>options.ready,translate:async (...args)=>{calls.push(args);return '中文';}});
  const send = (message,from=sender) => new Promise(resolve=>{
    if (onMessage(message,from,resolve)!==true) resolve(undefined);
  });
  return {options,send,listen,calls};
}

test('region is rounded inwards at fractional scale and never extends outside the viewport', () => {
  assert.deepEqual(regionPixels(area,1920,1080), {left:42,top:158,width:400,height:246});
  assert.deepEqual(regionPixels(area,1440,810), {left:32,top:119,width:299,height:184});
  for (const bad of [null,{}, {...area,x:-1},{...area,x:761},{...area,h:7},{...area,y:418},
    {...area,vw:NaN},{...area,w:Infinity},{...area,h:4.8},{...area,x:'50'}])
    assert.equal(regionPixels(bad,1920,1080), null);
  assert.equal(regionPixels(area, 1440, 1100),null);
});

test('no screenshot starts for a disabled, stale, embedded or malformed region', async () => {
  const {options,send} = harness();
  assert.equal((await send(request,{...sender,frameId:2})).ok,false);
  assert.equal((await send({...request,area:null})).ok,false);
  options.moved = true; assert.equal((await send(request)).ok,false);
  options.moved = false; options.enabled = false; assert.equal((await send(request)).ok,false);
  options.enabled = true; options.ready = false; assert.equal((await send(request)).ok,false);
  assert.equal(options.captures,0);
});

test('changing tabs and returning while the PNG is in flight discards the entire capture', async () => {
  const {options,send,listen} = harness();
  const registered = listen.size;
  options.onCapture = () => { for (const fn of listen) { fn({windowId:7,tabId:44},{});fn({windowId:7,tabId:5},{}); } };
  assert.equal((await send({type:'reader-capture'})).ok,false);
  await Promise.resolve();
  assert.equal(listen.size,registered);
  options.onCapture = () => { options.enabled=false; };
  assert.equal((await send({type:'reader-capture'})).ok,false);
  assert.equal(options.captures,2);
});

test('the selected PNG uses only the requested pixels and is discarded on failed decode',async t=>{
  const {send} = harness();
  const saved = ['createImageBitmap','OffscreenCanvas'].map(k=>[k,globalThis[k]]);
  t.after(()=>{for (const [k,v] of saved) if (v === undefined) delete globalThis[k];else globalThis[k]=v;});
  let closed = 0;
  const seen = [];
  globalThis.createImageBitmap = async () => ({width:1920,height:1080,close(){closed++;}});
  globalThis.OffscreenCanvas = class {
    constructor(w,h){seen.push([w,h]);}
    getContext(){return {drawImage:(_img,...args)=>seen.push(args)};}
    async convertToBlob(){return new Blob([new Uint8Array([1,2,3])]);}
  };
  assert.deepEqual(await send(request), {ok:true,text:'data:image/png;base64,AQID'});
  assert.deepEqual(seen,[[400,246],[42,158,400,246,0,0,400,246]]);
  assert.equal(closed,1);
  globalThis.createImageBitmap = async () => {throw new Error('bad image');};
  assert.equal((await send(request)).ok,false);
});

test('only the trusted OCR frame can submit text and it must always take the local path', async () => {
  const {options,send,calls} = harness();
  const body = {type:'reader-region-translate',text:'テスト',direction:'ja-zh',glossary:[]};
  const source = {...sender,frameId:3,url:'chrome-extension://test/reader/ocr.html'};
  assert.equal((await send(body)).ok,false);
  options.ready=false;
  assert.equal((await send(body,source)).ok,false);
  options.ready=true;
  assert.equal((await send(body,source)).text,'中文');
  assert.deepEqual(calls,[['テスト','ja-zh',[],true,'local-region']]);
});

const read = name => readFileSync(new URL('../reader/'+name, import.meta.url),'utf8');
const content = read('content.js');
test('region excludes fields even when the site uses a reader marker', () => {
  const field = {closest:()=>({}),getBoundingClientRect:()=>({left:30,top:100,right:70,bottom:118,width:40,height:18})};
  const document = {querySelectorAll:()=>[field]};
  const check = vm.runInNewContext(content.slice(content.indexOf('function hasField('),content.indexOf('function beginRegion('))+
    'hasField',{document,manga:{}});
  assert.equal(check(area),true);
  assert.equal(check({...area,x:80}),false);
  document.designMode='on';
  assert.equal(check({...area,x:80}),true);
});

test('a changed OCR frame receives no port and cannot poison the next attempt', async () => {
  const frames=[], sent=[], manga={};
  const document = {documentElement:{append:frame=>frames.push(frame)},createElement:()=>({
    style:{},isConnected:true,setAttribute(){},remove(){this.isConnected=false;},
    contentWindow:{postMessage:(_,origin)=>sent.push(origin)},addEventListener(name,fn){this[name]=fn;}
  })};
  const frame = vm.runInNewContext(content.slice(content.indexOf('function ocrFrame('),content.indexOf('// Manual only.'))+
    'ocrFrame',{document,manga,URL,chrome:{runtime:{getURL:name=>'https://extension.invalid/'+name}},
    MessageChannel:class{port1={};port2={};}});
  const changed=frame();
  frames[0].src='https://other.invalid/';
  frames[0].load();
  await assert.rejects(changed,/frame changed/);
  assert.deepEqual(sent,[]);
  const valid=frame();
  frames[1].load();
  assert.equal(await valid,manga.port);
  assert.deepEqual(sent,['https://extension.invalid']);
});

test('cancelling OCR prevents a late legacy retry and a storage error ends the request', async () => {
  const script=read('ocr-frame.mjs'), calls=[], messages=[];
  let reject;
  const env=vm.createContext({port:{postMessage:m=>messages.push(m)},revision:1,
    chrome:{runtime:{sendMessage:m=>new Promise((_,fail)=>{calls.push(m.type);reject=fail;})},
      storage:{local:{get:async()=>{throw Error('storage');}}}}});
  vm.runInContext(read('text-tools.js'),env);
  const api=vm.runInContext('const T=VocaLumeReaderText;'+script.slice(script.indexOf('async function translate('))+
    '\n({translate,run})',env);
  const task=api.translate('Hello there','zh','en',[],false,1);
  env.revision++;
  reject(new Error('port closed before a response'));
  await assert.rejects(task,/cancelled/);
  assert.deepEqual(calls,['reader-translate']);
  await api.run({id:3});
  assert.deepEqual(messages.map(m=>[m.id,m.type]),[[3,'error']]);
});

test('an image action cannot widen to screen OCR on a missing or changed image',async()=>{
  for (const step of ['missing','empty','before','during','screen']) {
    const image={isConnected:true,src:'synthetic',getBoundingClientRect:()=>({left:10,top:10,right:40,bottom:40})};
    const sent=[];
    const env={ready:Promise.resolve(),extensionOn:true,manga:{revision:1,items:[]},ui:null,
      innerWidth:200,innerHeight:100,location:{href:'page'},document:{images:step==='missing'?[]:[image]},
      showPill(){},isVisible:()=>true,ocrFrame(){assert.fail('unexpected OCR');},
      requestAnimationFrame(fn){if(step==='before')image.isConnected=false;fn();},
      chrome:{runtime:{sendMessage:async m=>{
        sent.push(m.type);image.src='changed';
        return {ok:step==='during',text:'synthetic'};
      }}}};
    const run=vm.runInNewContext(content.slice(content.indexOf('async function runManga('),content.indexOf('// Never read provider profiles'))+
      'runManga',env);
    await run({srcUrl:step==='screen'?undefined:step==='empty'?'':'synthetic'});
    assert.deepEqual(sent,['screen','during'].includes(step)?['reader-capture']:[]);
  }
});
