import {test} from 'node:test';
import assert from 'node:assert/strict';
import {installReaderTools} from '../reader-background.mjs';
function fixture(){
 let send;
 const calls=[];
 installReaderTools({chrome:{runtime:{id:'local',onMessage:{addListener(fn){send=fn}}},
  contextMenus:{onClicked:{addListener(){}}},storage:{onChanged:{addListener(){}}}},translate(...args){calls.push(args);return '甲\n乙'}});
 const request=(data={},source={})=>new Promise(resolve=>send({type:'reader-local-lines',direction:'en-zh',
   pageRun:3,text:'Hello\nWorld',...data},{id:'local',documentId:'abc',frameId:0,tab:{id:1,active:true},...source},resolve));
 return {request,calls};
}
test('reject stale, background, subframe, malformed and oversized batches before translation',async()=>{
 const {request,calls}=fixture();
 for(const source of [{documentId:''},{frameId:1},{tab:{id:2,active:false}}])assert.equal((await request({},source)).ok,false);
 for(const data of [{pageRun:0},{text:'a\n\nb'},{text:'<b>\na'},{text:'a\n'.repeat(8)+'a'},{direction:'fr-zh'}])assert.equal((await request(data)).ok,false);
 assert.equal(calls.length,0);
});
test('isolate page keys and block unsupported context in a short group',async()=>{
 const {request,calls}=fixture();
 const pageHeading='Our garden is beside the river.';
 assert.equal((await request({pageHeading})).ok,true);
 await request({pageHeading:'https://example.org/'},{documentId:'def'});
 await request({direction:'ja-zh',text:'今日\n明日',pageHeading:'この庭は川の近くにあります。'});
 assert.deepEqual(calls.map(c=>c.slice(6)),[['abc:3',pageHeading],['def:3',undefined],['abc:3',undefined]]);
});
