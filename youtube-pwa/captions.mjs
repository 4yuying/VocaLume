const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const maximumVttSize = 2 * 1024 * 1024;
const maximumEventSize = 16 * 1024;
const maximumCueSize = 4_000;
const captionTrackIndex = new WeakMap();
const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const entities = new Map([
  ['amp', '&'], ['lt', '<'], ['gt', '>'], ['nbsp', ' '],
  ['lrm', '\u200e'], ['rlm', '\u200f'], ['apos', "'"], ['quot', '"']
]);

export function parseYouTubeVideoId(input) {
  if (typeof input !== 'string') return null;
  const value = input.trim();
  if (videoIdPattern.test(value)) return value;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const segments = url.pathname.split('/').filter(Boolean);
  let id = null;
  if (url.hostname === 'youtu.be' && segments.length === 1) {
    id = segments[0];
  } else if (youtubeHosts.has(url.hostname)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    if (segments.length === 2 && ['live', 'embed', 'shorts'].includes(segments[0])) id = segments[1];
  }
  return id && videoIdPattern.test(id) ? id : null;
}

function readTimestamp(timestamp) {
  const match = /^(?:(\d{2,}):)?([0-5]\d):([0-5]\d)\.(\d{3})$/.exec(timestamp);
  if (!match) return NaN;
  return (Number(match[1] || 0) * 60 + Number(match[2])) * 60
    + Number(match[3]) + Number(match[4]) / 1000;
}

