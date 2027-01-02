import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { createHash, webcrypto } from 'node:crypto';

const worker = (await readFile(new URL('../speech-worker.js', import.meta.url), 'utf8'))
  .replace(/^import .*;\n/gm, '').replace("new URL('./ort/', import.meta.url).href", "'test/'");
const reader = await readFile(new URL('../reader/ocr-engine.mjs', import.meta.url), 'utf8');
const good = Uint8Array.of(4, 5, 6);
const bad = Uint8Array.of(4, 5, 9);

test('Whisper retries an errored local lookup, not a real miss, on a new worker', async () => {
  for (const fault of ['none', 'open', 'match']) {
    const store = new Map([['asset', good]]);
    let opens = 0, matches = 0;
    const caches = {async open(name) {
      assert.equal(name, 'transformers-cache');
      if (++opens === 1 && fault === 'open') throw Error('temporary open');
      return {
        async match(key) {
          if (++matches === 1 && fault === 'match') throw Error('temporary read');
          if (store.has(key)) return new Response(store.get(key));
        },
        async put(key, value) { store.set(key, new Uint8Array(await value.arrayBuffer())); }
      };
    }};
    const env = {cacheKey: 'transformers-cache', backends: {onnx: {wasm: {}}}};
    runInNewContext(worker, {env, caches, self: {}});
    const cache = env.useCustomCache ? env.customCache : await caches.open(env.cacheKey);
    assert.deepEqual(new Uint8Array(await (await cache.match('asset')).arrayBuffer()), good);
    assert.equal(opens, fault === 'none' ? 1 : 2);
    const reads = matches;
    assert.equal(await cache.match('absent'), undefined);
    assert.equal(matches, reads + 1);
    await cache.put('absent', new Response(good));
    assert.deepEqual(store.get('absent'), good);
  }
});

test('Whisper uses a downloaded buffer without overwriting an unreadable key', async () => {
  const runtime = await readFile(new URL('../whisper-runtime.js', import.meta.url), 'utf8');
  const source = runtime.slice(runtime.indexOf('async function storeCachedResource('),
    runtime.indexOf('async function loadResourceFile('));
  const persist = runInNewContext(source + '\nstoreCachedResource', {Response, Headers, logger: {warn() {}}});
  for (const fault of ['open', 'match']) {
    for (const initial of [good, undefined]) {
      let slot = initial, failures = 2, writes = 0;
      function check(operation) {
        if (operation === fault && failures > 0) { failures--; throw Error('storage busy'); }
      }
      const caches = {async open() {
        check('open');
        return {
          async match() { check('match'); if (slot) return new Response(slot); },
          async put(key, response) { writes++; slot = new Uint8Array(await response.arrayBuffer()); }
        };
      }};
      const env = {cacheKey: 'transformers-cache', backends: {onnx: {wasm: {}}}};
      runInNewContext(worker, {env, caches, self: {}});
      // The browser runtime checks again after receiving the body. Both checks fail here.
      const save = () => persist('test', 'file', env.customCache, 'asset', new Response(bad), bad);
      await save();
      assert.equal(failures, 0);
      assert.equal(writes, 0);
      assert.equal(slot, initial);
      await save();
      assert.equal(writes, initial ? 0 : 1);
      assert.deepEqual(slot, initial || bad);
    }
  }
});

function ocr(store, replacement, requests) {
  const sha256 = createHash('sha256').update(good).digest('hex');
  const models = ['det', 'rec'].map(id => ({id, url: id, size: good.length, sha256}));
  const source = reader.slice(reader.indexOf('const hex ='), reader.indexOf('export async function deleteOcrModels'));
  return runInNewContext(source.replace(/^export /gm, '') + '\n({cachedModel, ocrModelsReady, models: OCR_MODELS})', {
    OCR_MODELS: models, CACHE: 'synthetic', crypto: webcrypto, Response, Uint8Array,
    caches: {async open() { return {
      async match(key) {
        if (store.get(key) instanceof Error) throw store.get(key);
        if (store.has(key)) return new Response(store.get(key));
      },
      async put(key, response) { store.set(key, new Uint8Array(await response.arrayBuffer())); }
    }; }},
    async fetch(key) { requests.push(key); return new Response(replacement); }
  });
}

test('OCR repairs only confirmed damage and reopens both files offline', async () => {
  for (const broken of [bad, good.subarray(0, 2)]) {
    const store = new Map([['det', good], ['rec', broken]]), requests = [];
    const first = ocr(store, good, requests);
    assert.equal(await first.ocrModelsReady(), false);
    assert.deepEqual(requests, []);
    for (const m of first.models) assert.deepEqual(await first.cachedModel(m), good);
    const reopened = ocr(store, bad, requests);
    assert.equal(await reopened.ocrModelsReady(), true);
    for (const m of reopened.models) assert.deepEqual(await reopened.cachedModel(m), good);
    assert.deepEqual(requests, ['rec']);
  }
});

test('OCR rejects a damaged or interrupted replacement without overwriting anything', async () => {
  for (const replacement of [bad, good.subarray(0, 2)]) {
    const store = new Map([['det', good], ['rec', bad]]), requests = [];
    const session = ocr(store, replacement, requests);
    await assert.rejects(session.cachedModel(session.models[1]), /checksum|incomplete/);
    assert.deepEqual(requests, ['rec']);
    assert.equal(store.get('rec'), bad);
  }
});

test('an unreadable OCR cache entry is not an instruction to redownload', async () => {
  const requests = [], failure = Error('cache read failed');
  const session = ocr(new Map([['rec', failure]]), good, requests);
  await assert.rejects(session.cachedModel(session.models[1]), /cache read failed/);
  assert.deepEqual(requests, []);
});

test('Whisper isolates concurrent cache lookups and recovers after a quota failure', async () => {
  const store = new Map([['old', good]]);
  const env = {cacheKey: 'transformers-cache', backends: {onnx: {wasm: {}}}};
  let busy = true, full = true, misses = 0, reads = 0, writes = 0;
  const caches = {async open() {
    return {
      async match(key) {
        if (key === 'old') {
          reads++;
          if (busy) throw Error('busy');
        } else misses++;
        if (store.has(key)) return new Response(store.get(key));
      },
      async put(key, response) {
        if (full) throw Error('quota');
        writes++;
        store.set(key, new Uint8Array(await response.arrayBuffer()));
      }
    };
  }};
  runInNewContext(worker, {env, caches, self: {}});
  const cache = env.customCache;
  const [old, second] = await Promise.all([cache.match('old'), cache.match('other')]);
  assert.equal(old, undefined);
  assert.equal(second, undefined);
  assert.equal(reads, 2);
  assert.equal(misses, 1);
  await assert.rejects(cache.put('old', new Response(bad)), /could not be checked/);
  await assert.rejects(cache.put('other', new Response(good)), /quota/);
  assert.equal(writes, 0);
  assert.equal(store.get('old'), good);
  assert.equal(store.has('other'), false);
  busy = full = false;
  assert.equal(await cache.match('other'), undefined);
  await cache.put('other', new Response(good));
  assert.equal(writes, 1);
  for (const key of ['old', 'other']) {
    assert.deepEqual(new Uint8Array(await (await cache.match(key)).arrayBuffer()), good);
  }
});

test('Whisper leaves existing runtime behavior intact when CacheStorage is absent', () => {
  const env = {backends: {onnx: {wasm: {}}}};
  runInNewContext(worker, {env, self: {}});
  assert.equal(env.useCustomCache, undefined);
  assert.equal(env.useBrowserCache, true);
});
