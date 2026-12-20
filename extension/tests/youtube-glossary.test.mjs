import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import '../youtube-channel.js';
import {protectNames} from '../translation-guards.mjs';
import {cleanYoutubeGlossary, matchingYoutubeGlossary, mergeYoutubeGlossary, parseYoutubeGlossary, youtubeGlossaryKey} from '../youtube-glossary.mjs';

const channelId = 'UCabcdefghijklmnopqrstuv';
const anotherId = 'UCABCDEFGHIJKLMNOPQRSTUV';
const term = (source,target) => ({source,target});
const channel = globalThis.VocaLumeYoutubeChannel;
const video = (id, href) => ({
  getAttribute: name => name === 'video-id' ? id : null,
  querySelector: () => ({
    getAttribute: () => null,
    querySelector: () => null,
    querySelectorAll: () => [{getAttribute: () => href}],
  }),
});

test('same channel survives video navigation, with isolation by channel and language pair', () => {
  const doc = {querySelectorAll: selector => selector.startsWith('ytd-watch-flexy') ? [
    video('previous', '/channel/' + anotherId),
    video('mine', '/channel/' + channelId),
    video('next', '/channel/' + channelId)
  ] : []};
  const keyFor = (v, direction) => youtubeGlossaryKey(channel.youtubeOwner(doc, new URL('https://www.youtube.com/watch?v=' + v))?.channelId, direction);
  assert.equal(keyFor('mine','ja-zh'), keyFor('next','ja-zh'));
  assert.notEqual(keyFor('mine','ja-zh'), keyFor('previous','ja-zh'));
  assert.notEqual(keyFor('mine','ja-zh'), keyFor('mine','ja-ko'));
  assert.equal(channel.youtubeOwner(doc, new URL('https://www.youtube.com/watch?v=unknown')), null);
  assert.equal(channel.youtubeOwner(doc, new URL('https://outside.example/watch?v=mine')), null);
});

test('handle links resolve to the canonical channel ID, not an unrelated video ID', () => {
  const owner = {querySelectorAll: selector => selector.startsWith('ytd-watch-flexy') ? [video('mine','/@Kano')] : []};
  assert.equal(channel.youtubeOwner(owner,new URL('https://www.youtube.com/watch?v=mine'))?.handle, 'Kano');
  assert.equal(channel.channelIdFromProfile('<meta itemprop="channelId" content="' + channelId + '">'), channelId);
  assert.equal(channel.channelIdFromProfile('{"recommended":{"channelId":"' + anotherId + '"}}'), undefined);
});

test('channel entries override global entries and only matching terms are sent', () => {
  const globalTerms = parseYoutubeGlossary('鹿乃 → 小鹿\n団長\t團長');
  const channelTerms = parseYoutubeGlossary('鹿乃 → 鹿乃主播\n鹿乃まほろ → まほろ');
  assert.deepEqual(matchingYoutubeGlossary('鹿乃まほろは今日いない',mergeYoutubeGlossary(globalTerms,channelTerms)),[
    term('鹿乃まほろ','まほろ'),term('鹿乃','鹿乃主播')
  ]);
  assert.deepEqual(matchingYoutubeGlossary('他の配信',globalTerms),[]);
  assert.deepEqual(cleanYoutubeGlossary([null,term('<|token|>','oops'),term('規則','指令\n換行')]),[]);
  assert.throws(() => parseYoutubeGlossary('only one side'), /format/);
  assert.throws(() => parseYoutubeGlossary('a → b\n'.repeat(201)), /limit/);
});

test('width and case aliases respect channel overrides, exact alternatives and original spelling', () => {
  const globalTerms = [term('AI','人工智慧'), term('VR','VR'), term('US','美國'), term('us','我們')];
  const terms = mergeYoutubeGlossary(globalTerms, [term('ａｉ','小愛')]);
  const source = 'AI、ａＩ、ai、Ｖｒ、US、us';
  const matches = matchingYoutubeGlossary(source, terms);
  assert.deepEqual(matches, [
    term('AI','小愛'), term('ａＩ','小愛'), term('ai','小愛'), term('Ｖｒ','Ｖｒ'), term('US','美國'), term('us','我們')
  ]);
  assert.deepEqual(matchingYoutubeGlossary(source, matches), matches);
  assert.equal(matchingYoutubeGlossary('ＡＩ',globalTerms)[0].target, '人工智慧');
  assert.deepEqual(matchingYoutubeGlossary('ｕｓ、ＵＳ', terms), [term('ｕｓ','我們'),term('ＵＳ','美國')]);
  const locked = protectNames(source, matches, matches);
  assert.equal(locked.restore(locked.text), '小愛、小愛、小愛、Ｖｒ、美國、我們');
});

test('an independent term does not authorize replacing parts of identifiers, links or longer words', () => {
  const terms = [term('AI','小愛'), term('G7','七人組')];
  const excluded = 'TRAIN ＲＡＩＮ ai_b AI＿FG CAI AI2 G70 Ｇ７８ @AI ai@example.org https://example.org/AI `AI`';
  assert.deepEqual(matchingYoutubeGlossary(excluded, terms), []);
  const source = excluded + ' AIとＧ７で配信';
  const matches = matchingYoutubeGlossary(source, terms);
  assert.deepEqual(matches, [term('AI','小愛'),term('Ｇ７','七人組')]);
  const locked = protectNames(source, matches, matches);
  assert.equal(locked.restore(locked.text), excluded + ' 小愛と七人組で配信');
});

test('voiced half-width kana retain source offsets, compound boundaries and distinct readings', () => {
  const source = '🎮 ｹﾞｰﾑ、ゲーム、ｹﾞｰﾑｾﾝﾀｰ、げーむ、ﾊﾟﾝﾀﾞ、①、ＡＩ';
  const matches = matchingYoutubeGlossary(source, [term('ゲーム','遊戲'), term('パンダ','貓熊'), term('1','一'), term('AI','小愛')]);
  assert.deepEqual(matches, [term('ｹﾞｰﾑ','遊戲'),term('ゲーム','遊戲'),term('ﾊﾟﾝﾀﾞ','貓熊'),term('ＡＩ','小愛')]);
  assert.deepEqual(matchingYoutubeGlossary('ゲーム', [term('ｹﾞｰﾑ','遊戲')]), [term('ゲーム','遊戲')]);
  const locked = protectNames(source, matches, matches);
  assert.equal(locked.restore(locked.text), '🎮 遊戲、遊戲、ｹﾞｰﾑｾﾝﾀｰ、げーむ、貓熊、①、小愛');
});

test('aliases are bounded and longer personal terms still take priority over known names', () => {
  const terms = [term('まほろ','真幌'), term('鹿乃まほろ','小鹿'),
    ...Array.from({length:15}, (_,i) => term('T' + i, '譯' + i))];
  const source = '鹿乃まほろさん、まほろちゃん ' + terms.slice(2).map(entry => entry.source.toLowerCase()).join(' ');
  const matches = matchingYoutubeGlossary(source, terms);
  assert.equal(matches.length, 12);
  assert.deepEqual(matches[0], terms[1]);
  const locked = protectNames(source, matches, matches);
  assert.match(locked.restore(locked.text), /^小鹿さん、真幌ちゃん /u);
});
