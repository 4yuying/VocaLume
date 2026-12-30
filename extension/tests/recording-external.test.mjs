import {test} from 'node:test';
import assert from 'node:assert/strict';
import {RecordingQueue} from '../recording-queue.mjs';
test('streamed revisions replace their row; new groups remove the oldest visible group',async()=>{
 let calls=0;const q=new RecordingQueue({save:async()=>{},translate:async()=>{calls++;return '';}});
 for(let i=0;i<5;i++)await q.updateExternal({key:String(i),session:'s',group:String(i),original:'日文'+i,translated:'',state:'streaming'});
 await q.updateExternal({key:'4',session:'s',group:'4',original:'新的日文',translated:'中文',state:'done'});
 assert.equal(q.entries.length,5);assert.deepEqual(q.rows('s').map(r=>r.id),['1','2','3','4']);
 assert.equal(q.rows('s')[3].translated,'中文');assert.equal(calls,0);assert.equal(q.pending,4);
});

test('a failed caption stops counting as pending, exposes retry status, and clears it after success',async()=>{
 const q=new RecordingQueue({save:async()=>{},translate:async()=> '辛苦了'});
 await q.updateExternal({key:'one',session:'s',group:'one',original:'お疲れ様',translated:'',state:'streaming'});
 assert.equal(q.rows('s')[0].pending,1);
 await q.updateExternal({key:'one',session:'s',group:'one',original:'お疲れ様',translated:'',state:'failed',error:'timeout'});
 assert.equal(q.rows('s')[0].pending,0);assert.equal(q.rows('s')[0].failed,1);
 assert.equal(q.rows('s')[0].error,'timeout');
 await q.retry();await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(q.rows('s')[0].translated,'辛苦了');assert.equal(q.rows('s')[0].failed,0);
 assert.equal(q.rows('s')[0].error,'');assert.equal(q.pending,0);
});

for(const fails of [false,true])test('a recovered final wins over a late retry '+(fails?'failure':'translation'),async()=>{
 let finish;
 const saved=[];
 const q=new RecordingQueue({
  save:async rows=>saved.push(rows),
  translate:()=>new Promise((resolve,reject)=>{finish=()=>fails?reject(Error('timeout')):resolve('已經到了');})
 });
 const cue={key:'one',session:'s',group:'one',createdAt:1000};
 await q.updateExternal({...cue,original:'もう着いた',translated:'',state:'failed',error:'offline'});
 await q.retry();
 assert.equal(q.entries[0].state,'working');
 const corrected={...cue,original:'まだ着いていない',translated:'還沒到',state:'done',error:''};
 await q.updateExternal(corrected);
 const writes=saved.length;
 finish();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(q.pending,0);
 assert.equal(q.failed,0);
 assert.equal(q.rows('s')[0].translated,corrected.translated);
 assert.deepEqual(await q.export(),[corrected]);
 assert.equal(saved.length,writes);
 assert.deepEqual(saved.at(-1),[corrected]);
});

test('new external failures hide locations without rewriting earlier rows or caption text',async()=>{
 const saved=[];
 const q=new RecordingQueue({save:async rows=>saved.push(rows)});
 const legacy={key:'old',group:'old',session:'old',state:'failed',original:'原文',translated:'',error:'open /synthetic/old'};
 await q.restore([legacy]);
 const cue={key:'one',session:'s',group:'one',original:'例 /synthetic/input',translated:'例 C:/synthetic/output'};
 await q.updateExternal({...cue,state:'streaming'});
 for(const error of ["open '/synthetic/private model.bin'",'open [/synthetic/model]','open ./synthetic/model',
  'open C:\\synthetic\\file','open \\\\synthetic\\share\\file','fetch https://synthetic.invalid/model']){
  const row=Object.freeze({...cue,state:'failed',error});
  await q.updateExternal(row);
  assert.deepEqual(saved.at(-1),[legacy,{...row,error:'翻譯未完成'}]);
  assert.equal(q.rows('s')[0].error,'翻譯未完成');
 }
 for(const error of ['offline','I/O error','HTTP/1.1 403 Forbidden','未知錯誤 1/2','翻譯逾時，可重試','TRANSLATION_DISABLED']){
  await q.updateExternal({...cue,state:'failed',error});
  assert.equal(saved.at(-1)[1].error,error);
 }
 assert.equal(q.pending,0);assert.equal(q.failed,2);
 assert.deepEqual(await q.export(),saved.at(-1));
});

test('a failed translation writes a safe error and still obeys disable and retry',async()=>{
 const writes=[];
 const history={write:async ([row])=>{writes.push(row);return 1;},failedEntries:async()=>[writes.at(-1)]};
 let calls=0;
 const q=new RecordingQueue({history,translate:async()=>{
  if(++calls===1)throw Error('open C:\\synthetic\\model.bin');
  if(calls===2)throw Error('翻譯逾時，可重試');
  return '翻譯完成';
 }});
 const settle=()=>new Promise(resolve=>setImmediate(resolve));
 const cue={key:'one',session:'s',group:'one',original:'原文'};
 await q.add(cue);await settle();
 assert.deepEqual(writes.at(-1),{...cue,translated:'',state:'failed',error:'翻譯未完成'});
 q.setEnabled(false);await q.retry();
 assert.equal(calls,1);assert.equal(q.failed,1);
 q.setEnabled(true);await q.retry();await settle();
 assert.equal(writes.at(-1).error,'翻譯逾時，可重試');
 await q.retry();await settle();
 assert.deepEqual(writes.at(-1),{...cue,translated:'翻譯完成',state:'done'});
 assert.equal(calls,3);assert.equal(q.failed,0);assert.equal(q.pending,0);
 assert.ok(writes.every(row=>!row.error?.includes('synthetic')));
});

test('a late path failure cannot replace the disabled marker or start a retry',async()=>{
 let reject,calls=0,saved;
 const q=new RecordingQueue({save:async rows=>{saved=rows;},translate:()=>{
  calls++;return new Promise((_,fail)=>{reject=fail;});
 }});
 await q.add({key:'one',session:'s',group:'one',original:'原文'});
 q.setEnabled(false);
 reject(Error('open /synthetic/model'));
 await new Promise(resolve=>setImmediate(resolve));
 await q.retry();
 assert.equal(calls,1);assert.equal(q.failed,1);assert.equal(q.pending,0);
 assert.equal(saved[0].error,'TRANSLATION_DISABLED');
});
