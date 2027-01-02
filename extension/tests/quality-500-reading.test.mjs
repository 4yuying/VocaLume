import {test} from 'node:test';
import assert from 'node:assert/strict';
import '../reader/text-tools.js';

const {directionFor, detectLanguage, fluentProse} = globalThis.VocaLumeReaderText;

test('ambiguous clock boundaries and competing time expressions stay untouched', () => {
  for (const [source,text,lang='en-zh'] of [
    ['At 8:30 in the morning the bells ring.', '上午八點鐘聲響徹中庭。'],
    ['At 9:15 the clock shop opens.', '上午九點鐘錶店開門。'],
    ['At 9:30 the clock is reset.', '上午九點鐘被撥回。'],
    ['At 9:30 we leave the hall.', '上午九點 三十出發。'],
    ['At 9:30 we meet.', '上午九點３０集合。'],
    ['At 9:30 we meet.', '上午九點 一刻集合。'],
    ['At 9:30 we meet.', '上午九點 多才集合。'],
    ['At 7:30 the percentage is announced.', '十分之七，上午七點公布。'],
    ['The train leaves at 8:30 a.m., but boarding closes thirty mins before departure.','上午八點就停止登車。'],
    ['Please check in thirty mins before departure at 8:30 a.m.','上午八點報到。'],
    ['Before the show at half past ten the gates will open.','上午十點開門。'],
    ['Arrive at 10:30 am.', '列車在上午十時卅停靠。'],
    ['The class begins at half past five or noon.', '下午五點上課。'],
    ['The call lasts from half past five to 7.', '下午五點來電。'],
    ['The clock read 9:30.', '上午九點鐘錶。'],
    ['The slot runs at 9:30–noon.', '上午九點。'],
    ['The guide left at 7:30 in a different time zone.', '當地時間是上午七點。'],
    ['By 2:45 PM the bell will ring.', '上午兩點鐘聲將響起。'],
    ['They load the clip at 2:30.', '影片在下午兩點播放。'],
    ['We danced at half past four in the morning.', '下午四點跳舞。'],
    ['The talk starts at 2:30 pm.', '講座在下午兩點鐘開始。'],
    ['At 1:30 odds, there is no interest this morning.','若賠率是一比三十，今天上午一點興趣都沒有。'],
    ['午後七時半額セール開始。','下午七點開始五折優惠。','ja-zh'],
    ['七時半に会います。','上午七點鐘聲響起。','ja-zh'],
    ['向こうの七時半、こちらの正午です。','上午七點。','ja-zh']
  ]) assert.equal(fluentProse(text,source,lang),text,source+' → '+text);
});

test('recover a lost minute only at the same explicit scheduled hour', () => {
  const hours = ['one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve'];
  const han = ['一','二','三','四','五','六','七','八','九','十','十一','十二'];
  for (const [i, word] of hours.entries()) {
    const n = han[i];
    for (const [direction,source,next] of [
      ['en-zh','The dance starts at half past ' + word + '.','半'],
      ['en-zh','The last round begins at a quarter past ' + word + '.','一刻'],
      ['ja-zh',n + '時半に練習を始めます。','半'],
      ['ja-zh',(i+1) + '時45分に練習を始めます。','四十五分']
    ]) {
      const expected = '練習於上午' + n + '點' + next + '開始。';
      assert.equal(fluentProse('練習於上午' + n + '點開始。', source, direction),expected);
      assert.equal(fluentProse(expected, source, direction),expected);
    }
  }
  assert.equal(fluentProse('講座在下午兩點鐘。','The talk starts at 2:30 pm.', 'en-zh'),'講座在下午兩點半。');
  assert.equal(fluentProse('排班從早上七點開始。','朝７時１５分からのシフトです。','ja-zh'),'排班從早上七點一刻開始。');
});

test('never move an hour or estimate minutes for multiple or ambiguous readings', () => {
  const en='The drill starts at half past six.', out='演習於上午六點開始。';
  for(const [src,draft,lang='en-zh'] of [
    [en, '上午七點開始。'],[en,'上午六點過後再過半個鐘頭開始。'],
    [en,'上午六點十五分開始。'],[en,'六點五分。'],[en,'六點心意。'],[en,'上午六時三刻開始。'],
    [en,'從上午六點到上午七點。'],[en,'早上六點左右。'],[en,'上午六點多。'],
    [en,'上午 6:30 開始。'],[en,'上午六時，晚上 7:00 再次舉辦。'],
    ['We use half past six and half past seven.',out],['Maybe at half past six or nine.',out],
    ['The drill starts at six or half past six.',out],['From six until half past six.',out],
    ['At half past six in the evening.',out],['The lights go on at 6:30 pm.',out],
    ['It runs for half an hour past six.',out],['The ratio is 6:30.',out],
    ['From 6:30 to noon.',out], ['The recording reached 6:30:28.',out],
    ['We met at half past six.','「上午六點」。'],['At half past six, the spot price was 6.2.',out],
    ['午後六時半に着く。',out,'ja-zh'],['六時から六時半まで。',out,'ja-zh'],
    ['十六時半発。',out,'ja-zh'],['六時半になった。','六個小時左右。','ja-zh'],
    ['六時半の打ち合わせ。','時鐘顯示上午六點半。','ja-zh'],
    ['六時半の見積もり。',out,'ja-en'],['six thirty',out,'en-zh'],
    ['One half past six.',out], ['She listed six points.',out]
  ]) assert.equal(fluentProse(draft,src,lang),draft,src+' → '+draft);
});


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
