import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateTranslation} from '../translation-policy.mjs';
test('only trim spaces bordering matched Han terms in Japanese live captions',()=>{
 const source='ポケカ買いましたってline来る';
 const raw='收到 寶可夢卡 買了的 LINE 訊息';
 assert.equal(validateTranslation(raw,'ja-zh',source,[],true),'收到寶可夢卡買了的 LINE 訊息');
 assert.equal(validateTranslation(raw,'ja-zh',source),raw);
 assert.equal(validateTranslation(raw,'ja-zh',source,[{source:'ポケカ',target:'寶可夢卡'}],true),raw);
 assert.equal(validateTranslation('我喜歡 寶可夢卡 EX 版','ja-zh','ポケカのEXが好き',[],true),'我喜歡寶可夢卡 EX 版');
});
