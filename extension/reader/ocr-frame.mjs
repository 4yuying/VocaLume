// Hidden extension frame that the in-page manga tool talks to over a private MessageChannel.
// It crops the captured screenshot, runs on-device OCR, groups text into speech bubbles and
// translates each bubble through VocaLume's background translator.
import {recognize} from './ocr-engine.mjs';

const T = globalThis.VocaLumeReaderText;
let port, revision = 0;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.translationEnabled || changes.extensionEnabled)) revision++;
});

addEventListener('message', event => {
  // Accept exactly one port, from the page that embeds this frame.
  if (port || event.source !== parent || event.data?.type !== 'vocalume-ocr-port' || !event.ports[0]) return;
  port = event.ports[0];
  port.onmessage = message => {
    if (message.data?.type === 'cancel') revision++;
    if (message.data?.type === 'ocr') run(message.data);
  };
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

// The bubble's own colour painted over its interior, as a PNG the page lays over the image.
async function bubbleFor(image, block, toPage) {
  let found;
  try { found = T.findBubble(image, block.box, block.glyph); } catch (_error) { return null; }
  if (!found) return null;
  const {box, mask, color} = found;
  if (box.w * box.h > image.width * image.height * 0.5) return null;
  const canvas = new OffscreenCanvas(box.w, box.h);
  const context = canvas.getContext('2d');
  const pixels = context.createImageData(box.w, box.h);
  const [red, green, blue] = color;
  const rgba = pixels.data;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const offset = i * 4;
    rgba[offset] = red;
    rgba[offset + 1] = green;
    rgba[offset + 2] = blue;
    rgba[offset + 3] = 255;
  }
  context.putImageData(pixels, 0, 0);
  const blob = await canvas.convertToBlob({type: 'image/png'});
  const maskUrl = await new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsDataURL(blob); });
  const dark = color[0] * 0.299 + color[1] * 0.587 + color[2] * 0.114 < 128;
  return {closed: found.closed, color: `rgb(${color.join(',')})`, ink: dark ? '#fff' : '#111', maskUrl, box: toPage(box), text: toPage(found.text)};
}

async function translate(text, target, lang, glossary, region, current) {
  const direction = T.directionFor(text, target, lang);
  if (!direction) return text;
  const fields = {text, direction, glossary: T.matchingTerms(text, glossary)};
  const response = region ? await chrome.runtime.sendMessage({type:'reader-region-translate', ...fields})
    : await T.requestTranslation({sendMessage(message) {
      if (current !== revision) throw new Error('cancelled');
      return chrome.runtime.sendMessage(message);
    }}, fields);
  if (!response?.ok) throw new Error(response?.error || 'translation failed');
  return String(response.text || '').trim();
}

async function run({id, dataUrl, crop, viewport, target, lang, glossary, region = false}) {
  const current = revision;
  const send = payload => current === revision && port.postMessage({id, ...payload});
  try {
    const saved = await chrome.storage.local.get(['extensionEnabled','translationEnabled']);
    if (current !== revision) return;
    if (saved.extensionEnabled === false || saved.translationEnabled === false) throw new Error('disabled');
    const {image, scale} = region ? await imageFrom(dataUrl, {...crop,x:0,y:0}, {w:crop.w,h:crop.h})
      : await imageFrom(dataUrl, crop, viewport);
    dataUrl = null;
    if (current !== revision) return;
    const result = await recognize(image, (loaded, total) => send({type: 'progress', loaded, total}));
    const toPage = box => ({x: crop.x + box.x / scale, y: crop.y + box.y / scale, w: box.w / scale, h: box.h / scale});
    const blocks = [];
    for (const block of T.groupOcrRegions(result.regions)) {
      if (current !== revision) return;
      blocks.push({...block, glyph: block.glyph / scale, box: toPage(block.box), bubble: await bubbleFor(image, block, toPage)});
    }
    send({type: 'blocks', blocks});
    let next = 0;
    const worker = async () => {
      while (current === revision && next < blocks.length) {
        const index = next++;
        try { send({type: 'translation', index, text: await translate(blocks[index].text, target, lang, glossary, region, current)}); }
        catch (_error) { send({type: 'translation', index, text: blocks[index].text, failed: true}); }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    send({type: 'done'});
  } catch (error) {
    send({type: 'error', error: String(error?.message || error)});
  }
}
