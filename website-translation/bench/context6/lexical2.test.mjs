import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import {pathToFileURL} from 'node:url'
const base=process.env.BENCH_ROOT || '/Volumes/VLWeb471/study6'
const prev=(await import(pathToFileURL(base+'/candidate/extension/translation-guards.mjs'))).protectNames
const next=(await import(pathToFileURL(base+'/lexicalb/extension/translation-guards.mjs'))).protectNames
const ordinary=[
 '校庭の様子を観察した。','港町の様子は大きく変わった。','当日の様子がわかる。','古い建築の様式を比較する。',
 '会場の様子もお伝えします。','真剣な様子で聞いていた。','書類の様式が変わる。','環境は様々だ。','夜景の様変わりが話題になった。','現場の様子。'
]
for(const s of ordinary)test('regular Japanese prose · '+s,()=>{
 assert.equal(next(s,[],[],true).text,s)
 assert.equal(next(s).text,prev(s).text)
})
for(const s of ['佐藤様へ','山本様のお席です。','佐々木様のご予約です。','鈴木様宛の手紙です。','伊藤様、こんにちは。','来場者は田中さんです。','カナタちゃんの話です。','山口様専用の入口です。','李明様はここでお待ちください。','Alex様にお伝えください。','Ninaさんを案内します。','박민수님은 어디에 있습니까？','My name is Emma.','佐藤様子供会の資料です。'])test('honorific still protected · '+s,()=>{
 const p=next(s,[],[],true)
 assert.equal(p.text,prev(s).text)
 assert.ok(p.entries.length>0)
 assert.equal(p.restore(p.text),s)
})
test('source and target provided by a reader stay intact',()=>{
 const s='会場の様子を記録した。',terms=[{source:'会場',target:'會場'}]
 assert.equal(next(s,terms).text,prev(s,terms).text)
 const custom=[{source:'会場の',target:'会場の'}]
 assert.equal(next(s,custom,[],true).text,prev(s,custom).text)
})

for(const honor of ['小林様','高橋さん','山田くん','佐藤ちゃん','渡辺さま','藤井君','ハルカさん','Peter様'])test('adjacent true honorific · '+honor,()=>{
 const plain='の様子はどうですか。'
 const s=honor+plain
 const p=next(s,[],[],true)
 assert.equal(p.text,'[NAME0]'+plain)
 assert.equal(p.restore(p.text),s)
 assert.equal(p.entries[0].source,honor)
})
test('two real people and a non-name compound',()=>{
 const s='佐藤さんと田中様の様子を見守る。'
 const p=next(s,[],[],true)
 assert.equal(p.text,'[NAME0]と[NAME1]の様子を見守る。')
 assert.equal(p.restore(p.text),s)
})
