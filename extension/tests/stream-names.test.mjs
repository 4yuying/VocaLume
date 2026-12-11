import {test} from 'node:test';
import assert from 'node:assert/strict';
import {streamNames,streamGlossary} from '../stream-names.mjs';

test('names come from the channel and the title brackets, not genre tags',()=>{
 assert.deepEqual(streamNames('【雑談】まったりお話し！初見さん歓迎【千石ユノ/ネオポルテ】 #千石ユノ','Yuno Sengoku Ch. 千石ユノ'),['千石ユノ','ネオポルテ']);
 assert.deepEqual(streamNames('【 マイクラ 】 新拠点づくり 【 ホロライブ / 宝鐘マリン 】','Marine Ch. 宝鐘マリン'),['宝鐘マリン','ホロライブ']);
 assert.deepEqual(streamNames('Just chatting','English Channel'),[],'no Japanese, no names');
});

test('names are kept as written only when translating Japanese to Chinese',()=>{
 assert.deepEqual(streamGlossary('【歌枠】【千石ユノ】','',"ja-zh"),[{source:'千石ユノ',target:'千石ユノ'}]);
 assert.deepEqual(streamGlossary('【歌枠】【千石ユノ】','','ja-en'),[]);
});

test('input is bounded',()=>{
 const names=streamNames('【'+'名前'.repeat(400)+'】','#'+Array.from({length:40},(_,i)=>'名'+String.fromCharCode(0x30a2+i)).join(' #'));
 assert.ok(names.length<=15);
 assert.ok(names.every(name=>name.length<=12));
});

test('the description adds collab partners, the group and the game, without boilerplate or links',()=>{
 const description=['コラボ相手：','兎田ぺこら @usadapekora','さくらみこ @sakuramiko','','【ホロライブ】',
  'チャンネル登録お願いします！ https://www.youtube.com/@HoushouMarine','#マリン航海記','使用素材：DOVA-SYNDROME','いつもありがとうございます'].join('\n');
 const names=streamNames('【#ホロライブ3Dコラボ】『モンスターハンターワイルズ』一狩り行くぞ！【宝鐘マリン/兎田ぺこら】','Marine Ch. 宝鐘マリン',description);
 assert.deepEqual(names.slice(0,2),['宝鐘マリン','兎田ぺこら'],'channel and title names first');
 for(const name of ['ホロライブ','モンスターハンターワイルズ','さくらみこ'])assert.ok(names.includes(name),name);
 for(const noise of ['コラボ相手','チャンネル登録お願いします','使用素材','DOVA-SYNDROME','ホロライブ3Dコラボ'])assert.ok(!names.includes(noise),noise);
 assert.ok(!names.some(name=>/https?:|www\./.test(name)));
});

test('at most 15 names, so prompts stay short',()=>{
 const description=Array.from({length:40},(_,i)=>`ゲスト：${'名前'+String.fromCharCode(0x30a2+i)}さん @guest${i}`).join('\n');
 assert.equal(streamNames('','',description).length,15);
});
