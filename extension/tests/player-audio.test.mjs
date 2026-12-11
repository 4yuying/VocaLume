import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../player-audio.js', import.meta.url), 'utf8');

/** The script's helpers, loaded the way Chrome loads a content script, with a page and extension when given. */
function load(extra = {}) {
 const context = {Float32Array, Uint8Array, btoa, atob, Promise, setTimeout, clearTimeout, setInterval, clearInterval, ...extra};
 context.window = context;
 context.top = context;
 context.globalThis = context;
 vm.createContext(context);
 vm.runInContext(source, context);
 return context;
}
const {createDownsampler, encodeSamples, createPlayerAudio, SAMPLE_RATE, CHUNK_SAMPLES} = load().VocaLumePlayerAudio;
const decode = text => new Float32Array(Uint8Array.from(atob(text), c => c.charCodeAt(0)).buffer);
const settle = () => new Promise(resolve => setImmediate(resolve));

/** Sound frames the way MediaStreamTrackProcessor gives them. */
function frame(channels, rate = 48000) {
 return {numberOfFrames: channels[0].length, numberOfChannels: channels.length, sampleRate: rate, closed: false,
  copyTo(target, {planeIndex}) { target.set(channels[planeIndex]); }, close() { this.closed = true; }};
}

/** A YouTube player whose copied sound yields the given frames, then waits like a paused video. */
function fakePage(frames) {
 const page = {captured: 0, cancelled: 0, posted: [], disconnected: 0, framesSeen: [], trackStopped: 0};
 const video = {captureStream() {
  page.captured++;
  const track = {readyState: 'live', stop() { page.trackStopped++; }};
  return {getAudioTracks: () => [track]};
 }};
 page.video = video;
 class Processor {
  constructor() {
   const queue = [...frames];
   let release;
   this.readable = {getReader: () => ({
    read: () => queue.length ? Promise.resolve({value: (page.framesSeen.push(queue[0]), queue.shift()), done: false})
     : new Promise(resolve => { release = () => resolve({done: true}); }),
    cancel: () => { page.cancelled++; release?.(); return Promise.resolve(); }
   })};
  }
 }
 const port = {postMessage: message => page.posted.push(message), disconnect: () => { page.disconnected++; },
  onDisconnect: {addListener: listener => { page.dropPort = listener; }}};
 page.options = {
  findVideo: () => page.video,
  connect: () => port,
  Processor,
  wait: () => settle(),
  every: (task) => { page.check = task; return () => { page.check = null; }; }
 };
 return page;
}

test('downmixes and resamples any rate to 16 kHz mono', () => {
 const out = [];
 const downsample = createDownsampler(SAMPLE_RATE);
 downsample([new Float32Array(4800).fill(0.6), new Float32Array(4800).fill(0.2)], 48000, value => out.push(value));
 assert.equal(out.length, 1600);
 assert.ok(out.every(value => Math.abs(value - 0.4) < 1e-6));
 const cd = [];
 createDownsampler(SAMPLE_RATE)([new Float32Array(44100).fill(0.1)], 44100, value => cd.push(value));
 assert.ok(Math.abs(cd.length - SAMPLE_RATE) <= 1, String(cd.length));
});

test('encodes float samples as the bytes the App reads', () => {
 assert.deepEqual(Array.from(decode(encodeSamples(new Float32Array([0, 0.5, -0.25])))), [0, 0.5, -0.25]);
});

test('sends the player\'s sound in short pieces while started, and nothing after it stops', async () => {
 const page = fakePage([frame([new Float32Array(4800).fill(0.25)]), frame([new Float32Array(4800).fill(0.5)])]);
 const player = createPlayerAudio(page.options);
 player.start();
 await settle();await settle();
 assert.equal(page.captured, 1, 'a copy of the player\'s sound, not tab capture');
 // Two frames of 0.1 s at 48 kHz: 3200 samples at 16 kHz.
 assert.equal(page.posted.length, 3200 / CHUNK_SAMPLES);
 assert.equal(decode(page.posted[0].audio).length, CHUNK_SAMPLES);
 assert.ok(decode(page.posted.at(-1).audio).every(value => Math.abs(value - 0.5) < 1e-6));
 assert.ok(page.framesSeen.every(item => item.closed), 'every frame is released');
 player.stop();
 await settle();
 assert.equal(player.active, false);
 assert.equal(page.cancelled, 1);
 assert.equal(page.disconnected, 1);
 assert.equal(page.trackStopped, 1, 'the copy ends; the video itself is untouched');
});

