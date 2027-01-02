/* global SherpaOnnx, createOnlineRecognizer */
const vendor = new URL('./vendor/sherpa-onnx/', self.location.href);
let decoder;
let lastProgress = -1;

self.onmessage = async ({ data }) => {
  try {
    if (data.type === 'init') {
      importScripts(new URL('sherpa-onnx-wasm-web.js', vendor), new URL('sherpa-onnx-asr.js', vendor));
      const { createKoreanRecognizer, KoreanCaptionDecoder } = await import('./korean-zipformer.mjs');
      const runtime = await SherpaOnnx({ locateFile: name => new URL(name, vendor).href });
      const recognizer = await createKoreanRecognizer(runtime, createOnlineRecognizer, (progress, fromCache) => {
        if (progress === lastProgress) return;
        lastProgress = progress;
        postMessage({ type: 'progress', progress, fromCache });
      });
      decoder = new KoreanCaptionDecoder(recognizer);
      postMessage({ type: 'ready', model: 'Korean Zipformer 174M', dtype: 'int8' });
    } else if (data.type === 'decode' && decoder) {
      const text = decoder.decode(data, partial => postMessage({ type: 'partial', id: data.id, text: partial }));
      postMessage({ type: 'result', id: data.id, text });
    }
  } catch (error) {
    const failure = { type: 'error', error: String(error?.message || error) };
    if (data.type === 'init' && error?.code === 'KO_CACHE_BODY') failure.code = 'KO_CACHE_BODY';
    postMessage(failure);
  }
};
