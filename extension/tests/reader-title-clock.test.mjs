import {test} from 'node:test';
import assert from 'node:assert/strict';
import '../reader/text-tools.js';

const {fluentProse} = globalThis.VocaLumeReaderText;
test('an unchanged title is not the event clock even if the event starts within that hour', () => {
  for (const minutes of ['15', '30', '45']) {
    const source = 'The play ‘下午五點’ opens at 5:' + minutes + ' pm.';
    for (const title of ["'下午五點'", '‘下午五點’', '《下午五點》', '〈下午五點〉']) {
      const draft = title + '開演。';
      assert.equal(fluentProse(draft, source, 'en-zh'), draft);
    }
  }
});

test('a real time still gets its minutes and a complete reading stays complete', () => {
  for (const [minutes, zh] of [['15','一刻'], ['30','半'], ['45','四十五分']]) {
    const source = 'The play opens at 5:' + minutes + ' pm.';
    const full = '下午五點' + zh + '開演。';
    assert.equal(fluentProse('下午五點開演。', source, 'en-zh'), full);
    assert.equal(fluentProse(full, source, 'en-zh'), full);
  }
  assert.equal(fluentProse('牌上寫著‘下午五點’。', 'The notice says ‘Open at 5:15 pm’.', 'en-zh'), '牌上寫著‘下午五點一刻’。');
  assert.equal(fluentProse('星期二下午兩點開演。', '火曜日の午後二時半に開演します。', 'ja-zh'), '星期二下午兩點半開演。');
  assert.equal(fluentProse('上午五點開演。', 'The play opens at 5:15 pm.', 'en-zh'), '上午五點開演。');
});

test('a spoken minute is not doubled, and the count of objects is not a minute', () => {
  const source = 'The tour starts at 3:15 pm.';
  for (const value of ['下午三點過十五。', '行程於下午三點過十五', '下午三點過十五，請報到。']) {
    assert.equal(fluentProse(value, source, 'en-zh'), value);
  }
  assert.equal(fluentProse('下午三點過十五個閘門。', 'We cross the gates at 3:15 pm.', 'en-zh'), '下午三點一刻過十五個閘門。');
});

test('an event clock does not supply minutes inside a longer verbatim title', () => {
  const source = 'The novel ‘早上八點的窗口’ launches at 8:45 am.';
  for (const title of ["'早上八點的窗口'", '‘早上八點的窗口’', '《早上八點的窗口》', '〈早上八點的窗口〉']) {
    const draft = title + '發表。';
    assert.equal(fluentProse(draft, source, 'en-zh'), draft);
  }
  assert.equal(fluentProse('《窗口》早上八點發表。', 'The novel ‘窗口’ launches at 8:45 am.', 'en-zh'), '《窗口》早上八點四十五分發表。');
  assert.equal(fluentProse('告示寫著‘早上八點出發’。', 'The sign says ‘Leave at 8:45 am’.', 'en-zh'), '告示寫著‘早上八點四十五分出發’。');
});
