import {test} from 'node:test';
import assert from 'node:assert/strict';
import '../reader/text-tools.js';

const {fluentProse, isTranslatable} = globalThis.VocaLumeReaderText;
test('visible web addresses keep their exact draft paths while surrounding prose is corrected', () => {
  const source = 'Across the street see https://example.org/對麵 and the kiosk.';
  assert.ok(isTranslatable(source));
  assert.equal(fluentProse('對麵是 https://example.org/對麵，請看對麵的攤位。', source, 'en-zh'),
    '對面是 https://example.org/對麵，請看對面的攤位。');
  const ja = '向かいの案内に https://example.org/對麵 と書いてある。';
  assert.equal(fluentProse('對麵的告示寫著 https://example.org/對麵。', ja, 'ja-zh'),
    '對面的告示寫著 https://example.org/對麵。');
});

test('addresses can be reordered without copying a missing source URL into the draft', () => {
  const source = 'Across the road see https://example.org/?q=對麵 and www.example.org/可以能夠查閱.';
  const draft = '見 www.example.org/可以能夠查閱 和 https://example.org/?q=對麵。';
  assert.equal(fluentProse(draft, source, 'en-zh'), draft);
  assert.equal(fluentProse('對麵有網站。', source, 'en-zh'), '對面有網站。');
  assert.equal(fluentProse('街對麵 https://example.org/map。', source, 'en-zh'), '街對面 https://example.org/map。');
  assert.equal(fluentProse('街對麵 <i1>地圖</i1>。', source, 'en-zh'), '街對麵 <i1>地圖</i1>。');
});

test('a path need not be a place name', () => {
  const source = 'Our guide to develop film is at https://example.org/開發底片.';
  const draft = '教學在 https://example.org/開發底片。';
  assert.equal(fluentProse(draft, source, 'en-zh'), draft);
  assert.equal(fluentProse('說明在 https://example.org/備用。', source, 'en-zh'), '說明在 https://example.org/備用。');
  assert.equal(fluentProse(draft, source, 'ja-en'), draft);
});
