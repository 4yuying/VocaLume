// On-device OCR for manga, images and scanned PDFs.
// Pre/post-processing comes from Sakutto (MIT, see vendor/ocr/SAKUTTO-LICENSE.txt);
// the models are PaddlePaddle PP-OCRv6 (Apache-2.0), downloaded once from Hugging Face,
// checked against pinned SHA-256 digests and kept in Cache Storage.
import {OcrPipeline, DEFAULT_RECOGNITION_MAX_WIDTH} from './vendor/ocr/sakutto-ocr.mjs';

const HF = 'https://huggingface.co';
export const OCR_MODELS = Object.freeze([
  {id: 'tiny_det', role: 'det', commit: '2ba1506c0380b8f0b03dd142459aac66d4421f6c', size: 1780590,
    sha256: '193bab7a04fca699a6c82e6abb5b81bdb28177f0abd4062552b04908dafb19f8'},
  {id: 'small_rec', role: 'rec', commit: 'b8f84f0b80c529de40b4fbb3544b84fa7233a513', size: 21159378,
    sha256: '5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634'}
].map(model => ({...model, url: `${HF}/PaddlePaddle/PP-OCRv6_${model.id}_onnx/resolve/${model.commit}/inference.onnx`})));
export const OCR_DOWNLOAD_BYTES = OCR_MODELS.reduce((sum, model) => sum + model.size, 0);
const DICTIONARY_ENTRIES = 18708;
const RECOGNITION_CLASSES = 18710;
const CACHE = 'vocalume-ocr-v1';

const hex = buffer => Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2, '0')).join('');

async function validModel(model, bytes) {
  return bytes.length === model.size && hex(await crypto.subtle.digest('SHA-256', bytes)) === model.sha256;
}

// Only a confirmed mismatch permits replacement. A failed local read propagates.
async function readModel(cache, model) {
  const hit = await cache.match(model.url);
  if (!hit) return;
  const bytes = new Uint8Array(await hit.arrayBuffer());
  if (await validModel(model, bytes)) return bytes;
}

async function cachedModel(model, onProgress) {
  const cache = await caches.open(CACHE);
  const bytesOnDisk = await readModel(cache, model);
  if (bytesOnDisk) return bytesOnDisk;
  const response = await fetch(model.url);
  if (!response.ok || !response.body) throw new Error(`OCR model download failed (${response.status})`);
  const reader = response.body.getReader();
  const bytes = new Uint8Array(model.size);
  let offset = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    if (offset + value.length > bytes.length) throw new Error('OCR model is larger than expected');
    bytes.set(value, offset);
    offset += value.length;
    onProgress?.(model.id, offset);
  }
  if (offset !== model.size) throw new Error('OCR model download was incomplete');
  if (!await validModel(model, bytes)) throw new Error('OCR model failed its checksum');
  await cache.put(model.url, new Response(bytes, {headers: {'content-type': 'application/octet-stream'}}));
  return bytes;
}

export async function ocrModelsReady() {
  const cache = await caches.open(CACHE);
  for (const model of OCR_MODELS) if (!await readModel(cache, model)) return false;
  return true;
}

export async function deleteOcrModels() {
  await caches.delete(CACHE);
  engine = undefined;
}

let engine;
/** Loads ONNX Runtime and both sessions once per page. `onProgress(loaded, total)` reports download bytes. */
export function loadOcr(onProgress) {
  engine ??= (async () => {
    const progress = new Map();
    const report = (id, loaded) => {
      progress.set(id, loaded);
      onProgress?.([...progress.values()].reduce((sum, value) => sum + value, 0), OCR_DOWNLOAD_BYTES);
    };
    const [det, rec, dictionaryText, ort] = await Promise.all([
      cachedModel(OCR_MODELS[0], report),
      cachedModel(OCR_MODELS[1], report),
      fetch(new URL('./vendor/ocr/pp-ocrv6-chars.txt', import.meta.url)).then(response => response.text()),
      import('./vendor/ort/ort.wasm.min.mjs')
    ]);
    const dictionary = (dictionaryText.endsWith('\n') ? dictionaryText.slice(0, -1) : dictionaryText).split('\n');
    if (dictionary.length !== DICTIONARY_ENTRIES) throw new Error('OCR dictionary is damaged');
    ort.env.wasm.wasmPaths = new URL('./vendor/ort/', import.meta.url).href;
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    ort.env.logLevel = 'error';
    const options = {executionProviders: ['wasm'], graphOptimizationLevel: 'all'};
    const detSession = await ort.InferenceSession.create(det, options);
    const recSession = await ort.InferenceSession.create(rec, options);
    const run = async (session, input) => {
      const name = session.inputNames[0] ?? 'x';
      const output = await session.run({[name]: new ort.Tensor('float32', input.data, [...input.dims])});
      const tensor = output[session.outputNames[0]];
      return {data: tensor.data, dims: tensor.dims};
    };
    const runner = {
      async detect(input) {
        const output = await run(detSession, input);
        return {data: output.data, height: input.dims[2], width: input.dims[3]};
      },
      async recognize(input) {
        const output = await run(recSession, input);
        if (output.dims[2] !== RECOGNITION_CLASSES) throw new Error('Unexpected OCR recognizer output');
        return output;
      }
    };
    return new OcrPipeline({
      runner,
      dictionary,
      useSpaceChar: true,
      detection: {threshold: 0.2, boxThreshold: 0.4, unclipRatio: 1.4, maxCandidates: 3000, minSize: 3, verticalRatio: 1.5},
      detectionPreprocess: {maxSide: 1600, multiple: 32},
      recognitionPreprocess: {height: 48, maxWidth: DEFAULT_RECOGNITION_MAX_WIDTH}
    });
  })().catch(error => {engine = undefined; throw error;});
  return engine;
}

/** Runs OCR on RGBA pixels: `{width, height, data: Uint8ClampedArray}`. */
export async function recognize(image, onProgress) {
  const pipeline = await loadOcr(onProgress);
  return pipeline.run(image);
}
