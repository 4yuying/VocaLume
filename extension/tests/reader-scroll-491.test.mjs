import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, releaseSlots, repeated, settle} from './reader-scroll-fixture.mjs';

test('a public copy hidden during cancellation can return with its visible sibling', async () => {
  const f = await fixture();
  f.jump(5000);
  f.removeOwner();
  // The document stays visible. Only one offscreen card temporarily hides.
  let visible = false;
  f.a.checkVisibility = () => visible;
  await releaseSlots(f);
  f.jump(5000);
  assert.equal(f.calls.length, 2);
  visible = true;
  f.jump(2300);
  assert.deepEqual(f.calls.slice(2).map(call => call.message.text), [repeated]);
  f.calls[2].reply({ok: true, text: '花園'});
  await settle();
  assert.deepEqual([f.a.output?.textContent, f.b.output?.textContent], ['花園', '花園']);
  assert.deepEqual([f.calls.length, f.page.pending, f.page.failed], [3, 0, 0]);
});

for (const state of ['restricted', 'changed', 'disabled', 'restore', 'navigation', 'still-hidden']) {
  test('recheck a previously invisible copy on re-entry / ' + state, async () => {
    const f = await fixture();
    f.jump(5000);
    f.removeOwner();
    let visible = false;
    f.a.checkVisibility = f.b.checkVisibility = () => visible;
    await releaseSlots(f);
    f.jump(5000);
    if (state === 'restricted') f.a.private = f.b.private = true;
    if (state === 'changed') f.a.firstChild.nodeValue = f.b.firstChild.nodeValue = 'Replacement.';
    if (state === 'disabled') f.change({translationEnabled: {newValue: false}}, 'local');
    if (state === 'restore') f.receive({type: 'reader-page', action: 'restore'});
    if (state === 'navigation') f.env.location.href += '/changed';
    visible = state !== 'still-hidden';
    f.jump(2300);
    await settle();
    assert.equal(f.calls.length, 2);
    assert.ok(!f.a.output && !f.b.output);
    assert.equal(f.page.pending, 0);
  });
}
