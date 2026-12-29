import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KoreanCaptionDecoder } from '../korean-zipformer.mjs';

test('Korean speech snapshots append only the new samples and finalize once', () => {
  const streams = [];
  const recognizer = {
    createStream() {
      const stream = {
        lengths: [],
        acceptWaveform(rate, samples) {
          assert.equal(rate, 16000);
          this.lengths.push(samples.length);
          this.ready = true;
        },
        inputFinished() { this.finished = true; },
        free() { this.freed = true; },
      };
      streams.push(stream);
      return stream;
    },
    isReady: stream => stream.ready,
    decode: stream => { stream.ready = false; },
    getResult: stream => ({ text: stream.finished ? '안녕하세요' : '안녕' }),
  };
  const decoder = new KoreanCaptionDecoder(recognizer);
  const partials = [];
  const partial = text => partials.push(text);
  const cue = { segment: '0:1', captureStartSample: 100 };
  assert.equal(decoder.decode({ ...cue, audio: new Float32Array(400) }, partial), '안녕');
  assert.equal(decoder.decode({ ...cue, audio: new Float32Array(800), final: true }, partial), '안녕하세요');
  assert.deepEqual(streams[0].lengths, [400, 400, 20480]);
  assert.equal(streams[0].freed, true);
  assert.equal(partials.at(-1), '안녕하세요');
  decoder.decode({ ...cue, segment: '0:2', audio: new Float32Array(600) }, partial);
  decoder.decode({ ...cue, segment: '0:2', audio: new Float32Array(200) }, partial);
  assert.equal(streams[1].freed, true);
  assert.deepEqual(streams[2].lengths, [200]);
  decoder.reset();
});

test('Korean snapshots preserve the unconsumed suffix and reset at window and epoch boundaries', () => {
  const streams = [];
  const decoder = new KoreanCaptionDecoder({
    createStream() {
      const calls = [];
      streams.push(calls);
      return {
        acceptWaveform(rate, samples) {
          assert.equal(rate, 16000);
          if (samples.length === 20480 && samples.every(value => value === 0)) calls.push('silence');
          else calls.push([...samples]);
        },
        inputFinished() { calls.push('finish'); },
        free() { calls.push('free'); },
      };
    },
    isReady: () => false,
    getResult: () => ({ text: '' }),
  });
  const send = (segment, captureStartSample, samples, final = false) => decoder.decode({
    segment, captureStartSample, audio: Float32Array.from(samples), final,
  }, () => {});
  send('1:1', 10, [1, 2]);
  send('1:1', 10, [1, 2]);
  send('1:1', 10, [1, 2, 3]);
  send('1:1', 11, [2, 3, 4]);
  send('2:1', 11, [5, 6, 7]);
  send('2:1', 11, [5, 6, 7], true);
  send('2:1', 11, [8], true);
  assert.deepEqual(streams, [
    [[1, 2], [3], 'free'],
    [[2, 3, 4], 'free'],
    [[5, 6, 7], 'silence', 'finish', 'free'],
    [[8], 'silence', 'finish', 'free'],
  ]);
});
