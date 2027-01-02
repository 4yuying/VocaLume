const revision = 'f0e73b1653c3ea75898c6d949dd71c690c9121da';
const source = `https://huggingface.co/kangkyu/icefall-asr-ko-streaming-zipformer-174m/resolve/${revision}/`;
const cacheName = 'vocalume-zipformer-ko-' + revision;
const modelFiles = [
  ['encoder', 156838446, 'd07cbf5198c8c6d41108cc9c9e057b0a3591846867b6a4d2e283add3bbb84413'],
  ['decoder', 1544210, 'f5dfa6c8609b29da86c739d4904889475c33b62e28e70c619952a0ee6c31416f'],
  ['joiner', 1270777, '64efd9aeb71fb2278c713b3d5eb5ec45edf6b2ccd8716d3709044f17723c13fd'],
  ['tokens', 20844, '435dfb9e0a2b6a79124f1a4d8f0f33a951b25384726e2e0d854f081533e6ec9d'],
];
const sampleRate = 16000;
const trailingSilence = new Float32Array(20480);

async function verified(bytes, size, checksum) {
  if (bytes.length !== size) return false;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, value => value.toString(16).padStart(2, '0')).join('') === checksum;
}

// A transient Cache Storage error is not a miss. Retry only the local read,
// before downloading the whole release or falling back to another model.
async function readCache(operation) {
  try { return await operation(); }
  catch (error) {
    // Do not allocate a second encoder buffer after an allocation failure.
    if (error?.code === 'KO_CACHE_BODY' && error.name === 'RangeError') throw error;
    return operation();
  }
}

async function loadAsset(url, size, checksum, cache, progress) {
  const read = async () => {
    // A failed body read consumes the Response. Retry with a fresh match.
    const hit = cache ? await cache.match(url) : await globalThis.caches?.match?.(url, { cacheName });
    if (!hit) return;
    try { return await hit.arrayBuffer(); }
    catch (error) {
      if (error?.name !== 'AbortError' && error?.name !== 'RangeError') throw error;
      // Only tag errors from a confirmed local hit, never fetch or a miss.
      throw Object.assign(new Error('Korean model cache read interrupted'), {
        name: error.name, code: 'KO_CACHE_BODY'
      });
    }
  };
  // After open fails, try the same named cache read-only before using the
  // existing uncached path. Preserve normal Cache.match error handling.
  const cached = await readCache(read).catch(error => {
    if (cache || error?.code === 'KO_CACHE_BODY') throw error;
  });
  if (cached) {
    const bytes = new Uint8Array(cached);
    if (await verified(bytes, size, checksum)) {
      progress(size, true);
      return bytes;
    }
    if (cache) await cache.delete(url);
  }

  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok || !response.body) throw new Error('Korean model download failed');
  const bytes = new Uint8Array(size);
  const reader = response.body.getReader();
  let loaded = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (loaded + value.length > size) throw new Error('Korean model size mismatch');
      bytes.set(value, loaded);
      loaded += value.length;
      progress(loaded, false);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (loaded !== size) throw new Error('Korean model size mismatch');
  if (!await verified(bytes, size, checksum)) throw new Error('Korean model checksum mismatch');
  if (cache) await cache.put(url, new Response(bytes)).catch(() => {});
  return bytes;
}

export async function createKoreanRecognizer(runtime, createRecognizer, progress) {
  const storage = globalThis.caches;
  const cache = storage && await readCache(() => storage.open(cacheName)).catch(() => undefined);
  const total = modelFiles.reduce((sum, file) => sum + file[1], 0);
  const mounted = [];
  let loaded = 0;
  try {
    for (const [type, size, checksum] of modelFiles) {
      const name = type === 'tokens' ? 'tokens.txt' : type + '-epoch-99-avg-1-chunk-32-left-128.int8.onnx';
      const path = type === 'tokens' ? '/tokens.txt' : '/' + type + '.onnx';
      const bytes = await loadAsset(source + name, size, checksum, cache, (received, fromCache) => {
        progress(Math.floor(100 * (loaded + received) / total), fromCache);
      });
      runtime.FS.writeFile(path, bytes, { canOwn: true });
      mounted.push(path);
      loaded += size;
    }
    const recognizer = createRecognizer(runtime, {
      featConfig: { sampleRate, featureDim: 80 },
      modelConfig: {
        transducer: { encoder: '/encoder.onnx', decoder: '/decoder.onnx', joiner: '/joiner.onnx' },
        tokens: '/tokens.txt', provider: 'cpu', numThreads: 1, modelType: 'zipformer2', debug: 0,
      },
      decodingMethod: 'modified_beam_search',
      maxActivePaths: 8,
      enableEndpoint: 0,
    });
    if (!recognizer.handle) throw new Error('Korean speech model could not start');
    return recognizer;
  } finally {
    for (const path of mounted) runtime.FS.unlink(path);
  }
}

// VAD sends overlapping snapshots of each cue. Retain only the audio already
// consumed by that cue's recognizer and restart on a changed window or boundary.
export class KoreanCaptionDecoder {
  constructor(recognizer) { this.recognizer = recognizer; }

  reset() {
    this.stream?.free();
    this.stream = null;
    this.consumed = 0;
  }

  decode({ audio, segment, captureStartSample, final }, onPartial) {
    const start = captureStartSample ?? 0;
    if (!this.stream || segment !== this.segment || start !== this.start || audio.length < this.consumed) {
      this.reset();
      this.stream = this.recognizer.createStream();
      this.segment = segment;
      this.start = start;
    }
    const stream = this.stream;
    try {
      if (audio.length > this.consumed) stream.acceptWaveform(sampleRate, audio.subarray(this.consumed));
      this.consumed = audio.length;
      let previous = '';
      const drain = () => {
        while (this.recognizer.isReady(stream)) {
          this.recognizer.decode(stream);
          const text = this.recognizer.getResult(stream).text.trim();
          if (text && text !== previous) {
            onPartial(text);
            previous = text;
          }
        }
      };
      drain();
      if (final) {
        stream.acceptWaveform(sampleRate, trailingSilence);
        stream.inputFinished();
        drain();
      }
      return this.recognizer.getResult(stream).text.trim();
    } catch (error) {
      this.reset();
      throw error;
    } finally {
      if (final) this.reset();
    }
  }
}
