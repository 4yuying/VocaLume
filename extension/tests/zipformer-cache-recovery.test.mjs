import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash, webcrypto} from 'node:crypto';
import {runInNewContext} from 'node:vm';

const source = await readFile(new URL('../korean-zipformer.mjs', import.meta.url), 'utf8');

// Use a new JS realm and new Response bodies on every start. Only the stored
// bytes carry over. This does not exercise Chromium disk IO.
const revision = 'f0e73b1653c3ea75898c6d949dd71c690c9121da';
const root = 'https://huggingface.co/kangkyu/icefall-asr-ko-streaming-zipformer-174m/resolve/' + revision + '/';
const types = ['encoder', 'decoder', 'joiner', 'tokens'];
const urls = types.map(type => root + (type === 'tokens' ? 'tokens.txt' : type + '-epoch-99-avg-1-chunk-32-left-128.int8.onnx'));
const bodies = types.map((_, i) => Uint8Array.of(i + 1, 2, 3));
const paths = ['/encoder.onnx', '/decoder.onnx', '/joiner.onnx', '/tokens.txt'];

function session(store, {online = false, rejectPut, badDownload, failure, assets = bodies} = {}) {
  const opens = [], reads = [], requests = [], puts = [], mounts = [], named = [];
  const blocked = failure === 'open-blocked' || failure === 'all-blocked' || failure?.startsWith('named-');
  const noApi = failure === 'no-api';
  const cache = {
    async match(url) {
      reads.push(url);
      if (url === urls[0] && /^(named|opened)-(cancel|memory|transient)$/.test(failure)
          && (!failure.endsWith('transient') || reads.length === 1)) {
        // Fail when consuming an existing entry, without allocating a large buffer.
        return {async arrayBuffer() {
          if (failure.endsWith('memory')) throw new RangeError('model buffer unavailable');
          throw Object.assign(new Error('body aborted'), {name: 'AbortError'});
        }};
      }
      if (failure === 'match-blocked' || (failure === 'match' && reads.length === 1)) throw new Error('storage busy');
      if (failure === 'body-blocked' || (failure === 'body' && reads.length === 1)) {
        return new Response(new ReadableStream({start(c) { c.error(new Error('storage busy')); }}));
      }
      return store.has(url) ? new Response(store.get(url)) : undefined;
    },
    async put(url, response) {
      puts.push(url);
      if (url === rejectPut) throw new Error('quota exceeded');
      store.set(url, new Uint8Array(await response.arrayBuffer()));
    },
    async delete(url) { return store.delete(url); }
  };
  const {createKoreanRecognizer, modelFiles} = runInNewContext(
    source.replace(/^export /gm, '') + '\n({createKoreanRecognizer, modelFiles})',
    {
      Response, crypto: webcrypto,
      caches: noApi ? undefined : {
        async open(name) {
          opens.push(name);
          if (blocked || (failure === 'open' && opens.length === 1)) throw new Error('storage busy');
          return cache;
        },
        async match(url, options) {
          named.push([url, options?.cacheName]);
          if (failure === 'all-blocked') throw new Error('storage unavailable');
          if (options?.cacheName !== 'vocalume-zipformer-ko-' + revision) return;
          return cache.match(url);
        }
      },
      async fetch(url, options) {
        requests.push(url);
        if (!online) throw new Error('offline');
        assert.equal(options.credentials, 'omit');
        assert.ok(urls.includes(url));
        const bytes = assets[urls.indexOf(url)];
        if (failure === 'cancel' && url === urls[1]) {
          return new Response(new ReadableStream({start(controller) {
            controller.error(Object.assign(new Error('cancelled'), {name: 'AbortError'}));
          }}));
        }
        if (failure === 'short' && url === urls[1]) return new Response(bytes.subarray(0, -1), {status: 206});
        return new Response(url === badDownload ? Uint8Array.of(0, 0, 0) : bytes);
      }
    }
  );
  // Replace only the size and checksum in memory. The source derives the real keys.
  for (const file of modelFiles) {
    const bytes = assets[types.indexOf(file[0])];
    file[1] = bytes.length;
    file[2] = createHash('sha256').update(bytes).digest('hex');
  }
  const runtime = {FS: {
    writeFile(path, data) {
      assert.deepEqual([...data], [...assets[paths.indexOf(path)]]);
      mounts.push(path);
    },
    unlink() {}
  }};
  const cacheFlags = [];
  async function start() {
    await createKoreanRecognizer(runtime, () => ({handle: 1}), (_, fromCache) => cacheFlags.push(fromCache));
    const name = 'vocalume-zipformer-ko-' + revision;
    assert.deepEqual(opens, noApi ? [] : blocked || failure === 'open' ? [name, name] : [name]);
    if (!blocked && !noApi) {
      assert.deepEqual(reads, failure === 'match' || failure === 'body' ? [urls[0], ...urls] : urls);
      assert.deepEqual(named, []);
    }
    assert.deepEqual(mounts, paths);
  }
  return {start, requests, puts, mounts, cacheFlags, named, reads};
}

