import {test} from 'node:test';
import assert from 'node:assert/strict';
import {editorialName} from '../reader-background.mjs';

test('formal biographies and appointments can show the original Han name without assigning gender',()=>{
 for(const [src,zh,value] of [
  ['安西さん（大学教授）は調査結果を公表した。','安西さん（大學教授）公布了調查結果。','安西（大學教授）公布了調查結果。'],
  ['大河内さん（４３歳）が首席で合格した。','大河内さん 以第一名通過。','大河内以第一名通過。'],
  ['高瀬さんが議長に選出された。','高瀬さん 當選議長。','高瀬當選議長。'],
  ['黒川さんは新たに理事長に就任した。','黑川さん上任了。','黑川さん上任了。']
 ]) {
  assert.equal(editorialName(src,'ja-zh',true,[])(zh),value);
  for(const args of [['ja-en',true,[]],['ja-zh',false,[]],['ja-zh',true,[{source:src,target:zh}]]])
   assert.equal(editorialName(src,...args)(zh),zh);
 }
});
test('preserve roles, ordinary words, creator contexts, ambiguous names and repetition',()=>{
 for(const src of [
  '村野さんが訪問しました。','工藤さん（市民）が帰りました。','古川さん（ニックネーム）は元気です。',
  '八百屋さん（４２歳）は移転した。','店員さんが議長に選出された。','職人さん（３５歳）は出展した。',
  '農家さん（５２歳）は出荷した。','大工さんが市長に就任した。','皆さんが集まった。','ご近所さんが来た。',
  '藤沢さんが議長に選出されたゲームです。','動画で西川さん（講師）は笑った。','千葉さん（弁護士）は配信中だ。',
  '小松さんが市長に就任し、林田さんが辞めた。','平野さんが委員長に就任したと投稿した。'
 ])assert.equal(editorialName(src,'ja-zh',true,[])(src),src);
 for(const s of ['人人都會慢慢學。','線上上課。','黑田さん的話。','鈴原さん和鈴原さん。'])
  assert.equal(editorialName('鈴原さんが会長に就任した。','ja-zh',true,[])(s),s);
});
