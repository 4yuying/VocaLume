import {test} from 'node:test';
import assert from 'node:assert/strict';
import '../reader/text-tools.js';

test('preserve a single verbatim Han book title without touching a translated title', () => {
  const polish = globalThis.VocaLumeReaderText.fluentProse;
  assert.equal(polish('街對麵有《對麵》。', 'Across the street is 《對麵》.', 'en-zh'), '街對面有《對麵》。');
  assert.equal(polish('文章叫〈開發底片〉。', 'The guide to develop film is called 〈開發底片〉.', 'en-zh'), '文章叫〈開發底片〉。');
  assert.equal(polish('書叫《對麵》。', 'The book is called 《Opposite》.', 'en-zh'), '書叫《對面》。');
  assert.equal(polish('書叫《對麵》。', 'Across the road is 《未完成》.', 'en-zh'), '書叫《對面》。');
  assert.equal(polish('名稱是‘對麵’，書叫《春分》。', 'Across the road is ‘對麵’ with 《春分》.', 'en-zh'), '名稱是‘對麵’，書叫《春分》。');
});