function decodeEntity(entity, value) {
  if (entities.has(value)) return entities.get(value);
  const numeric = /^#(?:(x)([\da-f]+)|(\d+))$/i.exec(value);
  if (!numeric) return entity;
  const point = numeric[1] ? Number.parseInt(numeric[2], 16) : Number(numeric[3]);
  if (point <= 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return '\ufffd';
  return String.fromCodePoint(point);
}

function readVttText(value) {
  return value
    // The text inside <rt> is furigana. Leave the base word for the model.
    .replace(/<rt>[^]*?<\/rt>/gi, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&([\w#]+);/g, decodeEntity)
    .trim();
}

export function parseWebVtt(input) {
  if (typeof input !== 'string' || input.length > maximumVttSize) {
    throw new Error('字幕檔太大或格式不正確。');
  }
  const blocks = input.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/);
  const [header, ...body] = blocks;
  if (!/^WEBVTT(?:[ \t][^\n]*)?(?:\n|$)/.test(header)) {
    throw new Error('請選擇 WebVTT 字幕檔。');
  }
  const cues = [];
  for (const block of body) {
    const lines = block.split('\n');
    if (/^(?:NOTE(?:[ \t]|$)|STYLE$|REGION$)/.test(lines[0])) continue;
    const timingIndex = lines[0].includes('-->') ? 0 : 1;
    const timing = /^([\S]+)[ \t]+-->[ \t]+(\S+)(?:[ \t]|$)/.exec(lines[timingIndex]?.trim() ?? '');
    if (!timing) continue;
    const start = readTimestamp(timing[1]);
    const end = readTimestamp(timing[2]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const text = readVttText(lines.slice(timingIndex + 1).join('\n'));
    if (!text || text.length > maximumCueSize) continue;
    const id = timingIndex ? lines[0] : `cue-${cues.length}`;
    cues.push({ id, start, end, text });
  }
  return cues.sort((a, b) => a.start - b.start);
}

// The input is sorted by start time. This prefers the newest start during overlaps.
export function activeCue(cues, time) {
  if (!Number.isFinite(time) || cues.length === 0) return null;
  let maximumEnds = captionTrackIndex.get(cues);
  if (maximumEnds?.length !== cues.length) {
    maximumEnds = [];
    let maximumEnd = 0;
    for (const cue of cues) {
      maximumEnd = Math.max(maximumEnd, cue.end);
      maximumEnds.push(maximumEnd);
    }
    captionTrackIndex.set(cues, maximumEnds);
  }
  let start = 0;
  let end = cues.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (cues[middle].start <= time) start = middle + 1;
    else end = middle;
  }
  for (let index = start - 1; index >= 0 && maximumEnds[index] > time; index -= 1) {
    if (cues[index].end > time) return cues[index];
  }
  return null;
}

function parseFeedURL(input) {
  let url;
  try {
    url = new URL(input, globalThis.location?.href);
  } catch {
    throw new Error('請輸入有效的 HTTPS 字幕來源。');
  }
  const loopback = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((!loopback && url.protocol !== 'https:') || url.username || url.password) {
    throw new Error('字幕來源必須是無帳密的 HTTPS 網址。');
  }
  return url;
}

function normalizeFeedCue(payload, id, sequence) {
  let value = payload;
  try {
    value = JSON.parse(payload);
  } catch {
    // Plain-text events are useful for sources that cannot attach timing.
  }
  if (typeof value === 'string') value = { text: value };
  if (!value || typeof value.text !== 'string') return null;
  const text = value.text.trim();
  if (!text || text.length > maximumCueSize) return null;
  const start = value.start ?? null;
  const end = value.end ?? null;
  if ((start !== null || end !== null)
      && (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start)) return null;
  const videoId = value.videoId ?? null;
  if (videoId !== null && (typeof videoId !== 'string' || !videoIdPattern.test(videoId))) return null;
  const candidateId = value.id ?? id;
  return {
    id: typeof candidateId === 'string' && candidateId ? candidateId.slice(0, 200) : `live-${sequence}`,
    start, end, text, videoId, receivedAt: performance.now()
  };
}

export async function followCaptionFeed(input, { signal, onCue, onOpen } = {}) {
  if (typeof onCue !== 'function') throw new TypeError('Specify a caption callback.');
  if (signal?.aborted) return;
  const url = parseFeedURL(input);
  let reader;
  try {
    const response = await fetch(url, {
      headers: { Accept: 'text/event-stream' },
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal
    });
    reader = response.body?.getReader();
    if (!response.ok || !reader) {
      throw new Error(`無法連線到字幕來源（HTTP ${response.status}）。`);
    }
    if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'text/event-stream') {
      throw new Error('字幕來源沒有回傳 SSE 字幕串流。');
    }
    onOpen?.();
    const decoder = new TextDecoder();
    let buffer = '';
    let event = '';
    let id;
    let data = [];
    let eventSize = 0;
    let sequence = 0;
    while (!signal?.aborted) {
      const chunk = await reader.read();
      buffer += decoder.decode(chunk.value, { stream: !chunk.done });
      let consumed = 0;
      const lineEndings = chunk.done ? /\r\n|\r|\n/g : /\r\n|\r(?!$)|\n/g;
      for (const match of buffer.matchAll(lineEndings)) {
        if (signal?.aborted) break;
        const line = buffer.slice(consumed, match.index);
        consumed = match.index + match[0].length;
        if (line.length === 0) {
          if (data.length && (!event || event === 'message' || event === 'caption')) {
            const cue = normalizeFeedCue(data.join('\n'), id, sequence++);
            if (cue) onCue(cue);
          }
          data = [];
          eventSize = 0;
          event = '';
          id = undefined;
          continue;
        }
        if (line.startsWith(':')) continue;
        const field = /^([^:]+)(?:: ?(.*))?$/.exec(line);
        if (!field) continue;
        const value = field[2] ?? '';
        if (field[1] === 'event') event = value;
        if (field[1] === 'id' && !value.includes('\0')) id = value;
        if (field[1] === 'data') {
          eventSize += value.length + 1;
          if (eventSize > maximumEventSize) throw new Error('字幕事件超過長度限制。');
          data.push(value);
        }
      }
      buffer = buffer.slice(consumed);
      if (buffer.length > maximumEventSize) throw new Error('字幕事件超過長度限制。');
      if (chunk.done) break;
    }
  } catch (error) {
    if (!signal?.aborted) throw error;
  } finally {
    if (reader) {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
}
