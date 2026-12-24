import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateTranslation} from '../translation-policy.mjs';

test('a short literal Japanese headword survives only in complete Chinese definitions',()=>{
 for(const [source,answer] of [
  ['「だれ」は人を尋ねる疑問詞です。','「だれ」是用來詢問人物的疑問詞。'],
  ['『パソコン』とは外来語の略語である。','『パソコン』是外來語的縮略語。'],
  ['「しとしと」は雨の様子を表す擬態語だ。','「しとしと」是形容雨勢的擬態詞。'],
  ['「大きい」というのは形容詞です。','「大きい」是形容詞。']
 ])assert.equal(validateTranslation(answer,'ja-zh',source),answer);
});
test('quoted narrative, missing or changed terms, extra kana, masks and partial definitions stay rejected',()=>{
 const src='「ゆっくり」は速度を表す副詞です。', valid='「ゆっくり」是表示速度的副詞。';
 assert.equal(validateTranslation(valid,'ja-zh',src),valid);
 for(const output of [
  src,valid+'�','「ゆっくり」','「ゆっくり」是','「ゆっくり」是表示速度的副詞…',valid.slice(0,-1),
  '「ゆっくり」は表示速度的副詞。','「ゆっくり」是表示速度の副詞。','「ゆっくり」是副詞。まだ',
  '「とても」是表示速度的副詞。','ゆっくり是表示速度的副詞。','「ゆっくり」是「ゆっくり」副詞。',
  '「ゆっくり」是[NAME0]副詞。','「ゆっくり」是副詞です。','「ゆっくり」是個人。','「ゆっくり」是用法…',
  '「ゆっくり」是說明用的 TERM_1 詞。','「ゆっくり」是[TERM0]的詞。','「ゆっくり」是表示速度的副詞。<think>'
 ])assert.throws(()=>validateTranslation(output,'ja-zh',src),{name:'TranslationValidationError'},output);
 for(const source of ['「ゆっくり」と言った。','彼は「ゆっくり」と答えた。','「ゆっくり」は合言葉だった。','「ゆっくり」は副詞です。次へ。','「とても」は副詞です。','『ゆっくり」は副詞です。','「ゆっくり」',''])
  assert.throws(()=>validateTranslation(valid,'ja-zh',source));
 assert.throws(()=>validateTranslation(valid,'ja-zh',src,[],true));
 assert.throws(()=>validateTranslation(valid,'ja-zh',src,[{source:'速度',target:'速度'}]));
 assert.throws(()=>validateTranslation('「あいうえおかきくけ」是表示順序的詞。','ja-zh','「あいうえおかきくけ」は順番を表す言葉です。'));
 assert.throws(()=>validateTranslation('「だれ」是表示人物的詞。','ja-zh','「だれ」は名詞です。彼は「待て」と言った。'));
 assert.equal(validateTranslation('「誰」是用來詢問人物的疑問詞。','ja-zh','「だれ」は疑問詞です。'),'「誰」是用來詢問人物的疑問詞。');
});

test('both quote styles must be complete pairs around the exact same word in a definition',()=>{
 const src='『そろそろ』は副詞です。', answer='「そろそろ」是表示時間的副詞。';
 assert.equal(validateTranslation(answer,'ja-zh',src),answer);
 const other='『ゆっくり』は副詞です。', value='「ゆっくり」是表示速度的副詞。';
 assert.equal(validateTranslation(value,'ja-zh',other),value);
 const reverse='『だれ』是疑問詞。';
 assert.equal(validateTranslation(reverse,'ja-zh','「だれ」は疑問詞です。'),reverse);
 for(const changed of ['「ろそろそ」','『そろ』','「そろそろ』','『そろそろ」','「そろそろ','そろそろ」','「『そろそろ』」','「そろそろ」「そろそろ」','"そろそろ"'])
  assert.throws(()=>validateTranslation(changed+'是表示時間的副詞。','ja-zh',src));
 for(const changed of ['「そろそろ』は副詞です。','『そろそろは副詞です。','『「そろそろ」』は副詞です。','『そろそろ』と声をかけた。','『そろそろ』は副詞'])
  assert.throws(()=>validateTranslation(answer,'ja-zh',changed));
 for(const changed of ['「そろそろ」是表示時間的副詞…','「そろそろ」是副詞です。','「そろそろ」是副詞','「そろそろ」は副詞です。'])
  assert.throws(()=>validateTranslation(changed,'ja-zh',src));
});
