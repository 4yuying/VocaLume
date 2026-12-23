import test from 'node:test'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {readFile} from 'node:fs/promises'
const home=process.env.BENCH_ROOT||'/Volumes/VLWeb471/study6'
const base=home+'/lexicalc/extension/'
const {protectNames}=await import(pathToFileURL(base+'translation-guards.mjs'))
const {validateTranslation}=await import(pathToFileURL(base+'translation-policy.mjs'))
const oldGuard=(await import(pathToFileURL(home+'/candidate/extension/translation-guards.mjs'))).protectNames
const texts=JSON.parse(await readFile(new URL('./additional.json',import.meta.url),'utf8'))[1].paras
for(const [i,s]of texts.entries()){
 test('page / name and lexical boundaries · '+(i+1),()=>{
  const names=['田中様','高橋さん','木村様'].filter(t=>s.includes(t))
  const before=protectNames(s,[],[],true)
  assert.deepEqual(before.entries.map(x=>x.source),names)
  assert.equal(before.restore(before.text),s)
  assert.equal(protectNames(s).text,oldGuard(s).text)
  assert.equal(protectNames(s,[],[],false).text,oldGuard(s).text)
 })
}
for(const [s,t] of [['山田さんの様子は分かりますか。','知道山田さん的近況嗎？'],['吉川様の様子をうかがう。','詢問吉川様的狀況。'],['作物の様子を確かめた。','確認了作物的生長情形。'],['新しい建物の様式は決まりましたか。','新建築的風格定了嗎？']]){
 test('check accepts real translated text · '+s,()=>{
  assert.equal(validateTranslation(t,'ja-zh',s,[],false,true),t)
  assert.throws(()=>validateTranslation('そのままです。','ja-zh',s,[],false,true))
 })
}
test('validation catches missing, duplicated and untranslated names or kana',()=>{
 const s='佐藤さんの様子を見に行く。',p=protectNames(s,[],[],true)
 assert.throws(()=>p.restore('去看一下情況。'))
 assert.throws(()=>p.restore('[NAME0]與[NAME0]都在現場。'))
 assert.throws(()=>validateTranslation('佐藤さんの様子を確認。','ja-zh',s,[],false,true))
 assert.throws(()=>validateTranslation('佐藤さん','ja-zh',s,[],false,true))
})
test('glossary precedence in a lexical phrase',()=>{
 const s='加藤様の様子が気になります。'
 const glossary=[{source:'加藤様',target:'加藤先生'}]
 // A compound is normally left to the glossary. Hard locking is an explicit third argument.
 assert.equal(protectNames(s,glossary,[],true).text,s)
 const p=protectNames(s,glossary,glossary,true)
 assert.equal(p.entries[0].target,'加藤先生')
 assert.equal(p.restore('[NAME0]最近的情形令人在意。'),'加藤先生最近的情形令人在意。')
})
