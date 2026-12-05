import {test} from 'node:test';
import assert from 'node:assert/strict';
import {captionTerminology,chatTerminology,tidyChinese} from '../translation-policy.mjs';
import {protectNames} from '../translation-guards.mjs';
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
