import assert from 'node:assert/strict';
import test from 'node:test';
import { activeCue, followCaptionFeed, parseWebVtt, parseYouTubeVideoId } from './captions.mjs';

const videoId = 'jTlHXj3-yiQ';

test('YouTube links accept only the expected video ID and HTTPS host', () => {
  for (const url of [
    videoId,
    `https://youtu.be/${videoId}?t=12`,
    `https://www.youtube.com/live/${videoId}`,
    `https://m.youtube.com/watch?v=${videoId}&t=12`
  ]) {
    assert.equal(parseYouTubeVideoId(url), videoId);
  }
  for (const url of [
    `https://www.youtube.com.fake.test/watch?v=${videoId}`,
    `https://www.youtube.com@fake.test/watch?v=${videoId}`,
    `https://youtu.be/${videoId}/extra`,
    `http://www.youtube.com/watch?v=${videoId}`,
    'https://www.youtube.com/watch?v=short',
    null
  ]) {
    assert.equal(parseYouTubeVideoId(url), null);
  }
});

test('WebVTT keeps timings, overlap behavior, and source text without furigana', () => {
  const sample = [
    '\ufeffWEBVTT ライブ字幕',
    '',
    '',
    'NOTE comments',
    'build fixture',
    '',
    'STYLE',
    '::cue { color: red; }',
    '',
    'hello',
    '00:01.100 --> 00:04.200 line:80%',
    '<v 春>こんにちは。<ruby>配信<rt>はいしん</rt></ruby>です。',
    '',
    '00:02.050 --> 00:03.100',
    '<c.source>ゲーム &amp; チャット。</c>',
    '',
    '00:03.400 --> 00:02.030',
    'bad timing',
    '',
    '01:00:03.600 --> 01:00:08.400',
    '次へ &#x3002;',
    'また明日'
  ].join('\r\n');
  const cues = parseWebVtt(sample);
  assert.deepEqual(cues, [
    { id: 'hello', start: 1.1, end: 4.2, text: 'こんにちは。配信です。' },
    { id: 'cue-1', start: 2.05, end: 3.1, text: 'ゲーム & チャット。' },
    { id: 'cue-2', start: 3603.6, end: 3608.4, text: '次へ 。\nまた明日' }
  ]);
  assert.equal(activeCue(cues, 1), null);
  assert.equal(activeCue(cues, 1.1), cues[0]);
  assert.equal(activeCue(cues, 2.5), cues[1]);
  assert.equal(activeCue(cues, 3.1), cues[0]);
  assert.equal(activeCue(cues, 4.2), null);
  assert.equal(activeCue(cues, 3603.6), cues[2]);
  assert.throws(() => parseWebVtt('00:01.000 --> 00:03.000\nHello'), /WebVTT/);
});

test('SSE handles split UTF-8 and CRLF chunks, ignores unrelated events, and delivers timed cues', async (t) => {
  const fixture = [
    ': heartbeat\r\n\r\n',
    'event: metadata\n',
    'data: {"text":"ignore this"}\n\n',
    'id: row-4\r\n',
    'event: caption\r\n',
    `data: {"text": "字幕の開始", "start": 1.23, "end": 3.01, "videoId": "${videoId}"}\r\n\r\n`,
    'data: 次の\ndata: 字幕です。\n\n',
    'data: {"text":"invalid time","start":1}\r\r',
    'data: {"text":"invalid video","videoId":"other"}\r\r',
    'data: 終了\r\r'
  ].join('');
  const encoded = new TextEncoder().encode(fixture);
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, 'https://example.test/captions');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers.Accept, 'text/event-stream');
    return new Response(new ReadableStream({
      start(controller) {
        for (let index = 0; index < encoded.length; index += 3) {
          controller.enqueue(encoded.slice(index, index + 3));
        }
        controller.close();
      }
    }), { headers: { 'content-type': 'text/event-stream; charset=utf-8' } });
  });
  const cues = [];
  await followCaptionFeed('https://example.test/captions', { onCue: cue => cues.push(cue) });
  assert.equal(cues.length, 3);
  assert.ok(cues.every(cue => Number.isFinite(cue.receivedAt)));
  assert.deepEqual(cues.map(({ receivedAt, ...cue }) => cue), [
    { id: 'row-4', start: 1.23, end: 3.01, text: '字幕の開始', videoId },
    { id: 'live-1', start: null, end: null, text: '次の\n字幕です。', videoId: null },
    { id: 'live-4', start: null, end: null, text: '終了', videoId: null }
  ]);
});

test('SSE abort stops delivery and cancels its open stream', async (t) => {
  const controller = new AbortController();
  let canceled = false;
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(stream) {
      stream.enqueue(new TextEncoder().encode('data: 配信です\n\ndata: 届かない\n\n'));
    },
    cancel() { canceled = true; }
  }), { headers: { 'content-type': 'text/event-stream' } }));
  const cues = [];
  await followCaptionFeed('https://example.test/captions', {
    signal: controller.signal,
    onCue(cue) {
      cues.push(cue.text);
      controller.abort();
    }
  });
  assert.deepEqual(cues, ['配信です']);
  assert.equal(canceled, true);
});

test('SSE rejects insecure or wrong-content feeds', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('<html>Error page</html>', {
    headers: { 'content-type': 'text/html' }
  }));
  const handlers = { onCue() { assert.fail('no caption should be delivered'); } };
  await assert.rejects(followCaptionFeed('http://example.test/captions', handlers), /HTTPS/);
  await assert.rejects(followCaptionFeed('https://example.test/captions', handlers), /SSE/);
});
