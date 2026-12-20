import { test } from 'node:test';
import assert from 'node:assert/strict';
import { protectNames } from '../translation-guards.mjs';
test('preserves names before unpunctuated questions and requests', () => {
  for (const name of ['はゆさん','ゆきちゃん','たろうくん']) {
    for (const follow of ['どこ行った？','今どこ？','何してる？','助けて','来て','大丈夫？','お願い']) {
      const item = protectNames(name + follow);
      assert.equal(item.text, '[NAME0]' + follow);
      assert.equal(item.restore('[NAME0]，請回答'),name + '，請回答');
    }
  }
});
test('respects explicit preferences and common nouns', () => {
  for (const name of ['みなさん','お客さん']) assert.equal(protectNames(name+'大丈夫ですか').entries.length,0);
  assert.equal(protectNames('はゆさんどこ？',[{source:'はゆ',target:'小羽'}]).restore('[NAME0]在哪裡？'),'小羽さん在哪裡？');
});
test('keeps nicknames before spoken greetings but not ordinary forms of address', () => {
  for (const next of ['こんにちは','こんちゃ','こんばんは','おはよう','おかえり','いらっしゃい','ありがとう']) {
    const item = protectNames('お、はやさん' + next + '。');
    assert.equal(item.text, 'お、[NAME0]' + next + '。');
    assert.equal(item.restore('[NAME0]，你好！'), 'はやさん，你好！');
  }
  for (const noun of ['みなさん','みんなさん','おかあさん','おきゃくさん','しょけんさん']) {
    assert.equal(protectNames(noun+'こんにちは').entries.length,0);
  }
});
