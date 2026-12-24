import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import vm from 'node:vm';
const ctx=vm.createContext({});
vm.runInContext(readFileSync(join(fileURLToPath(new URL('../',import.meta.url)),'reader/text-tools.js'),'utf8'),ctx);
const {acceptLines}=ctx.VocaLumeReaderText;
const rows=[
 ['clocks','Arrival 12:14','抵達 12：14','抵達 14:12'],
 ['decimal rate','Increase 1.2% from 1.2','從 1.2 增加 1.2％','從 1.2 增加 1.2'],
 ['minus','It is −18 degrees.','氣溫-18度','氣溫18度'],
 ['leading sign','-17°C at noon','中午為−17°C','中午為+17°C'],
 ['percent and count','13 from 10%','10％中取13','10中取13％'],
 ['repeat decimal percent','1.2% or 1.3%','1.3％或1.2％','1.2％或1.3'],
 ['ratio','Mix 1:2 with 2:3','以 2:3 及 1:2 混合','以 2:1 及 2:3 混合'],
 ['parts','Add 5/6 of the water','加 5 / 6 的水','加 6/5 的水'],
 ['per mille','純度 9‰','純度9‰','純度9％'],
 ['precision','Length ±4.8 cm','長度 ±4.8 公分','長度 -4.8 公分'],
 ['sign and percent','Change -4%','變化-4%','變化4%'],
 ['time and other number','9:15, Platform 2','第2月台，9:15','第9月台，2:15'],
];
for(const [name,source,ok,bad] of rows)test(name,()=>{
 const original=[source,'Please read the note.'];
 const safe=[ok,'請看備註。'];
 assert.deepEqual([...acceptLines(safe.join('\n'),original)],safe);
 assert.equal(acceptLines([bad,safe[1]].join('\n'),original),null);
});
test('preserve the original policy for letter/digit models and translated compounds',()=>{
 for(const [x,y]of [['Model RX-38','型號 RX-38'],['Section 5-7','第 5 至 7 節'],['From 7 to 8','從 7 到 8'],['Buses: 9','公車共 9 輛'],['Quantity 12,300','合計 12300']]){
  const ok=[y,'請看備註。'];
  assert.deepEqual([...acceptLines(ok.join('\n'),[x,'Read the note.'])],ok);
 }
});
