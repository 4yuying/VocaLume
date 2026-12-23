import test from 'node:test';import {strict as assert} from 'node:assert';import {pathToFileURL} from 'node:url'
const {protectNames}=await import(pathToFileURL(process.env.EXT+'/translation-guards.mjs'))
const names=s=>protectNames(s).entries.map(e=>e.source)
// None of these sentences come from a blind set.
test('common nouns with さん are not names',()=>{for(const s of ['町の職人さんに椅子を直してもらった。','漁師さんから魚を買った。','近くの運転手さんが道を教えてくれた。','弁護士さんに相談した。','駅員さんが時刻を確かめた。','村長さんが挨拶した。','魚屋さんは朝が早い。','保育士さんを募集している。','隣の農家さんが野菜をくれた。','担当者さんが来た。','息子さんは元気だった。','女将さんが案内した。','板前さんの包丁だ。'])assert.deepEqual(names(s),[],s)})
test('personal names keep their protection',()=>{for(const [s,n]of [['田中さんが来た。','田中さん'],['土屋さんに会った。','土屋さん'],['古屋さんの店だ。','古屋さん'],['敦士さんは走った。','敦士さん'],['信長さんと話した。','信長さん'],['佐藤美咲さんが講師を務めた。','佐藤美咲さん'],['富士さんは笑った。','富士さん'],['武者さんが書いた。','武者さん'],['守屋さんは留守だ。','守屋さん'],['工藤さんが直した。','工藤さん'],['仲間さんが来た。','仲間さん'],['平田知人さんが来た。','平田知人さん'],['高橋友人さんが来た。','高橋友人さん'],['石工さんを呼んだ。',null],['長谷川さんが撮った。','長谷川さん'],['山田くんが歌った。','山田くん'],['葵ちゃんと行った。',undefined]])if(n!==undefined)assert.deepEqual(names(s),n?[n]:[],s)})
test('names after a role noun still match',()=>assert.deepEqual(names('大工の高橋さんが来た。'),['高橋さん']))
test('a glossary word that is also a trade keeps the exact translation',()=>{for(const [s,from,to]of [['大工さんが来た。','大工','木匠'],['店主さんが来た。','店主','老闆']]){const e=protectNames(s,[{source:from,target:to}]).entries;assert.deepEqual(e.map(x=>x.target),[to+'さん'],s)}})
test('page text: 様子 is not a name, and more staff words are ordinary',()=>{for(const s of ['職人さんの様子を見た。','研究員さんが説明した。','警備員さんが立っている。','友人さんが来た。'])assert.deepEqual(protectNames(s,[],[],true).entries,[],s)})
