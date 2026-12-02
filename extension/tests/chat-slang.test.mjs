import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chatSlang,chatTerminology,phraseTranslation} from '../translation-policy.mjs';
import {protectNames} from '../translation-guards.mjs';

test('Japanese chat slang gets fixed Chinese instead of literal machine translation', () => {
 for(const [source,expected] of [['草','笑死！'],['ｗｗｗ','哈哈哈'],['乙','辛苦了！'],['神回','神回！'],['てぇてぇ','好尊！'],['まじか','真的假的！'],['推しが尊い','我推好尊！'],['配信お疲れさまでした','直播辛苦了！'],['それは草','笑死！']])
  assert.equal(chatSlang(source,'ja-zh').phrase,expected,source);
 assert.equal(chatSlang('ｗｗ','ja-en').phrase,'lol');
 // Ordinary words and other directions are left to the engine.
 assert.equal(chatSlang('ちょっと待って','ja-zh').phrase,undefined);
 assert.equal(chatSlang('草','zh-ja').phrase,undefined);
 assert.equal(phraseTranslation('草を食べる','ja-zh'),undefined);
});

test('trailing laughter is split off and returned after the translation', () => {
 assert.equal(chatSlang('やばすぎて草','ja-zh').phrase,'太扯了 哈哈');
 const funny=chatSlang('おもろいｗｗ','ja-zh');
 assert.equal(funny.text,'おもろい');
 assert.equal(funny.finish('好好笑。'),'好好笑 哈哈');
 // 草 after a noun is grass, not laughter.
 assert.equal(chatSlang('庭の草','ja-zh').text,'庭の草');
});

test('streaming terms are locked in Chinese and restored after translation', () => {
 const terms=chatTerminology('赤スパありがとう、今日の配信も最高','ja-zh');
 assert.deepEqual(terms.map(term=>term.source).sort(),['赤スパ','配信']);
 const locked=protectNames('赤スパありがとう',[],chatTerminology('赤スパありがとう','ja-zh'));
 assert.equal(locked.text,'[NAME0]ありがとう');
 assert.equal(chatSlang('赤スパありがとう','ja-zh').finish(locked.restore('[NAME0] 謝謝')),'謝謝紅色SC');
});

test('streaming terms stay out of ordinary meanings and personal glossaries win', () => {
 assert.deepEqual(chatTerminology('メール配信を停止する','ja-zh'),[]);
 assert.deepEqual(chatTerminology('ボタンを推してください','ja-zh'),[]);
 assert.deepEqual(chatTerminology('推しのライブ','ja-zh'),[{source:'推し',target:'我推'}]);
 assert.deepEqual(chatTerminology('今日の配信','ja-zh',[{source:'配信',target:'實況'}]),[]);
 assert.deepEqual(chatTerminology('今日の配信','zh-ja'),[]);
 assert.equal(chatSlang('初見さん多いね','ja-zh').text,'初めての視聴者多いね');
});
