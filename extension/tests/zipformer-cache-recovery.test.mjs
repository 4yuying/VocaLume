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
  const opens = [], reads = [], requests = [], puts = [], mounts = [];
  const cache = {
    async match(url) {
      reads.push(url);
      if (failure === 'match' && reads.length === 1) throw new Error('storage busy');
      if (failure === 'body' && reads.length === 1) {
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
      caches: {async open(name) {
        opens.push(name);
        if (failure === 'open' && opens.length === 1) throw new Error('storage busy');
        return cache;
      }},
      async fetch(url, options) {
        requests.push(url);
        if (!online) throw new Error('offline');
        assert.equal(options.credentials, 'omit');
        assert.ok(urls.includes(url));
        const bytes = assets[urls.indexOf(url)];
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
    assert.deepEqual(opens, failure === 'open' ? [name, name] : [name]);
    assert.deepEqual(reads, failure === 'match' || failure === 'body' ? [urls[0], ...urls] : urls);
    assert.deepEqual(mounts, paths);
  }
  return {start, requests, puts, mounts, cacheFlags};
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
