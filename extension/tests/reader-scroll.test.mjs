import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture, releaseSlots, repeated, settle} from './reader-scroll-fixture.mjs';

for (const early of [false, true]) {
  test('a queued duplicate survives removal of the first copy, return before cancellation=' + early, async () => {
    const f = await fixture();
    const {jump, page, calls, a, b} = f;
    jump(5000);
    f.removeOwner();
    if (early) jump(2300);
    await releaseSlots(f);
    jump(early ? 2300 : 5000);
    if (early) assert.equal(calls.length, 3, 'the copies are already back in range');
    else assert.equal(calls.length, 2, 'no new work outside the reading range');
    jump(2300);
    jump(5000);
    jump(2300);
    assert.equal(calls.filter(c => c.message.text === repeated).length, 1, 'one request for both returning copies');
    assert.deepEqual([page.pending, page.failed], [2, 0]);
    calls[2].reply({ok: true, text: '花園的門開著。'});
    await settle();
    for (let i = 0; i < 3; i++) { jump(5000); jump(2300); }
    assert.equal(a.output?.textContent, '花園的門開著。');
    assert.equal(b.output?.textContent, a.output.textContent);
    assert.deepEqual([calls.length, page.done, page.pending, page.failed], [3, 4, 0, 0]);
    f.receive({type: 'reader-page', action: 'restore'});
    assert.ok(!a.output && !b.output && !page.blocks.size && !f.timers.size);
  });
}

test('a recycled original cannot supply text for the remaining copies', async () => {
  const f = await fixture();
  f.jump(5000);
  f.owner.firstChild.nodeValue = 'Recycled card.';
  f.page.mutations.callback([{type: 'characterData', target: {nodeType: 3, parentElement: f.owner}, removedNodes: []}]);
  assert.ok(!f.page.blocks.has(f.owner));
  await releaseSlots(f);
  f.jump(2300);
  assert.deepEqual(f.calls.slice(2).map(call => call.message.text), [repeated]);
  f.calls[2].reply({ok: true, text: '花園'});
  await settle();
  assert.ok(!f.owner.output);
  assert.deepEqual([f.a.output?.textContent, f.b.output?.textContent, f.page.failed], ['花園', '花園', 0]);
});

for (const reason of ['disabled', 'restore', 'navigation', 'edit', 'restricted', 'hidden']) {
  test('a cancelled copy must still be eligible on return / ' + reason, async () => {
    const f = await fixture();
    f.jump(5000);
    f.removeOwner();
    await releaseSlots(f);
    if (reason === 'disabled') f.change({translationEnabled: {newValue: false}}, 'local');
    if (reason === 'restore') f.receive({type: 'reader-page', action: 'restore'});
    if (reason === 'navigation') f.env.location.href += '/next';
    if (reason === 'edit') f.a.firstChild.nodeValue = f.b.firstChild.nodeValue = 'Another page.';
    if (reason === 'restricted') f.a.private = f.b.private = true;
    if (reason === 'hidden') f.document.visibilityState = 'hidden';
    f.jump(2300);
    await settle();
    assert.equal(f.calls.length, 2);
    assert.ok(!f.a.output && !f.b.output);
    assert.equal(f.page.pending, 0);
  });
}

for (const action of ['resume', 'restore']) {
  test('a hidden return needs no further scrolling / ' + action, async () => {
    const f = await fixture();
    f.jump(5000);
    f.removeOwner();
    await releaseSlots(f);
    f.document.visibilityState = 'hidden';
    f.jump(2300);
    assert.equal(f.calls.length, 2);
    if (action === 'restore') f.receive({type: 'reader-page', action: 'restore'});
    f.document.visibilityState = 'visible';
    for (const fn of [...f.visibility]) fn();
    f.page.observer.deliver();
    assert.equal(f.visibility.size, 0);
    assert.equal(f.calls.length, action === 'restore' ? 2 : 3);
    if (action === 'resume') {
      f.calls[2].reply({ok: true, text: '花園'});
      await settle();
      assert.deepEqual([f.a.output?.textContent, f.b.output?.textContent, f.page.pending], ['花園', '花園', 0]);
    }
  });
}

for (const action of ['navigation', 'restore', 'disable']) {
  test('a late preview and reply cannot repaint a returned copy / ' + action, async () => {
    const f = await fixture();
    f.jump(5000);
    f.removeOwner();
    await releaseSlots(f);
    f.jump(2300);
    assert.equal(f.calls.length, 3);
    const {message, reply} = f.calls[2];
    assert.equal(message.type, 'reader-translate');
    assert.ok(Number.isInteger(message.previewId));
    if (action === 'navigation') f.env.location.href += '/next';
    if (action === 'restore') f.receive({type: 'reader-page', action: 'restore'});
    if (action === 'disable') f.change({extensionEnabled: {newValue: false}}, 'local');
    f.receive({type: 'reader-preview', id: message.previewId, value: '舊預覽'});
    assert.ok(!f.a.output && !f.b.output);
    reply({ok: true, text: '舊翻譯'});
    await settle();
    assert.ok(!f.a.output && !f.b.output);
    assert.deepEqual([f.calls.length, f.page.pending, f.page.failed], [3, 0, 0]);
  });
}

for (const [error, returned] of [['cancelled', false], ['cancelled', true], ['translate timed out', false]]) {
  test('a provider failure cannot rearm on scroll / ' + error + ', returned=' + returned, async () => {
    const f = await fixture();
    if (returned) { f.jump(5000); f.removeOwner(); }
    await releaseSlots(f);
    f.jump(2300);
    assert.equal(f.calls.length, 3);
    f.jump(5000);
    if (!returned) f.removeOwner();
    f.calls[2].reply({ok: false, error});
    await settle();
    f.jump(2300);
    f.jump(5000);
    f.jump(2300);
    assert.deepEqual([f.calls.length, f.page.pending, f.page.failed, f.page.error], [3, 0, 2, error]);
  });
}

test('losing a later piece never replays an already sent prefix', async () => {
  const f = await fixture(repeated.repeat(22));
  f.calls[0].reply({ok: true, text: '春天'});
  await settle();
  assert.equal(f.calls.length, 3);
  assert.ok(f.calls[2].message.text.length < repeated.length * 22);
  f.jump(5000);
  f.removeOwner();
  f.calls[1].reply({ok: true, text: '鳥兒'});
  f.calls[2].reply({ok: true, text: '花園'});
  await settle();
  f.jump(2300);
  assert.deepEqual([f.calls.length, f.page.pending, f.page.failed], [3, 0, 2]);
});