for (const failure of ['none', 'open', 'match', 'body']) {
  test('reopens cached Korean speech files without fetch, transient error: ' + failure, async () => {
    const store = new Map(urls.map((url, i) => [url, bodies[i]]));
    const reopened = session(store, {failure});
    await reopened.start();
    assert.deepEqual(reopened.requests, []);
    assert.deepEqual(reopened.cacheFlags, urls.map(() => true));
    assert.deepEqual(reopened.puts, []);
  });
}

test('a fresh Korean loader writes the pinned keys and a second loader uses them offline', async () => {
  const store = new Map();
  const cold = session(store, {online: true});
  await cold.start();
  assert.deepEqual(cold.requests, urls);
  assert.ok(cold.cacheFlags.length && cold.cacheFlags.every(value => value === false));
  assert.deepEqual(cold.puts, urls);
  assert.deepEqual([...store.keys()], urls);
  for (const [i, url] of urls.entries()) assert.deepEqual(store.get(url), bodies[i]);

  const reopened = session(store);
  await reopened.start();
  assert.deepEqual(reopened.requests, []);
  assert.deepEqual(reopened.puts, []);
});

test('Korean startup can succeed after a failed put but the missing file still needs a fetch', async () => {
  const store = new Map();
  const missing = urls[1];
  const cold = session(store, {online: true, rejectPut: missing});
  await cold.start();
  assert.deepEqual(cold.puts, urls);
  assert.equal(store.size, 3);
  assert.equal(store.has(missing), false);

  const offline = session(store);
  await assert.rejects(offline.start(), /offline/);
  assert.deepEqual(offline.requests, [missing]);
  const repair = session(store, {online: true});
  await repair.start();
  assert.deepEqual(repair.requests, [missing]);
  assert.deepEqual(repair.puts, [missing]);
});

test('a matching Korean key and length cannot hide corrupt cached or downloaded bytes', async () => {
  const store = new Map(urls.map((url, i) => [url, bodies[i]]));
  const bad = urls[2];
  store.set(bad, Uint8Array.of(0, 0, 0));
  const rejected = session(store, {online: true, badDownload: bad});
  await assert.rejects(rejected.start(), /checksum mismatch/);
  assert.deepEqual(rejected.mounts, paths.slice(0, 2));
  assert.deepEqual(rejected.requests, [bad]);
  assert.deepEqual(rejected.puts, []);
  assert.equal(store.has(bad), false);
  const repair = session(store, {online: true});
  await repair.start();
  assert.deepEqual(repair.requests, [bad]);
  assert.deepEqual(repair.puts, [bad]);
  const reopened = session(store);
  await reopened.start();
  assert.deepEqual(reopened.requests, []);
});

test('short Korean downloads cannot use zero padding; restart keeps complete files', async () => {
  const store = new Map();
  const assets = bodies.slice();
  assets[1] = Uint8Array.of(2, 2, 0);
  const partial = session(store, {online: true, assets, failure: 'short'});
  await assert.rejects(partial.start(), /size mismatch/);
  assert.deepEqual(partial.mounts, [paths[0]]);
  assert.deepEqual(partial.puts, [urls[0]]);

  const restart = session(store, {online: true, assets});
  await restart.start();
  assert.deepEqual(restart.requests, urls.slice(1));
});

const complete = () => new Map(urls.map((url, i) => [url, bodies[i]]));

test('a readable named cache still reopens offline after two failed opens', async () => {
  const store = complete();
  const load = session(store, {failure: 'open-blocked'});
  await load.start();
  assert.deepEqual(load.named, urls.map(url => [url, 'vocalume-zipformer-ko-' + revision]));
  assert.deepEqual(load.requests, []);
  assert.deepEqual(load.puts, []);
  assert.deepEqual(load.cacheFlags, urls.map(() => true));
  assert.deepEqual(store, complete());
});

for (const damage of ['missing', 'corrupt']) {
  test('read-only Korean cache never mounts unchecked bytes: ' + damage, async () => {
    const store = complete();
    if (damage === 'missing') store.delete(urls[1]);
    else store.set(urls[1], Uint8Array.of(9, 9, 9));
    const previous = new Map(store);
    const load = session(store, {online: true, failure: 'open-blocked'});
    await load.start();
    assert.deepEqual(load.requests, [urls[1]]);
    assert.deepEqual(load.puts, []);
    assert.deepEqual(store, previous);
    const repair = session(store, {online: true});
    await repair.start();
    assert.deepEqual(repair.requests, [urls[1]]);
    assert.deepEqual(repair.puts, [urls[1]]);
    assert.deepEqual(store, complete());
  });
}

