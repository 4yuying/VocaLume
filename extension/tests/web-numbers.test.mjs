import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import vm from 'node:vm';
const ctx=vm.createContext({});
vm.runInContext(readFileSync(join(fileURLToPath(new URL('../',import.meta.url)),'reader/text-tools.js'),'utf8'),ctx);
const {acceptLines} = ctx.VocaLumeReaderText;
for(const [name,source,expected]of [
 ['spelled counts', ['There are forty bags.','A pair of socks is missing.'],['共有 40 個袋子。','有一雙襪子不見了。']],
 ['time in kana and kanji', ['午後七時に出発します。','乗り場は左側です。'],['下午 7 點出發。','乘車處在左邊。']],
 ['Chinese expressions', ['One day at a time.','Take a break.'],['一天一天來。','休息一下。']],
 ['thousands and decimal', ['Revenue 1,200,400.25','Expenses 90.50'],['收入 1200400.25','支出 ９０.５０']],
 ['full width', ['第３１回','第６６回'],['第31次','第66次']],
 ['fractions', ['Fill 3/4','Use 1/4'],['裝至 3/4','使用 1/4']],
])test(name,()=>assert.deepEqual([...acceptLines(expected.join('\n'),source)],expected));
test('absent anchors never weaken the required number of rows or accepted script',()=>{
 for(const output of ['未譯','一\n\n三','走路\nwalking','\n\n','走路\n…'])assert.equal(acceptLines(output,['Walk.','Hike.']),null);
});
test('two through eight unequal numbered rows resist permutations, shifts, loss and silent invention',()=>{
 for(let n=2;n<=8;n++)for(let offset=0;offset<80;offset++){
  const a=Array.from({length:n},(_,i)=>100*offset+3*i+1);
  const sources=a.map(i=>'Section '+i);
  const out=a.map(i=>'第'+i+'節');
  assert.deepEqual([...acceptLines(out.join('\n'),sources)],out);
  for(let shift=1;shift<n;++shift)assert.equal(acceptLines([...out.slice(shift),...out.slice(0,shift)].join('\n'),sources),null);
  for(let j=0;j<n;j++)for(const bad of ['遺失',out[j]+' 99',out[(j+1)%n]]){
   const changed=out.slice();changed[j]=bad;
   assert.equal(acceptLines(changed.join('\n'),sources),null)
  }
 }
});
test('a repeated number may not disappear from one row and move to another',()=>{
 assert.equal(acceptLines('第 8 班\n第 8 班 8 分抵達',['Bus 8 arrives in 8 minutes.','The number 8.']),null);
 assert.equal(acceptLines('八號\n九號',['Number 8','Number 9']),null);
});
