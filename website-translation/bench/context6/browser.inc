
test('single Japanese fallback drops context and grouping while preserving the page spelling scope',async()=>{
 const h=harness(),run='50ab8743-4455-4355-8112-cec3feeda950:6';
 const p=h.localTranslation('庭園の様子がよく見えます。','ja-zh',60000,[],false,false,undefined,run,'前の段落には別の話があった。');
 await flush();
 assert.equal(h.calls[0].m.pageRun,run);
 assert.equal(h.calls[0].m.pageRetryRun,undefined);
 h.calls[0].reject(new Error('PAGE_RETRY_SINGLE'));
 await flush();
 const second=h.calls[1];
 assert.equal(second.m.pageRun,undefined);
 assert.equal(second.m.pageHeading,undefined);
 assert.equal(second.m.pageRetryRun,run);
 assert.equal(second.m.text,'庭園の様子がよく見えます。');
 assert.ok(second.budget<=h.calls[0].budget);
 second.resolve({text:'能清楚看見庭園的景象。'});
 assert.equal(await p,'能清楚看見庭園的景象。');
 assert.equal(h.calls.length,2);
});
test('a second single fallback or a cancelled Japanese request cannot loop or publish late output',async()=>{
 for(const cancel of [false,true]){
  const h=harness();
  const result=h.localTranslation('海岸の様子を観察する。','ja-zh',60000,[],false,false,undefined,'b'.repeat(32)+':9');
  await flush();h.calls[0].reject(new Error('PAGE_RETRY_SINGLE'));await flush();
  assert.equal(h.calls.length,2);
  if(cancel){h.off();h.calls[1].resolve({text:'觀察海岸的狀況。'});}
  else h.calls[1].reject(new Error('PAGE_RETRY_SINGLE'));
  await assert.rejects(result,cancel?/TRANSLATION_DISABLED/:/PAGE_RETRY_SINGLE/);
  assert.equal(h.calls.length,2);
 }
});
