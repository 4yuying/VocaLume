import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash, webcrypto} from 'node:crypto';
import {runInNewContext} from 'node:vm';

const source = await readFile(new URL('../korean-zipformer.mjs', import.meta.url), 'utf8');

for (const failure of ['none', 'open', 'match']) {
  test('reopens cached Korean speech files without fetch, transient error: ' + failure, async () => {
    const bytes = Uint8Array.of(1, 2, 3);
    const digest = createHash('sha256').update(bytes).digest('hex');
    let opens = 0, lookups = 0, requests = 0, writes = 0;
    const cache = {
      async match() {
        if (++lookups === 1 && failure === 'match') throw new Error('storage busy');
        return new Response(bytes);
      }
    };
    const caches = {
      async open() {
        if (++opens === 1 && failure === 'open') throw new Error('storage busy');
        return cache;
      }
    };
    // Isolate browser globals and shrink only the in-memory release descriptors.
    const {createKoreanRecognizer, modelFiles} = runInNewContext(
      source.replace(/^export /gm, '') + '\n({createKoreanRecognizer, modelFiles})',
      {caches, crypto: webcrypto, fetch() { requests++; throw new Error('offline'); }}
    );
    for (const file of modelFiles) {
      file[1] = bytes.length;
      file[2] = digest;
    }
    const runtime = {FS: {
      writeFile(_path, data) { assert.deepEqual([...data], [...bytes]); writes++; },
      unlink() {}
    }};
    await createKoreanRecognizer(runtime, () => ({handle: 1}), () => {});
    assert.equal(opens, failure === 'open' ? 2 : 1);
    assert.equal(lookups, failure === 'match' ? 5 : 4);
    assert.equal(writes, 4);
    assert.equal(requests, 0);
  });
}
