// While VocaLume shows captions in this YouTube player (YouTube CC with the
// desktop App), this page sends a copy of the player's own sound to the App, so
// the App translates only the video being watched: not other tabs, apps or
// notifications. The copy comes from the video element itself
// (HTMLMediaElement.captureStream), so nothing is muted for the viewer, no tab
// is captured, and fullscreen is untouched.
(() => {
 /** The App reads 16 kHz mono sound. */
 const SAMPLE_RATE = 16000;
 /** One message per 50 ms of sound: short pieces keep the captions close to the speech. */
 const CHUNK_SAMPLES = 800;
 /** How often to look again for the player, its sound, or a new video element. */
 const RETRY_MS = 1000;
 const BASE64_BLOCK = 8192;
 /** Chrome refuses to copy the sound of copy-protected (EME) video with this error. */
 const PROTECTED_ERROR = 'NotSupportedError';
 /** Saved choice: send nothing while YouTube is muted or at volume 0. */
 const PAUSE_WHEN_MUTED_KEY = 'pauseWhenMuted';

 /**
  * Mono sound at outRate from any number of channels at any rate. Each output
  * sample is the average of the input it spans: a simple low-pass and resample in one.
  */
 function createDownsampler(outRate) {
  let sum = 0, count = 0, span = 0;
  return (channels, inRate, emit) => {
   if (!channels.length || !(inRate > 0)) return;
   const step = inRate / outRate, frames = channels[0].length;
   for (let i = 0; i < frames; i++) {
    let value = 0;
    for (const channel of channels) value += channel[i];
    sum += value / channels.length; count++; span++;
    if (span >= step) { emit(sum / count); sum = 0; count = 0; span -= step; }
   }
  };
 }

 /** Float samples as base64 bytes, the format the App reads. */
 function encodeSamples(samples) {
  const bytes = new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength);
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_BLOCK) binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_BLOCK));
  return btoa(binary);
 }

 /**
  * Sends the player's sound while started. findVideo returns the current video
  * element; connect opens a channel to the extension; Processor is
  * MediaStreamTrackProcessor. skip(video) holds the sound back (an ad, or a
  * muted player when the viewer asked for that); notify reports 'protected' or
  * 'fallback' to the viewer, once per page (pageKey) for 'protected'.
  */
 function createPlayerAudio({findVideo, connect, Processor, wait, every, skip = () => false, notify = () => {}, pageKey = () => ''}) {
  let wanted = false, run = 0, port = null, reader = null, noticed = null;
  const chunk = new Float32Array(CHUNK_SAMPLES);
  let filled = 0;
  const downsample = createDownsampler(SAMPLE_RATE);
  const emit = value => {
   chunk[filled++] = value;
   if (filled < CHUNK_SAMPLES) return;
   filled = 0;
   try { port?.postMessage({audio: encodeSamples(chunk.slice())}); } catch { stop(); }
  };
  const feed = frame => {
   const planes = [];
   for (let channel = 0; channel < frame.numberOfChannels; channel++) {
    const plane = new Float32Array(frame.numberOfFrames);
    frame.copyTo(plane, {planeIndex: channel, format: 'f32-planar'});
    planes.push(plane);
   }
   downsample(planes, frame.sampleRate, emit);
  };
  // Not a protected video, but this player's sound cannot be copied: the App
  // listens to the whole computer instead, and the viewer is told.
  const fallBack = () => {
   try { port?.postMessage({unavailable: true}); } catch {}
   notify('fallback');
  };
  const audioTrack = async (stream, token) => {
   const track = stream.getAudioTracks()[0];
   if (track || !wanted || token !== run) return track;
   // The video is still loading its sound.
   await wait(RETRY_MS);
   return stream.getAudioTracks()[0];
  };
  async function capture(token) {
   while (wanted && token === run) {
    const video = findVideo();
    if (!video) { await wait(RETRY_MS); continue; }
    let stream;
    try { stream = video.captureStream(); }
    catch (error) {
     if (error?.name !== PROTECTED_ERROR) { fallBack(); return; }
     // Copy-protected video: VocaLume respects the protection and does not
     // translate it, not even by listening to the whole computer instead. The
     // App hears nothing until a video it may hear plays.
     const key = pageKey();
     if (noticed !== key) { noticed = key; notify('protected'); }
     await wait(RETRY_MS);
     continue;
    }
    const track = await audioTrack(stream, token);
    if (!track) { await wait(RETRY_MS); continue; }
    const current = new Processor({track}).readable.getReader();
    reader = current;
    // A paused video sends nothing; a new video element or ended sound starts over.
    const stopWatching = every(() => {
     if (!wanted || token !== run || findVideo() !== video || track.readyState === 'ended') current.cancel().catch(() => {});
    }, RETRY_MS);
    try {
     for (;;) {
      const {value, done} = await current.read();
      if (done) break;
      try { if (wanted && token === run && !skip(video)) feed(value); } finally { value.close(); }
     }
    } catch {
     // Cancelled, or the sound ended.
    } finally {
     stopWatching();
     if (reader === current) reader = null;
     track.stop();
    }
   }
  }
  function stop() {
   if (!wanted) return;
   wanted = false; run++; filled = 0; noticed = null;
   reader?.cancel().catch(() => {});
   const open = port;
   port = null;
   try { open?.disconnect(); } catch {}
  }
  return {
   start() {
    if (wanted) return;
    try { port = connect(); } catch { return; }
    wanted = true; filled = 0;
    port.onDisconnect?.addListener?.(() => { port = null; stop(); });
    if (typeof Processor !== 'function') { fallBack(); return; }
    void capture(++run);
   },
   stop,
   get active() { return wanted; }
  };
 }

 let noticeHandler = null;
 globalThis.VocaLumePlayerAudio = {
  createDownsampler, encodeSamples, createPlayerAudio, SAMPLE_RATE, CHUNK_SAMPLES,
  /** The player's settings show these notices inside the player, where fullscreen sees them. */
  onNotice(handler) { noticeHandler = typeof handler === 'function' ? handler : null; }
 };

 if (window.top !== window || !globalThis.chrome?.runtime?.onMessage) return;
 const extension = globalThis.VocaLumeExtension;
 let pauseWhenMuted = false;
 void Promise.resolve(extension?.get?.(PAUSE_WHEN_MUTED_KEY))
  .then(saved => { pauseWhenMuted = saved?.[PAUSE_WHEN_MUTED_KEY] === true; }, () => {});
 try {
  chrome.storage?.onChanged?.addListener((changes, area) => {
   if (area === 'local' && changes[PAUSE_WHEN_MUTED_KEY]) pauseWhenMuted = changes[PAUSE_WHEN_MUTED_KEY].newValue === true;
  });
 } catch {}
 // YouTube marks its player with this class while an ad plays in it.
 const adShowing = video => Boolean(video.closest?.('#movie_player')?.classList?.contains('ad-showing'));
 const player = createPlayerAudio({
  findVideo: () => document.querySelector('#movie_player video.html5-main-video') || document.querySelector('#movie_player video'),
  connect: () => chrome.runtime.connect({name: 'player-audio'}),
  Processor: globalThis.MediaStreamTrackProcessor,
  wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
  every: (task, ms) => { const timer = setInterval(task, ms); return () => clearInterval(timer); },
  skip: video => adShowing(video) || (pauseWhenMuted && (video.muted || video.volume === 0)),
  notify: kind => noticeHandler?.(kind),
  pageKey: () => location.href
 });
 const apply = on => { if (on && extension?.alive?.() !== false) player.start(); else player.stop(); };
 try {
  chrome.runtime.onMessage.addListener(message => {
   if (message?.type === 'player-audio') apply(message.on === true);
  });
 } catch {}
 // A page opened or reloaded while its captions already show picks up at once.
 void (extension?.call?.(() => chrome.runtime.sendMessage({type: 'player-audio-state'}), null) ?? Promise.resolve(null))
  .then(reply => { if (reply?.ok && reply.text?.on === true) apply(true); });
 addEventListener('pagehide', () => player.stop());
})();