test('follows YouTube to a new video element', async () => {
 const page = fakePage([]);
 const player = createPlayerAudio(page.options);
 player.start();
 await settle();
 assert.equal(page.captured, 1);
 page.video = {captureStream: page.video.captureStream};
 page.check();
 await settle();await settle();
 assert.equal(page.captured, 2);
 player.stop();
});

test('a player whose sound cannot be copied says so, so the App falls back to the whole Mac', async () => {
 const missing = fakePage([]);
 createPlayerAudio({...missing.options, Processor: undefined}).start();
 assert.equal(JSON.stringify(missing.posted), '[{"unavailable":true}]');
 const protectedVideo = fakePage([]);
 protectedVideo.video = {captureStream() { throw new Error('NotSupportedError'); }};
 createPlayerAudio(protectedVideo.options).start();
 await settle();
 assert.equal(JSON.stringify(protectedVideo.posted), '[{"unavailable":true}]');
});

test('stops when the extension goes away', async () => {
 const page = fakePage([]);
 const player = createPlayerAudio(page.options);
 player.start();
 await settle();
 page.dropPort();
 await settle();
 assert.equal(player.active, false);
 assert.equal(page.cancelled, 1);
});

test('in the page: starts and stops on the extension\'s word, and only in the top frame', async () => {
 let onMessage;
 const connected = [];
 const chrome = {runtime: {
  onMessage: {addListener: listener => { onMessage = listener; }},
  sendMessage: async () => ({ok: true, text: {on: false}}),
  connect: info => { connected.push(info.name); return {postMessage() {}, disconnect() {}, onDisconnect: {addListener() {}}}; }
 }};
 const page = load({chrome, document: {querySelector: () => null}, addEventListener() {}, MediaStreamTrackProcessor: class {}});
 await settle();
 assert.equal(connected.length, 0);
 onMessage({type: 'player-audio', on: true});
 assert.deepEqual(connected, ['player-audio']);
 onMessage({type: 'player-audio', on: false});
 assert.ok(page.VocaLumePlayerAudio);
 // Inside an embedded frame it never listens.
 onMessage = undefined;
 const frameContext = {chrome, Float32Array, Uint8Array, btoa, Promise, setTimeout, clearTimeout};
 frameContext.window = frameContext;
 frameContext.top = {};
 frameContext.globalThis = frameContext;
 vm.createContext(frameContext);
 vm.runInContext(source, frameContext);
 assert.equal(onMessage, undefined);
});

test('holds the sound back while skip says so (an ad, or a muted player when asked), and sends again after', async () => {
 const page = fakePage([frame([new Float32Array(4800).fill(0.1)]), frame([new Float32Array(4800).fill(0.2)]), frame([new Float32Array(4800).fill(0.3)])]);
 let skipping = false;
 const player = createPlayerAudio({...page.options, skip: video => { assert.equal(video, page.video); const now = skipping; skipping = !skipping; return now; }});
 player.start();
 await settle();await settle();
 // Frames 1 and 3 are sent, frame 2 is held back: each 0.1 s frame is 1600 samples at 16 kHz.
 assert.equal(page.posted.length, 2 * 1600 / CHUNK_SAMPLES);
 assert.ok(page.posted.every(message => !decode(message.audio).some(value => Math.abs(value - 0.2) < 1e-6)));
 assert.ok(page.framesSeen.every(item => item.closed), 'held-back frames are released too');
 player.stop();
});

