import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PageMemory} from '../page-memory.mjs';
import {TranslationMemo} from '../translation-policy.mjs';

function deferred() {
  let release;
  const promise = new Promise(resolve => { release = resolve; });
  return {promise, release};
}
const owner = async () => 'current';
const memory = () => new PageMemory(undefined, () => {});

test('clearing while session storage is opening cannot resurrect an old paragraph', async () => {
  const gate = deferred();
  const pages = new PageMemory({get: () => gate.promise}, () => {});
  const pending = pages.find('p', owner);
  pages.clear();
  gate.release({pageMemory: {owner: 'current', texts: [['p', 'old']]}});
  assert.equal(await pending, undefined);
  assert.equal(await pages.find('p', owner), undefined);
});

test('an old result waiting for the translator identity cannot acquire the new identity', async () => {
  const pages = memory(), gate = deferred(), entered = deferred();
  const delayed = pages.keep('p', 'old', () => { entered.release(); return gate.promise; });
  await entered.promise;
  pages.clear();
  await Promise.all([pages.keep('p', 'new', owner), pages.keep('q', 'other', owner)]);
  gate.release('current');
  await delayed;
  assert.equal(await pages.find('p', owner), 'new');
  assert.equal(await pages.find('q', owner), 'other');
});

test('a late lookup cannot clear the next glossary generation', async () => {
  const pages = memory(), gate = deferred(), entered = deferred();
  await pages.keep('p', 'old', async () => 'previous');
  const lookup = pages.find('p', () => { entered.release(); return gate.promise; });
  await entered.promise;
  pages.clear();
  await pages.keep('p', 'new', owner);
  gate.release('previous');
  assert.equal(await lookup, undefined);
  assert.equal(await pages.find('p', owner), 'new');
});

test('two tabs share only simultaneous reviews of the same key', async () => {
  const memo = new TranslationMemo();
  let calls = 0;
  memo.reviewable('a', async () => { calls++; return 'A'; });
  memo.reviewable('b', async () => 'B');
  assert.deepEqual(await Promise.all([memo.review('a'), memo.review('a'), memo.review('b')]), ['A','A','B']);
  assert.equal(calls, 1);
});

test('a replaced review cannot overwrite the new cache entry', async () => {
  const memo = new TranslationMemo(), gate = deferred();
  await memo.run('p', async () => 'current');
  memo.reviewable('p', () => gate.promise);
  const pending = memo.review('p');
  await Promise.resolve();
  memo.reviewable('p', async () => '');
  gate.release('obsolete');
  assert.equal(await pending, '');
  assert.equal(await memo.run('p', async () => assert.fail('unexpected cache miss')), 'current');
});

test('a rejected review never prevents a later retry', async () => {
  const memo = new TranslationMemo();
  let first = true;
  memo.reviewable('p', async () => {
    if (first) { first = false; throw new Error('busy'); }
    return 'done';
  });
  await assert.rejects(memo.review('p'), /busy/);
  assert.equal(await memo.review('p'), 'done');
});

test('only the current review can persist a correction, once for all readers', async () => {
  const memo = new TranslationMemo(1), late = deferred(), saved = [];
  await memo.run('p', () => 'first');
  memo.reviewable('p', () => late.promise, value => saved.push(value));
  const old = memo.review('p');
  await Promise.resolve();
  await memo.run('q', () => 'other');
  await memo.run('p', () => 'new');
  late.release('obsolete');
  assert.equal(await old, '');
  assert.deepEqual(saved, []);
  assert.equal(await memo.run('p', () => assert.fail()), 'new');
  memo.reviewable('p', () => 'better', value => saved.push(value));
  assert.deepEqual(await Promise.all([memo.review('p'),memo.review('p')]), ['better','better']);
  assert.deepEqual(saved, ['better']);
});