for (const failure of ['match-blocked', 'body-blocked']) {
  test('two failed local reads from an opened cache still report a worker error: ' + failure, async () => {
    const store = complete();
    const load = session(store, {failure});
    await assert.rejects(load.start(), /storage busy/);
    assert.deepEqual(load.reads, [urls[0], urls[0]]);
    assert.deepEqual(load.named, []);
    assert.deepEqual(load.requests, []);
    assert.deepEqual(load.puts, []);
    assert.deepEqual(store, complete());
  });
}

for (const failure of ['no-api', 'open-blocked', 'all-blocked']) {
  test('a new Korean user can still start without a writable cache: ' + failure, async () => {
    const store = new Map();
    const load = session(store, {online: true, failure});
    await load.start();
    assert.deepEqual(load.requests, urls);
    assert.deepEqual(load.puts, []);
    assert.equal(store.size, 0);
  });
}

test('fully inaccessible storage preserves the existing uncached and offline outcomes', async () => {
  const store = complete();
  const load = session(store, {online: true, failure: 'all-blocked'});
  await load.start();
  assert.deepEqual(load.requests, urls);
  assert.deepEqual(load.puts, []);
  const offline = session(store, {failure: 'all-blocked'});
  await assert.rejects(offline.start(), /offline/);
  assert.deepEqual(offline.requests, [urls[0]]);
  assert.deepEqual(store, complete());
});

test('a cancelled response cannot publish partial data or fetch later files', async () => {
  const store = new Map();
  const load = session(store, {online: true, failure: 'cancel'});
  await assert.rejects(load.start(), {name: 'AbortError'});
  assert.deepEqual(load.requests, urls.slice(0, 2));
  assert.deepEqual(load.puts, urls.slice(0, 1));
  assert.deepEqual(load.mounts, paths.slice(0, 1));
  assert.deepEqual([...store.keys()], urls.slice(0, 1));
  const next = session(store, {online: true});
  await next.start();
  assert.deepEqual(next.requests, urls.slice(1));
});


test('an aborted named body retries the same revision once before any fetch', async () => {
  const store = complete();
  const load = session(store, {failure: 'named-transient'});
  await load.start();
  const key = 'vocalume-zipformer-ko-' + revision;
  assert.deepEqual(load.named, [urls[0], ...urls].map(url => [url, key]));
  assert.deepEqual(load.requests, []);
  assert.deepEqual(load.puts, []);
  assert.deepEqual(load.cacheFlags, urls.map(() => true));
  assert.deepEqual(store, complete());
});

for (const route of ['named', 'opened']) {
  for (const [cause, name, tries] of [['cancel', 'AbortError', 2], ['memory', 'RangeError', 1]]) {
    test('a local body error cannot initiate a download: ' + route + ' ' + cause, async () => {
      const store = complete();
      const load = session(store, {failure: route + '-' + cause, online: true});
      await assert.rejects(load.start(), {name, code: 'KO_CACHE_BODY'});
      assert.deepEqual(load.reads, Array(tries).fill(urls[0]));
      assert.deepEqual(load.requests, []);
      assert.deepEqual(load.puts, []);
      assert.deepEqual(load.mounts, []);
      assert.deepEqual(store, complete());
    });
  }
}

// Route the fixture through the worker's init handler. Replace only its module
// import and local runtime. No real WASM, model files or network requests.
async function initError(failure) {
  const script = await readFile(new URL('../korean-zipformer-worker.js', import.meta.url), 'utf8');
  const load = session(failure === 'cancel' ? new Map() : complete(), {online: true, failure});
  const self = {location: {href: 'file:///test/korean-zipformer-worker.js'}};
  const events = [];
  runInNewContext(script.replace("await import('./korean-zipformer.mjs')", 'fixture'), {
    self, URL, importScripts() {}, SherpaOnnx: async () => ({}), createOnlineRecognizer() {},
    fixture: {createKoreanRecognizer: load.start, KoreanCaptionDecoder: class {}},
    postMessage: msg => events.push(msg)
  });
  await self.onmessage({data: {type: 'init'}});
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'error');
  return events[0];
}

test('only local cache body failures carry the stop code through worker init', async () => {
  for (const failure of ['named-memory', 'opened-cancel']) {
    const error = await initError(failure);
    assert.equal(error.code, 'KO_CACHE_BODY');
    assert.doesNotMatch(error.error, /buffer unavailable|body aborted/);
  }
  const network = await initError('cancel');
  assert.equal(network.code, undefined);
  assert.match(network.error, /cancelled/);
});
