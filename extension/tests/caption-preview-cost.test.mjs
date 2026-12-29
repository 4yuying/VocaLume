import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=name=>readFileSync(new URL('../'+name+'.js',import.meta.url),'utf8');
function harness(){
 const timers=[];
 const scope={Date:{now:()=>1000},setTimeout(fn,ms){return timers.push({fn,ms})-1;},
  clearTimeout(id){if(timers[id])timers[id].cleared=true;}};
 vm.runInNewContext(source('dom-changes'),scope);
 return {lease:scope.VocaLumeDomChanges.captionLease(),timers};
}

test('single and grouped previews share only the deadline and hide the last view once',()=>{
 const {lease,timers}=harness(),hidden=[];
 for(let i=0;i<100;i++){
  const row={original:String(i)};
  const item=i%2?{recordingRows:[row,row]}:row;
  const {rows}=lease.read({...item,expiresAt:3},()=>hidden.push(i));
  assert.equal(rows.length,i%2?2:1);
  assert.equal(rows[0].original,String(i));
 }
 assert.equal(timers.length,1);
 assert.equal(timers[0].ms,2000);
 timers[0].fn();timers[0].fn();
 assert.deepEqual(hidden,[99]);
});

test('an earlier deadline, an empty group and disposal invalidate queued callbacks',()=>{
 const {lease,timers}=harness();
 const hide=()=>assert.fail('stale callback');
 lease.read({original:'again',updatedAt:1},hide);
 lease.read({original:'again',expiresAt:2},hide);
 assert.equal(timers[1].ms,1000);
 lease.read({recordingRows:[{original:' '}],expiresAt:2},hide);
 lease.read({original:'again',expiresAt:2},hide);
 lease.cancel();
 assert.equal(timers.length,3);
 for(const t of timers){assert.ok(t.cleared);t.fn();}
});

test('one overlay lookup per preview, fullscreen remount and empty view on expiry',()=>{
 const {lease,timers}=harness(),src=source('content');
 let overlay,queries=0,writes=0;
 const views=[],classes=new Set();
 const host={append(node){overlay=node;node.parentElement=this;},appendChild(node){this.append(node);}};
 const document={body:host,querySelector(selector){
  if(selector==='#jtl-subtitles'){queries++;return overlay;}
  if(selector==='#movie_player')return {classList:overlay.classList};
 },createElement:()=>({setAttribute(key,value){this[key]=value;},dataset:new Proxy({},{set(obj,key,value){
  if(key==='expiresAt')writes++;
  obj[key]=String(value);return true;
 }}),classList:{toggle(key,on){if(on)classes.add(key);else classes.delete(key);},remove:key=>classes.delete(key)}})};
 const render=vm.runInNewContext([
  src.slice(src.indexOf('let subtitleOverlay;'),src.indexOf('function applySubtitleSettings(')),
  src.slice(src.indexOf('function updateNativeVisibility('),src.indexOf('function currentNativeVideoKey(')),
  src.slice(src.indexOf('function renderSubtitle('),src.indexOf('async function pollSubtitles(')),
  'renderSubtitle'
 ].join('\n'),{document,subtitleLease:lease,lastSubtitleKey:'',subtitleVisible:false,setUi(){},
  languageSettings:{},nativeCaptionsAllowed:true,lastNativeCaption:'cue',activeCaptionInput:'youtube',
  window:{JtlCaptionWindow:class{render(rows){views.push(rows.length);}}}});
 render({original:'a',expiresAt:3,provisional:true});
 document.fullscreenElement={...host};
 render({original:'ab',expiresAt:3});
 render({recordingRows:[{original:'ab'},{original:'ab'}],expiresAt:3});
 assert.equal(overlay.parentElement,document.fullscreenElement);
 assert.equal(overlay['data-vlr'],'');
 assert.equal(queries,3);
 assert.equal(writes,1);
 assert.ok(classes.has('jtl-native-active'));
 timers[0].fn();
 assert.deepEqual(views,[1,1,2,0]);
 assert.equal(classes.size,0);
 assert.equal(overlay.dataset.expiresAt,undefined);
});
