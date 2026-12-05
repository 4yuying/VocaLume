import {test} from 'node:test';
import assert from 'node:assert/strict';
import {captionTerminology,chatSlang,chatTerminology,phraseTranslation,polishChinese,tidyChinese} from '../translation-policy.mjs';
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

test('the thanks moves in front of a locked term and nowhere else', () => {
 // Arrange: a clause or an adverb before 謝謝 is not the thing being thanked.
 const cases=[
  ['赤スパありがとうございます','紅色SC謝謝',['紅色SC'],'謝謝紅色SC'],
  ['スパチャと赤スパありがとう','SC和紅色SC謝謝！',['SC','紅色SC'],'謝謝SC和紅色SC！'],
  ['同説が1万人を超えました ありがとう','同一意見已超過一萬人。謝謝。',[],'同一意見已超過一萬人。謝謝。'],
  ['同接が1万人を超えましたありがとう','同時觀看人數已超過一萬，謝謝',['同時觀看人數'],'同時觀看人數已超過一萬，謝謝'],
  ['本当にありがとう','真的很感謝',[],'真的很感謝']
 ];
 // Act
 const results=cases.map(([source,value,targets])=>tidyChinese(source,value,targets));
 // Assert
 assert.deepEqual(results,cases.map(([,,,expected])=>expected));
});

test('a locked term loses a repeated last word but a whole repeated term stays', () => {
 // Act
 const repeatedTail=tidyChinese('同接が1万人を超えました','同時觀看人數人數已超過一萬',['同時觀看人數']);
 const repeatedTerm=tidyChinese('てぇてぇてぇてぇ','好尊好尊',['好尊']);
 // Assert
 assert.equal(repeatedTail,'同時觀看人數已超過一萬');
 assert.equal(repeatedTerm,'好尊好尊');
});

test('without a term list the tidy step looks up the chat terms itself', () => {
 // Act
 const result=tidyChinese('スパチャありがとう','SC 謝謝');
 // Assert
 assert.equal(result,'謝謝SC');
});

test('the longest term wins across chat and game vocabulary', () => {
 // Act
 const archive=chatTerminology('配信アーカイブを見てね','ja-zh');
 const clip=chatTerminology('切り抜き動画を作ってくれてありがとう','ja-zh');
 // Assert
 assert.deepEqual(archive,[{source:'配信アーカイブ',target:'直播存檔'}]);
 assert.deepEqual(clip,[{source:'切り抜き動画',target:'精華剪輯影片'}]);
});

test('私の推し is locked as one term so it is not said as 我的我推', () => {
 // Arrange
 const source='私の推しは歌が上手い';
 // Act
 const locked=protectNames(source,[],chatTerminology(source,'ja-zh'));
 // Assert
 assert.equal(locked.text,'[NAME0]は歌が上手い');
 assert.equal(locked.restore('[NAME0]唱歌很好聽'),'我推唱歌很好聽');
});

test('captions leave a bare 配信 to the livestream wording and lock the other terms', () => {
 // Act
 const release=captionTerminology('新曲を配信します','ja-zh');
 const stream=captionTerminology('歌枠の配信で赤スパありがとう','ja-zh');
 // Assert
 assert.deepEqual(release,[]);
 assert.deepEqual(stream.map(term=>term.source).sort(),['歌枠','赤スパ']);
});

test('PLaMo 3 wordings of 推し, 切り抜き and 神回 become the livestream terms', () => {
 // Arrange
 const cases = [
  ['私の推しは歌がとても上手いんです', '我的推的歌很好聽', '我推的歌很好聽'],
  ['推しが卒業しちゃってずっと泣いてた', '我的推已經畢業了，一直哭著', '我推已經畢業了，一直哭著'],
  ['切り抜き作ってもいいですか？', '可以製作剪報嗎？', '可以製作精華剪輯嗎？'],
  ['切り抜き見てから来ました', '看了裁剪片後才來的', '看了精華剪輯後才來的'],
  ['昨日の配信は神回だったよね', '昨天的直播真是神集數呢', '昨天的直播真是神回呢'],
 ];

 // Act
 const results = cases.map(([source, output]) => polishChinese(source, output));

 // Assert
 assert.deepEqual(results, cases.map(([, , expected]) => expected));
});

test('the term fixes leave other meanings alone', () => {
 // Arrange
 const cases = [
  ['新聞の切り抜きを集めています', '我在收集剪報'],
  ['推しの意見を推測する', '推測我的推測'],
  ['推してください', '請推我的推薦'],
  ['このアニメの最終回が好き', '我喜歡這部動畫的神集數'],
 ];

 // Act
 const results = cases.map(([source, output]) => polishChinese(source, output));

 // Assert
 assert.deepEqual(results, cases.map(([, output]) => output));
});
