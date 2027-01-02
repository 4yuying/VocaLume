import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {NativeClient} from '../native-client.mjs';
import {translateFormatted, TranslationMemo, protectNames, validateTranslation} from '../translation-policy.mjs';

test('failure stops unclaimed parts while another consumer can still use a shared translation', async () => {
  let finish;
  const gate = new Promise(resolve => { finish = resolve; });
  const memo = new TranslationMemo(), calls = [];
  const result = translateFormatted('First line\nSecond line\nThird line\nFourth line', 'zh', async part => {
    calls.push(part);
    if (part === 'First line') throw new Error('invalid result');
    return memo.run(part, () => gate);
  });
  await assert.rejects(result, /invalid result/);
  const shared = memo.run('Second line', () => assert.fail('unexpected replay'));
  finish('第二行');
  assert.equal(await shared, '第二行');
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['First line','Second line']);
});

test('success preserves repeated input occurrences and blank lines', async () => {
  const text = 'Same line\r\n\r\nSame line';
  const memo = new TranslationMemo();
  let calls = 0;
  const result = await translateFormatted(text, 'zh', part => memo.run(part, () => {
    calls++; return '同一句';
  }));
  assert.equal(result, '同一句\r\n\r\n同一句');
  assert.equal(calls, 1);
});

function blockedClient() {
  const client = new NativeClient({});
  for (let i = 0; i < 12; i++) client.pending.set(i, {op:'translate'});
  return client;
}

test('an overdue queued request never enters the port even if the timeout callback is late', async t => {
  const client = blockedClient();
  let now = 100, sent = 0;
  t.mock.method(Date, 'now', () => now);
  client.requestOnce = async () => { sent++; return {}; };
  const queued = client.pageRequest('translate', {pagePrompt:true}, 500);
  now += 501;
  client.pending.clear();
  client.nextTurn();
  await assert.rejects(queued, /translate timed out/);
  assert.equal(sent, 0);
});

test('a synchronous queued connection error rejects its caller and leaves the next waiter usable', async () => {
  const client = blockedClient();
  let calls = 0;
  client.requestOnce = () => {
    if (++calls === 1) throw new Error('port closed');
    return Promise.resolve('ready');
  };
  const first = client.pageRequest('translate', {pagePrompt:true}, 2000);
  const second = client.pageRequest('translate', {pagePrompt:true}, 2000);
  client.pending.clear();
  client.nextTurn();
  await assert.rejects(first, /port closed/);
  assert.equal(await second, 'ready');
});

test('the existing transport retry recovers once, but never replays validation errors', async () => {
  const client = blockedClient();
  let calls = 0;
  client.requestOnce = () => {
    if (++calls === 1) throw new Error('port closed');
    return Promise.resolve('ready');
  };
  const result = client.request('translate', {pagePrompt:true}, 3000);
  client.pending.clear();
  client.nextTurn();
  assert.equal(await result, 'ready');
  assert.equal(calls, 2);
  client.requestOnce = async () => { calls++; throw new Error('invalid translation'); };
  await assert.rejects(client.request('translate', {}), /invalid translation/);
  assert.equal(calls, 3);
});

test('rejected output never registers a review or a completed translation', async () => {
  const source = readFileSync(new URL('../background.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function localTranslation(');
  const end = source.indexOf('// Finished page texts outlive', start);
  assert.ok(start >= 0 && end > start);
  const memo = new TranslationMemo();
  let calls = 0;
  const local = vm.runInNewContext(source.slice(start,end) + '\nlocalTranslation', {
    translationEpoch:1, desktopPaused:false, checkTranslation:()=>{}, settings:async()=>({}),
    matchingYoutubeGlossary:()=>[], localKey:()=> 'one', localTranslationMemo:memo,
    protectNames, taiwanProviderOutput:(_text,_direction,value)=>value,
    checkedTranslation:validateTranslation, canTranslate:()=>true,
    desktop:{lanes:4,request:async()=>({text:++calls<=2 ? '<think>' : '風停了。'})}
  });
  const ask = () => local('The wind stopped.', 'en-zh', 5000, [], false, false, undefined, 'run', undefined, true);
  await assert.rejects(ask());
  assert.equal(memo.cache.size, 0);
  assert.equal(memo.reviews.size, 0);
  assert.deepEqual(await Promise.all([ask(),ask()]), ['風停了。','風停了。']);
  assert.equal(await ask(), '風停了。');
  assert.equal(calls, 3);
  assert.equal(memo.reviews.size, 1);
});

test('a rapid off/on cannot restart a cancelled provider request on a fallback', async () => {
  const source = readFileSync(new URL('../background.js', import.meta.url), 'utf8');
  const section = (from, to) => {
    const start = source.indexOf(from), end = source.indexOf(to, start);
    assert.ok(start >= 0 && end > start);
    return source.slice(start,end);
  };
  for (const route of ['priority','ordinary','draft']) {
    const calls = [];
    let rejectFirst, started;
    const ready = new Promise(resolve => { started = resolve; });
    const hold = name => () => {
      calls.push(name);
      if(calls.length>1)return Promise.resolve('unwanted');
      return new Promise((_,reject) => { rejectFirst=reject; started(); });
    };
    const box = {AbortController, AbortSignal, TranslationMemo, textMemo:new TranslationMemo(),
      localFirst:async()=>null, apiProfile:()=>({apiKey:route==='draft'?'mock':''}), apiCacheScope:()=>'auto',
      selectedApi:()=>'auto', matchingYoutubeGlossary:()=>[], fixedGlossaryTranslation:()=>null,
      glossaryNames:()=>[], greetingTerm:()=>false, phraseTranslation:()=>'', parseDirection:()=>({from:'en',to:'zh'}),
      protectDraftText:()=>({}), protectNames:()=>({}), deadline:s=>s, coordinatedCapture:false,
      styledTranslation:hold('styled'), freeTranslate:hold('public'), localTranslation:hold('local')};
    const code = section('let translationEnabled=true','const publicTranslations=new Map') +
      section('async function makeSingleDraft(', 'async function styledTranslation(') +
      section('async function translateSingle(', 'async function translate(text,') +
      section('async function networkTranslation(', 'let translationCache=') +
      ';({translateSingle,makeSingleDraft,cycle(){translationEpoch+=2;translationController?.abort(disabled());translationController=undefined;}})';
    const env = vm.runInNewContext(code,box);
    const job = route==='draft' ? env.makeSingleDraft('Synthetic text.','en-zh',{},[]) :
      env.translateSingle('Synthetic text.','en-zh',route==='priority',{});
    await ready;
    env.cycle();
    rejectFirst(new Error('provider stopped'));
    await assert.rejects(job,/TRANSLATION_DISABLED/);
    assert.deepEqual(calls,[route==='ordinary'?'public':'styled']);
  }
});
