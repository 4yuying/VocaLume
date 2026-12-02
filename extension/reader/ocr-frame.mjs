// Hidden extension frame that the in-page manga tool talks to over a private MessageChannel.
// It crops the captured screenshot, runs on-device OCR, groups text into speech bubbles and
// translates each bubble through VocaLume's background translator.
import {recognize} from './ocr-engine.mjs';

const T = globalThis.VocaLumeReaderText;
let port;

addEventListener('message', event => {
  // Accept exactly one port, from the page that embeds this frame.
  if (port || event.source !== parent || event.data?.type !== 'vocalume-ocr-port' || !event.ports[0]) return;
  port = event.ports[0];
  port.onmessage = message => { if (message.data?.type === 'ocr') run(message.data); };
});

async function imageFrom(dataUrl, crop, viewport) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) throw new Error('bad capture');
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const scale = bitmap.width / Math.max(1, viewport.w);
  const sx = Math.max(0, Math.round(crop.x * scale)), sy = Math.max(0, Math.round(crop.y * scale));
  const sw = Math.max(1, Math.min(bitmap.width - sx, Math.round(crop.w * scale)));
  const sh = Math.max(1, Math.min(bitmap.height - sy, Math.round(crop.h * scale)));
  const canvas = new OffscreenCanvas(sw, sh);
  const context = canvas.getContext('2d', {willReadFrequently: true});
  context.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  bitmap.close();
  const pixels = context.getImageData(0, 0, sw, sh);
  return {image: {width: sw, height: sh, data: pixels.data}, scale};
}

async function translate(text, target, lang, glossary) {
  const direction = T.directionFor(text, target, lang);
  if (!direction) return text;
  const response = await chrome.runtime.sendMessage({type: 'reader-translate', text, direction, glossary: T.matchingTerms(text, glossary)});
  if (!response?.ok) throw new Error(response?.error || 'translation failed');
  return String(response.text || '').trim();
}

async function run({id, dataUrl, crop, viewport, target, lang, glossary}) {
  const send = payload => port.postMessage({id, ...payload});
  try {
    const {image, scale} = await imageFrom(dataUrl, crop, viewport);
    const result = await recognize(image, (loaded, total) => send({type: 'progress', loaded, total}));
    const blocks = T.groupOcrRegions(result.regions).map(block => ({
      ...block,
      glyph: block.glyph / scale,
      box: {x: crop.x + block.box.x / scale, y: crop.y + block.box.y / scale, w: block.box.w / scale, h: block.box.h / scale}
    }));
    send({type: 'blocks', blocks});
    let next = 0;
    const worker = async () => {
      while (next < blocks.length) {
        const index = next++;
        try { send({type: 'translation', index, text: await translate(blocks[index].text, target, lang, glossary)}); }
        catch (_error) { send({type: 'translation', index, text: blocks[index].text, failed: true}); }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    send({type: 'done'});
  } catch (error) {
    send({type: 'error', error: String(error?.message || error)});
  }
}