test('a copy-protected video: told once per page, nothing sent, no fallback to the whole computer, and a later video is heard', async () => {
 const page = fakePage([frame([new Float32Array(4800).fill(0.5)])]);
 const notices = [];
 let key = 'https://www.youtube.com/watch?v=movie', protectedNow = true;
 const capture = page.video.captureStream;
 page.video = {captureStream() { if (protectedNow) { const error = new Error('Stream capture not supported with EME'); error.name = 'NotSupportedError'; throw error; } return capture(); }};
 const player = createPlayerAudio({...page.options, notify: kind => notices.push(kind), pageKey: () => key});
 player.start();
 for (let i = 0; i < 5; i++) await settle();
 assert.deepEqual(notices, ['protected'], 'once, though it keeps checking');
 assert.equal(page.posted.length, 0, 'no sound and no fallback message');
 key = 'https://www.youtube.com/watch?v=movie2';
 await settle();await settle();
 assert.deepEqual(notices, ['protected', 'protected'], 'told again on the next protected page');
 protectedNow = false;
 for (let i = 0; i < 4; i++) await settle();
 assert.equal(page.posted.length, 1600 / CHUNK_SAMPLES, 'an ordinary video plays: its sound is sent');
 assert.ok(page.posted.every(message => typeof message.audio === 'string'));
 player.stop();
});

test('other failures fall back to the whole computer and tell the viewer', async () => {
 for (const make of [
  page => ({...page.options, Processor: undefined}),
  page => { page.video = {captureStream() { const error = new Error('cross-origin'); error.name = 'SecurityError'; throw error; }}; return page.options; }
 ]) {
  const page = fakePage([]);
  const notices = [];
  createPlayerAudio({...make(page), notify: kind => notices.push(kind)}).start();
  await settle();
  assert.equal(JSON.stringify(page.posted), '[{"unavailable":true}]');
  assert.deepEqual(notices, ['fallback']);
 }
});

test('in the page: nothing is sent during a YouTube ad, or while muted when the viewer chose that', async () => {
 const frames = [];
 let wake = null;
 class Processor {
  constructor() {
   this.readable = {getReader: () => ({
    read: () => frames.length ? Promise.resolve({value: frames.shift(), done: false})
     : new Promise(resolve => { wake = () => { wake = null; resolve(frames.length ? {value: frames.shift(), done: false} : {done: true}); }; }),
    cancel: () => { wake?.(); return Promise.resolve(); }
   })};
  }
 }
 const push = () => { frames.push(frame([new Float32Array(4800).fill(0.3)])); wake?.(); };
 let ad = false, storageChanged, onMessage;
 const posted = [];
 const playerElement = {classList: {contains: name => ad && name === 'ad-showing'}};
 const track = {readyState: 'live', stop() {}};
 const video = {muted: false, volume: 1, closest: selector => selector === '#movie_player' ? playerElement : null, captureStream: () => ({getAudioTracks: () => [track]})};
 const chrome = {
  runtime: {id: 'test', onMessage: {addListener: listener => { onMessage = listener; }}, sendMessage: async () => ({ok: true, text: {on: false}}),
   connect: () => ({postMessage: message => posted.push(message), disconnect() {}, onDisconnect: {addListener() {}}})},
  storage: {local: {get: async () => ({pauseWhenMuted: true})}, onChanged: {addListener: listener => { storageChanged = listener; }}}
 };
 const intervals = [];
 const context = {chrome, document: {querySelector: () => video}, location: {href: 'https://www.youtube.com/watch?v=a'}, addEventListener() {},
  MediaStreamTrackProcessor: Processor, setInterval: () => intervals.push(1), clearInterval() {}};
 const page = load(context);
 vm.runInContext(fs.readFileSync(new URL('../extension-context.js', import.meta.url), 'utf8'), page);
 // Run the page script again now that the extension guard exists, as Chrome does (it loads first).
 vm.runInContext(source, page);
 await settle();
 onMessage({type: 'player-audio', on: true});
 const sentAfter = async () => { const before = posted.length; push(); await settle();await settle(); return posted.length - before; };
 assert.equal(await sentAfter(), 2, 'the video\'s sound is sent');
 ad = true;
 assert.equal(await sentAfter(), 0, 'not during an ad');
 ad = false;
 video.muted = true;
 assert.equal(await sentAfter(), 0, 'not while muted, as chosen');
 video.muted = false; video.volume = 0;
 assert.equal(await sentAfter(), 0, 'volume 0 counts as muted');
 storageChanged({pauseWhenMuted: {newValue: false}}, 'local');
 assert.equal(await sentAfter(), 2, 'with the option off, muted video is still translated');
 onMessage({type: 'player-audio', on: false});
});
