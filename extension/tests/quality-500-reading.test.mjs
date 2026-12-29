import {test} from 'node:test';
import assert from 'node:assert/strict';
import '../reader/text-tools.js';

const {directionFor, detectLanguage, fluentProse} = globalThis.VocaLumeReaderText;

test('shared separators do not turn Chinese names or punctuation into Japanese', () => {
  assert.equal(directionFor('安娜・林', 'zh', 'zh-TW'), '');
  assert.equal(directionFor('安娜・林', 'en'), 'zh-en');
  assert.equal(detectLanguage('・･ー'), '');
  assert.equal(detectLanguage('東京・京都', 'ja'), 'ja');
  assert.equal(directionFor('ｶﾀ･ｶﾀ', 'zh'), 'ja-zh');
  assert.equal(directionFor('서울・부산', 'zh'), 'ko-zh');
  assert.equal(directionFor('North・South', 'zh'), 'en-zh');
});

test('prose cleanup leaves deliberate repetition and other directions alone', () => {
  const text = '咚咚，仍然仍然在響。';
  assert.equal(fluentProse(text, 'ドンドンと鳴る。', 'ja-zh'), text);
  assert.equal(fluentProse(text, 'Bang bang, it still rings.', 'en-zh'), text);
  assert.equal(fluentProse(text, '쿵쿵 울린다.', 'ko-zh'), text);
  assert.equal(fluentProse('仍然仍然在響。', 'It still rings.', 'en-zh'), '仍然在響。');
});

const {isTranslatable, matchingTerms, parseGlossary, readingTerms} = globalThis.VocaLumeReaderText;
for (const [label, source, lang, target, expected, value] of [
  ['English', 'No, no! B7', 'en', 'ja', 'en-ja', 'いや、いや！B7'],
  ['Japanese', '入場禁止', 'ja', 'ko', 'ja-ko', '입장 금지'],
  ['Korean', '쿵쿵! 안 돼!', 'ko', 'en', 'ko-en', 'Bang bang! No!'],
  ['Simplified Chinese', '不准进门！', 'zh-CN', 'ko', 'zh-ko', '들어오지 마!'],
  ['Traditional Chinese', '別進門！', 'zh-TW', 'en', 'zh-en', 'Do not enter!'],
  ['Cantonese', '唔好入嚟呀！', 'yue-HK', 'ja', 'zh-ja', '入らないで！']
]) {
  test(label + ' short text routes once and skips Chinese prose cleanup', () => {
    assert.equal(isTranslatable(source), true);
    assert.equal(directionFor(source, target, lang), expected);
    assert.equal(directionFor(source, expected.split('-')[0], lang), '');
    assert.equal(fluentProse(value, source, expected), value);
    assert.equal(fluentProse('仍然仍然在響。', source, expected), '仍然仍然在響。');
    assert.deepEqual(readingTerms(source, expected, '空港 airport 図書館'), []);
  });
}

test('explicit glossary choices take precedence over contextual hints', () => {
  const {terms} = parseGlossary('gate → 閘口\ngate B7 → B7 閘口\n返却期限 → 交還日期\n唔好 → 不要\n쿵쿵 → 咚咚');
  for (const [source, direction, context, automatic] of [
    ['Use gate B7.', 'en-zh', 'At the airport.', '登機門'],
    ['返却期限を確認。', 'ja-zh', '図書館', '還書期限']
  ]) {
    const user = matchingTerms(source, terms);
    assert.equal(user.length > 0, true);
    assert.equal(readingTerms(source, direction, context, user), user);
    assert.equal(readingTerms(source, direction, context, [])[0].target, automatic);
  }
  assert.deepEqual(matchingTerms('Use gate B7.', terms).map(t => t.target), ['B7 閘口', '閘口']);
  assert.deepEqual(matchingTerms('唔好！', terms), [{source:'唔好', target:'不要'}]);
  assert.deepEqual(matchingTerms('쿵쿵!', terms), [{source:'쿵쿵', target:'咚咚'}]);
  assert.deepEqual(matchingTerms('門を閉めて。', terms), []);
});
