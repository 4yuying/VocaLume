import {test} from 'node:test';
import assert from 'node:assert/strict';
import '../reader/text-tools.js';

const polish = globalThis.VocaLumeReaderText.fluentProse;

test('article polish leaves a matching Han title intact and still repairs the surrounding prose', () => {
  const source = "The café across the street is called ‘對麵’.";
  assert.equal(polish("‘對麵’在街的對麵。", source, 'en-zh'), "‘對麵’在街的對面。");
  assert.equal(polish("店名為'對麵'。", source, 'en-zh'), "店名為'對麵'。");
  assert.equal(polish("小店叫'對麵'。", "Across the road is a shop called '對麵'.", 'en-zh'), "小店叫'對麵'。");
  assert.equal(polish('店名為‘對麵’。', '向かいの店名は‘對麵’です。', 'ja-zh'), '店名為‘對麵’。');
  assert.equal(polish('招牌寫著‘對麵’，仍然仍然保留。', source, 'en-zh'), '招牌寫著‘對麵’，仍然保留。');
});

test('an ordinary action can also be a literal title', () => {
  assert.equal(polish('標題是‘開發底片’。', 'The article on how to develop film is titled ‘開發底片’.', 'en-zh'), '標題是‘開發底片’。');
  assert.equal(polish('文章‘春風’教人開發底片。', 'The article ‘春風’ shows how to develop film.', 'en-zh'), '文章‘春風’教人沖洗底片。');
  assert.equal(polish('他們在‘松亭’設定了長椅。', 'They install benches at ‘松亭’.', 'en-zh'), '他們在‘松亭’設置了長椅。');
  assert.equal(polish('系統裡‘松亭’設定了長椅。', 'The system settings show ‘松亭’.', 'en-zh'), '系統裡‘松亭’設定了長椅。');
});

test('an apostrophe, an unverified span or a label does not suppress normal typo repair', () => {
  for (const source of [
    "We don't know what's across the road.", 'She can’t see across the road.',
    'Across the road is ‘東禾’.', "Across the road is ‘對麵'.", 'Across the road is ‘對麵.',
    'Across the road is item 4, ‘對麵’.', "const title='對麵'; // across the road."
  ]) assert.equal(polish('對麵寫著‘對麵’。', source, 'en-zh'), '對面寫著‘對面’。', source);
  assert.equal(polish('叫‘對麵Lab’。', 'Across the street is ‘對麵Lab’.', 'en-zh'), '叫‘對面Lab’。');
  assert.equal(polish('寫著‘對麵。', 'Across the road is ‘對麵’.', 'en-zh'), '寫著‘對面。');
  assert.equal(polish('對麵。', 'Across the road.', 'en-ja'), '對麵。');
});
