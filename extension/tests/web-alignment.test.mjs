import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import vm from 'node:vm';
const ctx=vm.createContext({});
vm.runInContext(readFileSync(join(fileURLToPath(new URL('../',import.meta.url)),'reader/text-tools.js'),'utf8'),ctx);
const {acceptLines}=ctx.VocaLumeReaderText;
for (const [name,source,pred] of [
 ['negative warning',['Do not enter.','Continue to the exit.'],['禁止進入。','請往出口走。']],
 ['apostrophe',['Go upstairs.',"Don't go downstairs."],['往樓上走。','請勿往樓下走。']],
 ['mixed rows',['Payment is due today.','No advance booking is necessary.'],['今天就得付款。','不必事先預訂。']],
 ['Japanese pair',['左に曲がります。','右には曲がりません。'],['請向左轉。','請勿向右轉。']],
 ['Japanese in middle',['外に出る。','点灯しない。','窓を開ける。'],['到外面去。','不要開燈。','請打開窗戶。']],
 ['negation with a time',['We never travel on foot.','Catch the early bus.'],['我們從不走路。','搭早班公車。']],
])test(name,()=>{
 assert.deepEqual([...acceptLines(pred.join('\n'),source)],pred);
 assert.equal(acceptLines([...pred.slice(1),pred[0]].join('\n'),source),null);
});
for(const [name,src,good]of [
 ['positive paraphrase',['It is not open today.','See you tomorrow.'],['今天休息。','明天見。']],
 ['implicit negations',['Admission is free.','Do not take photographs.'],['免門票。','禁止拍照。']],
 ['negative emphasis',['Music is not just a job.','This is rare.'],['音樂也是一種生活。','這並不常見。']],
 ['address abbreviation',['No. 2 is the east entrance.','The other is locked.'],['東入口是2號。','另一邊不開放。']],
 ['additional not',['Do not move.','Do not open.'],['請勿移動。','請勿開啟。']],
 ['cannot alone',['We cannot enter.','Wait here.'],['入口封閉。','等在這裡。']]
])test(name,()=>assert.deepEqual([...acceptLines(good.join('\n'),src)],good));
