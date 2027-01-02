import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import vm from 'node:vm';
const ctx=vm.createContext({});
vm.runInContext(readFileSync(join(fileURLToPath(new URL('../',import.meta.url)),'reader/text-tools.js'),'utf8'),ctx);
const {acceptLines}=ctx.VocaLumeReaderText;
for(const [name,source,output] of [
 ['two delivery days',['Parcel on Wednesdays.','Mail on Saturday.'],['每週三寄包裹。','星期六寄信。']],
 ['two Japanese tickets',['金曜日は公演です。','日曜に見学します。'],['禮拜五演出。','禮拜天參觀。']],
 ['a range carries two days',['Tuesday to Friday','On Sundays'],['從周二到星期五','在星期日']],
 ['same day and another day',['Open Mondays and Thursdays','Close Mondays'],['週一跟週四開門','星期一關門']],
 ['one day and no date',['Wait in front.','On Thursday only.'],['在前面等。','限星期四。']]
])test('retries a misplaced weekday without editing any line: '+name,()=>{
 assert.deepEqual([...acceptLines(output.join('\n'),source)],output);
 assert.equal(acceptLines([...output].reverse().join('\n'),source),null);
});
test('no crossing evidence from a lost day, a shared day or a translated abbreviation',()=>{
 for(const [input,output] of [
  [['On Friday','Keep in mind'],['當天','留意']],
  [['On Tuesday','Tuesdays only'],['週二','星期二限定']],
  [['Sat down.','Sun comes out.'],['坐下。','太陽出來了。']],
  [['Fri. delivery','Wednesday'],['週五送貨','週三']],
  [['Call Monday.','Book a table.'],['致電星期一。','本週一共訂了一桌。']]
 ])assert.deepEqual([...acceptLines(output.join('\n'),input)],output);
});
for(const [note,src,ok,bad] of [
 ['numbers match but item moved', ['Model A-40','Model B-40'],['型號 A-40','型號 B-40'],['型號 B-40','型號 A-40']],
 ['full width',['ＷＦＭを確認します。','PCMを録音します。'],['檢查WFM','錄製ＰＣＭ'],['檢查PCM','錄製ＷＦＭ']],
 ['acronym repeated in another row',['Choose MIDI.','Choose WAV.'],['選取 MIDI。','選取 WAV。'],['選取 MIDI。','選取 MIDI。']],
 ['shared terms retain multiple locations', ['Open the PNG preview.','Save as PNG.','Print the PDF.'],['開啟PNG預覽','存成PNG','列印PDF'],['開啟PNG預覽','存成PNG','列印PNG']],
 ['identifier with underscores',['Page pr_A2.','Page pr_B2.'],['pr_A2頁','pr_B2頁'],['pr_B2頁','pr_A2頁']],
 ['identifier may translate',['USA time zones','UK trains'],['美國時區','英國火車'],['美國時區','USA火車']],
 ['two acronyms per source',['Use UDP or TCP','Use DNS or HTTPS'],['使用TCP或UDP','使用HTTPS或DNS'],['使用UDP或HTTPS','使用DNS或TCP']]
]) test(note,()=>{
 assert.deepEqual([...acceptLines(ok.join('\n'),src)],ok);
 assert.equal(acceptLines(bad.join('\n'),src),null);
});
test('does not override or infer glossary forms, common English words, names, or punctuation',()=>{
 const out=['原意為第一站','品牌Apple登記於美國'];
 assert.deepEqual([...acceptLines(out.join('\n'),['Apple first stop','Registered in the US'])],out);
});
test('keeps repeated codes on the same combination of rows, only rejects a crossing',()=>{
 for(let n=2;n<=8;n++)for(let offset=1;offset<n;offset++){
  const symbols=Array.from({length:n},(_,i)=>String.fromCharCode(65+i)+'-01');
  const input=symbols.map(i=>'Install '+i),out=symbols.map(i=>'安裝'+i);
  assert.deepEqual([...acceptLines(out.join('\n'),input)],out);
  assert.equal(acceptLines(out.slice(offset).concat(out.slice(0,offset)).join('\n'),input),null);
 }
});
