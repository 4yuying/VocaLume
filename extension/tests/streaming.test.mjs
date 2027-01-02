import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PcmRing,Resampler,SpeechWindows,SpeechGain,Agreement,DecodeQueue,Measurements,trimOverlap} from '../streaming.mjs';
test('snapshots own exactly their requested prefix across a wrap and after clear',()=>{
 const ring=new PcmRing(6);
 ring.push(Float32Array.of(1,2,3,4,5));
 ring.push(Float32Array.of(6,7,8));
 const cut=ring.snapshot(5,4);
 assert.equal(cut.byteLength,cut.buffer.byteLength);
 assert.deepEqual(ring.snapshot(10),Float32Array.of(3,4,5,6,7,8));
 assert.deepEqual(ring.snapshot(3,5),Float32Array.of(0,0,6,7,8));
 ring.clear();
 ring.push(Float32Array.of(9));
 assert.deepEqual(ring.snapshot(5,3),Float32Array.of(0,0,9));
 assert.deepEqual(cut,Float32Array.of(4,5,6,7));
});
test('an onset at sample zero remains the first voiced sample when closing a caption',()=>{
 for(const lead of [0,1,2,4]){
  const windows=new SpeechWindows({shortCues:true});
  for(let i=0;i<lead;i++)windows.push(new Float32Array(512),0);
  for(let i=0;i<15;i++)windows.push(new Float32Array(512).fill(.01),.9);
  const preview=windows.job(false,false),final=windows.endAt(windows.clock);
  assert.equal(preview.speechStartSample,lead*512);
  assert.equal(final.speechStartSample,preview.speechStartSample);
  assert.equal(final.lastSpeechSample,preview.lastSpeechSample);
  assert.deepEqual(final.audio,preview.audio);
 }
});
test('gain preserves digital silence and bounds low-volume amplification',()=>{
 const gain=new SpeechGain();assert.ok(gain.push(new Float32Array(512)).every(x=>x===0));
 let out;for(let i=0;i<30;i++)out=gain.push(new Float32Array(512).fill(.001));
 assert.ok(out[0]>.01&&out[0]<=.012001);
 assert.ok(gain.push(new Float32Array(512).fill(.9)).every(x=>Math.abs(x)<=1));
});
test('rolling gain keeps the exact waveform through short frames, zeros and clipping',()=>{
 const actual=new SpeechGain();
 let gain=1;
 for(let n=0;n<160;n++){
  const length=[1,128,511,512,513][n%5];
  const input=Float32Array.from({length},(_,i)=>n%7===0?-0:Math.sin(i*n+1)*[.00000001,.01,.1,1.4][n%4]);
  let energy=0;for(const value of input)energy+=value*value;
  const rms=Math.sqrt(energy/length);
  gain+=.2*((rms>1e-5?Math.max(1,Math.min(12,.06/rms)):1)-gain);
  const expected=input.map(x=>Math.max(-1,Math.min(1,x*gain)));
  const output=actual.push(input,n%2?input:new Float32Array(length));
  assert.equal(actual.gain,gain);
  assert.deepEqual(new Uint32Array(output.buffer),new Uint32Array(expected.buffer));
 }
});
test('in-place silence decays gain and preserves signed zeros before the next voice',()=>{
 const live=new SpeechGain(),copy=new SpeechGain();
 for(const value of [.001,0,-0,2**-149,.003,.9]){
  const input=new Float32Array(512).fill(value),actual=input.slice(),expected=new Float32Array(512).fill(1);
  copy.push(input,expected);
  assert.equal(live.push(actual,actual),actual);
  assert.deepEqual(new Uint32Array(actual.buffer),new Uint32Array(expected.buffer));
  assert.equal(live.gain,copy.gain);
 }
});
test('48 kHz whole samples retain silent boundaries and carry without fractional splits',t=>{
 const r=new Resampler(48000),pcm=Float32Array.of(77,-0,0,0,1,-1,2**-120,.5,-.25,.125,-.625,77);
 const packets=[pcm.subarray(1,3),pcm.subarray(3,6),pcm.subarray(6,11)];
 const samples=[],state=[];
 const min=t.mock.method(Math,'min');
 try{
  for(const packet of packets){
   samples.push(...r.push(packet,true));
   state.push([samples.length,r.sum,r.weight,r.remaining]);
  }
 }finally{min.mock.restore();}
 assert.equal(min.mock.callCount(),0);
 assert.deepEqual(state,[[0,0,2,1],[1,0,2,1],[3,-.625,1,2]]);
 assert.deepEqual(new Uint32Array(Float32Array.from(samples).buffer),new Uint32Array(Float32Array.of(0,2**-120/3,.125).buffer));
});
test('fractional splits preserve weight across tiny packets and reset clears the tail',()=>{
 const r=new Resampler(24000);
 const out=[];
 for(const x of [1,0,-1,.5,.25,-.75])out.push(...r.push(Float32Array.of(x),true));
 assert.deepEqual(Float32Array.from(out),Float32Array.of(2/3,-2/3,5/12,-5/12));
 assert.deepEqual(r.push(Float32Array.of(1),true),new Float32Array(0));
 r.reset();
 assert.deepEqual(r.push(Float32Array.of(.25,.25),true),Float32Array.of(.25));
});
test('borrowed samples can be sent straight back without overwriting the input',()=>{
 const r=new Resampler(48000);
 const a=r.push(Float32Array.from({length:128},(_,i)=>i%2?1:-1),true);
 const saved=a.slice(),b=r.push(a,true);
 assert.notEqual(a.buffer,b.buffer);
 assert.deepEqual(a,saved);
 assert.equal(a.length,42);
 assert.equal(b.length,14);
 assert.equal(r.weight,2);
});
test('resampling across arbitrary block boundaries preserves clock and amplitude',()=>{
 for(const rate of [44100,48000]){
  const r=new Resampler(rate);let out=[];
  for(let i=0;i<rate;i+=2048)out.push(...r.push(new Float32Array(Math.min(2048,rate-i)).fill(.12)));
  assert.equal(out.length,16000);assert.ok(out.every(x=>Math.abs(x-.12)<1e-6));
 }
});
test('non-speech never emits, including loud non-speech; short speech ends promptly',()=>{
 const w=new SpeechWindows(),frame=new Float32Array(512).fill(.8);
 for(let i=0;i<1000;i++)assert.equal(w.push(frame,.01),null);
 const jobs=[];for(let i=0;i<15;i++){const j=w.push(frame,.9);if(j)jobs.push(j);}
 for(let i=0;i<20;i++){const j=w.push(frame,.01);if(j)jobs.push(j);}
 assert.ok(jobs.at(-1).final);assert.ok(jobs.at(-1).voicedSeconds>=.4);
});
test('clear speech gets a rolling hypothesis near 500ms while weak speech keeps the accuracy guard',()=>{
 const frame=new Float32Array(512).fill(.2),clear=new SpeechWindows();let first=null,frames=0;
 for(;frames<30&&!first;frames++)first=clear.push(frame,.9,.5);
 assert.ok(first);assert.equal(first.final,false);assert.ok(frames*512/16000<=.55);
 const weak=new SpeechWindows();let guarded=null,weakFrames=0;
 for(;weakFrames<30&&!guarded;weakFrames++)guarded=weak.push(frame,weakFrames<2?.9:.2,.5);
 assert.ok(guarded);assert.ok(weakFrames*512/16000>=.64);
});
test('continuous speech bounded with real overlapping samples and increasing times',()=>{
 const w=new SpeechWindows(),jobs=[];
 for(let i=0;i<600;i++){const j=w.push(new Float32Array(512).fill(i),.9);if(j)jobs.push(j);}
 assert.ok(jobs.every(j=>j.audio.length<=80512));
 const final=jobs.find(j=>j.final),next=jobs.find(j=>j.id===final.id+1);
 assert.ok(next.overlap);assert.ok(next.startSample<final.endSample);
 assert.equal(next.audio[0],final.audio[final.audio.length-16384]);
});
test('rolling admission skips busy and unchanged speech windows while final PCM keeps leading and trailing samples',()=>{
 const windows=new SpeechWindows({shortCues:true});
 const reused=new Float32Array(512);
 const feed=(value,probability,allowPreview=true)=>windows.push(reused.fill(value),probability,.5,allowPreview);
 for(let i=1;i<=18;i++)assert.equal(feed(-i,0,false),null);
 for(let i=0;i<24;i++)assert.equal(feed(.25,.9,false),null);
 const preview=feed(.25,.9);
 assert.ok(preview&&!preview.final);
 assert.equal(preview.audio[0],-5);
 for(let i=0;i<19;i++)assert.equal(feed(0,0),null);
 assert.equal(feed(.125,.9),null,'one new frame should not cause a second snapshot');
 let final;
 for(let i=0;i<44&&!final;i++)final=feed(0,0,false);
 assert.ok(final?.final);
 assert.equal(final.audio[0],-5);
 assert.equal(final.audio[(14+25+19)*512],.125);
 assert.equal(preview.audio.at(-1),.25,'an already transferred preview owns its PCM');
});
test('an overlap-only segment cannot carry older words into the next cut',()=>{
 const a=new Agreement();
 const full='これは大丈夫。';
 a.accept(full,{id:1,sampleCount:80000,final:true});
 assert.equal(a.accept('大丈夫。',{id:2,sampleCount:144000,overlap:true,final:true}),null);
 const next={id:3,sampleCount:208000,overlap:true};
 assert.equal(a.preview('大丈夫、次です。',next)?.text,'次です。','the adjacent overlap still counts');
 assert.equal(a.preview(full,next)?.text,full);
 assert.equal(a.accept(full,{...next,final:true})?.text,full);
});
test('local agreement confirms prefixes and rejects out-of-order revisions',()=>{
 assert.equal(trimOverlap('ありがとうございます。','ありがとうございます、またね'),'またね');
 const a=new Agreement();
 assert.equal(a.accept('今日はみんな',{id:1,sampleCount:10}).stableText,'');
 assert.equal(a.accept('今日はみんな来てくれて',{id:1,sampleCount:20}).stableText,'今日はみんな');
 assert.equal(a.accept('古い',{id:1,sampleCount:10}),null);
 assert.equal(a.accept('今日はありがとう',{id:1,sampleCount:30,final:true}).provisional,false);
 assert.equal(a.accept('ありがとうまたね',{id:2,sampleCount:40,overlap:true}).text,'またね');
 assert.equal(a.accept('ありがとう',{id:3,sampleCount:50}).text,'ありがとう');
});
test('overlap cannot leave a punctuation-only cue or discard a new short sound',()=>{
 const a=new Agreement();
 a.accept('これは大丈夫！',{id:1,sampleCount:100,final:true});
 const next={id:2,sampleCount:120,overlap:true};
 assert.equal(a.preview('大丈夫！',next),null);
 assert.equal(a.accept('大丈夫！？',next),null);
 assert.equal(a.accept('大丈夫、ドン！',{...next,sampleCount:140,final:true}).text,'ドン！');
 assert.equal(a.accept('ドン！',{id:3,sampleCount:160,final:true}).text,'ドン！');
});

test('decode queue retains final followed by latest partial with bounded overload',()=>{
 const q=new DecodeQueue();q.push({id:1,final:true});q.push({id:2});q.push({id:2,revision:2});
 assert.equal(q.shift().id,1);assert.equal(q.shift().revision,2);
 for(let i=0;i<100;i++)q.push({id:i});assert.equal(q.jobs.length,2);assert.equal(q.dropped,98);
});
test('latency measurements are bounded and report distributions',()=>{
 const m=new Measurements();for(let i=0;i<200;i++)m.add('decode',i);
 assert.equal(m.summary().decode.count,120);assert.ok(m.summary().decode.p95>180);
});

test('sentence mode joins breathing pauses and waits longer after a hanging clause',()=>{
 const w=new SpeechWindows();w.sentenceMode=true;w.maxSamples=320000;
 const frame=new Float32Array(512);const output=[];
 for(let i=0;i<35;i++){const j=w.push(frame,.9);if(j)output.push(j);}
 for(let i=0;i<24;i++){const j=w.push(frame,0);if(j)output.push(j);}
 assert.equal(output.some(j=>j.final),false,'768 ms breathing pause keeps the utterance open');
 for(let i=0;i<20;i++)w.push(frame,.9);
 w.hint('そう思うけど。',w.utterance);
 for(let i=0;i<30;i++)assert.notEqual(w.push(frame,0)?.final,true);
 w.hint('そう思います。',w.utterance);
 assert.equal(w.push(frame,0)?.final,true);
});

test('short desktop cues finalize continuous speech within eight seconds without losing or repeating audio',()=>{
 const w=new SpeechWindows({shortCues:true}),finals=[];
 for(let i=0;i<1000;i++){
  const job=w.push(new Float32Array(512).fill(i+1),.9);
  if(job?.final)finals.push(job);
 }
 const tail=w.finish();if(tail)finals.push(tail);
 assert.ok(finals.length>=4);
 assert.ok(finals.every(j=>j.audio.length<=128000));
 assert.ok(finals.every(j=>!j.overlap));
 const audio=finals.flatMap(j=>Array.from(j.audio));
 assert.equal(audio.length,1000*512);
 for(let i=0;i<1000;i++)assert.equal(audio[i*512],i+1);
 assert.deepEqual(finals.map(j=>j.id),[1,2,3,4]);
});

test('short cues use a pause after four seconds but retain early breaths and unfinished clauses',()=>{
 const frame=new Float32Array(512),w=new SpeechWindows({shortCues:true});
 for(let i=0;i<35;i++)w.push(frame,.9);
 for(let i=0;i<24;i++)assert.notEqual(w.push(frame,0)?.final,true,'early breathing pause stays open');
 for(let i=0;i<80;i++)w.push(frame,.9);
 w.hint('そう思うけど。',w.utterance,w.id);
 for(let i=0;i<25;i++)assert.notEqual(w.push(frame,0)?.final,true,'hanging clause keeps its continuation');
 for(let i=0;i<20;i++)w.push(frame,.9);
 w.hint('そう思います。',w.utterance,w.id);
 let final;
 for(let i=0;i<16;i++){const job=w.push(frame,0);if(job?.final)final=job;}
 assert.ok(final,'complete clause publishes on a short pause instead of waiting 20 seconds');
 assert.ok(final.audio.length<128000);
});

test('a delayed recognition hint cannot split the next acoustic cue',()=>{
 const w=new SpeechWindows({shortCues:true}),frame=new Float32Array(512);
 for(let i=0;i<250;i++)w.push(frame,.9);
 assert.equal(w.id,2);
 for(let i=0;i<35;i++)w.push(frame,.9);
 w.hint('終わりました。',w.utterance,1);
 for(let i=0;i<32;i++)assert.notEqual(w.push(frame,0)?.final,true);
});

test('a short phrase-boundary pause in sustained speech does not force a mid-word eight-second cut',()=>{
 const w=new SpeechWindows({shortCues:true}),frame=new Float32Array(512);
 for(let i=0;i<146;i++)w.push(frame,.9);
 const finals=[];
 for(let i=0;i<6;i++){const job=w.push(frame,0);if(job?.final)finals.push(job);}
 assert.equal(finals.length,1);
 assert.ok(finals[0].endSample/16000<5);
 assert.equal(finals[0].utteranceEnd,false,'a short cue boundary is not a claim that the whole utterance ended');
});

test('a deferred packet preview consumes fresh speech once and never synthesizes an endpoint',()=>{
 const w=new SpeechWindows({shortCues:true}),frame=new Float32Array(512).fill(.6);
 assert.equal(w.packetPreview(),null);
 for(let i=0;i<68;i++)w.push(frame,.95,1,false);
 const first=w.packetPreview();
 assert.ok(first&&!first.final);
 assert.equal(first.sampleCount,68*512);
 assert.equal(w.packetPreview(),null);
 for(let i=0;i<6;i++)w.push(frame,.01,1,false);
 assert.equal(w.packetPreview(),null);
 for(let i=0;i<8;i++)w.push(frame,.95,1,false);
 assert.equal(w.packetPreview().sampleCount,82*512);
 assert.equal(w.finish().final,true);
 assert.equal(w.packetPreview(),null);
});

test('short cues keep soft starts after a pause without replaying the previous caption',()=>{
 const windows=new SpeechWindows({shortCues:true});
 const push=(value,p)=>windows.push(new Float32Array(512).fill(value),p);
 for(let i=0;i<18;i++)push(1,.9);
 const first=windows.finish();
 for(let i=0;i<22;i++)push(2,.08);
 for(let i=0;i<12;i++)push(3,.9);
 const next=windows.finish();
 assert.equal(next.startSample,first.endSample);
 assert.equal(next.audio[0],2);
 assert.ok(!next.audio.includes(1));
 assert.equal(next.speechSeconds,12*512/16000);
});

test('guided pause assigns a soft next onset once, without crossing into the last word',()=>{
 const windows=new SpeechWindows({shortCues:true});
 const push=(value,p)=>windows.push(new Float32Array(512).fill(value),p);
 for(let i=0;i<24;i++)push(1,.9);
 windows.hint('終わりました',1,1,24*512,{pauseSamples:7680});
 let first;
 for(let i=0;i<15;i++)first=push(2,.05);
 assert.ok(first?.final);
 assert.equal(first.lastSpeechSample,24*512);
 assert.ok(first.endSample>first.lastSpeechSample);
 for(let i=0;i<12;i++)push(3,.9);
 const next=windows.finish();
 assert.equal(next.startSample,first.endSample);
 assert.equal(next.audio[0],2);
 assert.ok(!next.audio.includes(1));
 assert.equal(first.audio.length+next.audio.length,51*512);
});

test('a measured closed turn can use a brief breath without losing the next onset',()=>{
 const withTurn=()=>{
  const w=new SpeechWindows({shortCues:true});
  for(let i=0;i<64;i++)w.push(new Float32Array(512).fill(.25),.92);
  return w;
 };
 const silence=w=>w.push(new Float32Array(512),0);
 const guide={pauseSamples:4800,closedTurn:true};
 for(const delay of [0,5,6,8]){
  const w=withTurn(),at=w.clock;
  for(let i=0;i<delay;i++)i<6?silence(w):w.push(new Float32Array(512).fill(.75),.9);
  let job=w.hint('もう試合の結果が出たからね',w.utterance,w.id,at,guide);
  for(let i=delay;i<6;i++)job=silence(w);
  assert.equal(job?.final,true);
  assert.equal(job.endSample,at+2048);
  assert.equal(job.audio.at(-1),0);
  for(let i=0;i<12;i++)w.push(new Float32Array(512).fill(.75),.95);
  const next=w.finish();
  assert.equal(next.startSample,job.endSample);
  assert.equal(next.audio.filter(n=>n===.75).length,(12+Math.max(delay-6,0))*512);
 }
 const interrupted=withTurn(),at=interrupted.clock;
 for(let i=0;i<4;i++)silence(interrupted);
 interrupted.push(new Float32Array(512),.8);
 for(let i=0;i<3;i++)silence(interrupted);
 assert.equal(interrupted.hint('まだ発話中',interrupted.utterance,interrupted.id,at,guide),undefined);
 assert.equal(interrupted.guidedPause,4800);
 for(const hint of [{pauseSamples:100},{pauseSamples:4800},{pauseSamples:100,closedTurn:true}]){
  const w=withTurn();
  w.hint('ここで少し待ってから',w.utterance,w.id,w.clock,hint);
  for(let i=0;i<6;i++)assert.notEqual(silence(w)?.final,true);
  assert.equal(w.guidedPause,4800);
 }
});

test('a short VAD tail is included and must be decoded, never mistaken for the next word',()=>{
 function start(){
  const w=new SpeechWindows({shortCues:true});
  for(let i=0;i<64;i++)w.push(new Float32Array(512).fill(.2),.91);
  w.hint('あの道なら近道だよね',w.utterance,w.id,w.clock,{closedTurn:true,pauseSamples:4800});
  return w;
 }
 for(const gap of [0,2])for(const tail of [4,10]){
  const w=start(),at=w.clock;
  for(let i=0;i<gap;i++)w.push(new Float32Array(512),.01);
  for(let i=0;i<tail;i++)w.push(new Float32Array(512).fill(.75),.90);
  let j;
  for(let i=0;i<6;i++)j=w.push(new Float32Array(512),.01);
  if(gap||tail>8)assert.notEqual(j?.final,true);
  else {
   assert.equal(j?.final,true);
   assert.equal(j.lastSpeechSample,at+tail*512);
   assert.equal(j.audio.filter(x=>x===.75).length,tail*512);
  }
 }
});

test('continuous final syllables behave the same on either side of an async preview reply',()=>{
 for(const at of [0,1,3,6,8,11,13,14,16,17]){
  const w=new SpeechWindows({shortCues:true});
  const step=(p,x)=>w.push(new Float32Array(512).fill(x),p);
  for(let i=0;i<64;i++)step(.9,.2);
  const heard=w.clock;
  let job;
  for(let i=0;i<=17;i++){
   if(i===at)job=w.hint('雨が降ってきたからね',w.utterance,w.id,heard,{closedTurn:true,pauseSamples:4800});
   if(job?.final)break;
   job=i<8?step(.9,.75):i<14?step(.02,0):step(.9,.25);
   if(job?.final)break;
  }
  assert.equal(job?.endSample,heard+4096+2048,'frame '+at);
  assert.equal(job.lastSpeechSample,heard+4096);
  assert.equal(job.audio.filter(n=>n===.75).length,4096);
  assert.equal(job.audio.includes(.25),false);
 }
});

test('a confident six-frame reply survives a recent guided stop but not noise or an isolated onset',()=>{
 function probe(count,quiet,frames=0,weak=false){
  const w=new SpeechWindows({shortCues:true});
  const step=p=>w.push(new Float32Array(512),p);
  if(quiet!==null){
   for(let i=0;i<60;i++)step(.9);
   assert.ok(w.hint('帰りましたよ',w.utterance,w.id,w.clock,{endSample:w.clock,pauseSamples:4800})?.final);
   for(let i=0;i<quiet;i++)step(.01);
  }
  for(let i=0;i<count;i++)step(weak&&i>=2?.19:.9);
  let last=null;
  for(let i=0;i<frames;i++)last=step(.01)||last;
  return last;
 }
 assert.equal(probe(6,20,48)?.speechSeconds,.192);
 assert.equal(probe(6,20,48)?.final,true);
 assert.equal(probe(6,20,48,true),null);
 assert.equal(probe(6,20,4),null);
 assert.equal(probe(5,20,48),null);
 assert.equal(probe(6,72,48),null);
 assert.equal(probe(6,null,48),null);
});

test('a time-aligned reply needs real quiet on both sides and keeps the next onset',()=>{
 function take({gap=14,pre=17,weak=false,invalid=false,stale=false,tail=0,length=16,word='本当',stop=false}={}){
  const w=new SpeechWindows({shortCues:true});
  let sample=0;
  const frame=p=>w.push(new Float32Array(512).fill(++sample),p,.5);
  for(let i=0;i<48;i++)frame(.9);
  for(let i=0;i<tail;i++)frame(.01);
  const prev=w.clock;
  w.hint('長く待ってくれたよね',w.utterance,w.id,prev,{endSample:prev,pauseSamples:4800});
  for(let i=0;i<pre;i++)frame(.01);
  for(let i=0;i<length;i++)frame(weak&&i>1?.23:.9);
  const after=w.clock;
  for(let i=0;i<gap;i++)frame(.01);
  const at=w.clock;
  if(!stop)for(let i=0;i<6;i++)frame(.9);
  const done=w.hint(word,w.utterance,w.id-(stale?1:0),w.clock,{pauseSamples:12800,replyEndSample:invalid?w.clock+1:after-2048});
  return {w,done,at,after,prev};
 }
 const {w,done,at,after,prev}=take();
 assert.equal(done?.final,true);
 assert.equal(done?.endSample,after+2048);
 assert.equal(done?.startSample,prev);
 assert.equal(done.utteranceEnd,false);
 assert.equal(w.speechStart,at);
 assert.equal(w.start,done.endSample);
 assert.equal(w.lastSpeechSample,w.clock);
 assert.equal(w.samples,w.clock-done.endSample);
 assert.equal(w.job(false,false).audio[at-w.start],at/512+1);
 assert.equal(take({stop:true}).done?.utteranceEnd,true);
 // Three quiet frames before the cut plus five after are a real 256 ms
 // gap. The same five frames alone must not split the next phrase.
 assert.equal(take({pre:5,tail:3}).done,undefined);
 assert.equal(take({pre:5,tail:3,length:20}).done?.final,true);
 assert.equal(take({pre:5,tail:2,length:20}).done,undefined);
 assert.equal(take({pre:5,length:20}).done,undefined);
 for(const flags of [{gap:11},{gap:0},{pre:2},{weak:true},{invalid:true},{stale:true},{word:'その後で'}]){
  assert.equal(take(flags).done,undefined,JSON.stringify(flags));
 }
});

test('a closed utterance with quiet already heard can use the full recorded padding',()=>{
 const guide={closedTurn:true,pauseSamples:4800};
 const make=(quiet=.01,level=.5,wait=3,delay=1,after=false)=>{
  const w=new SpeechWindows({shortCues:true});
  for(let i=0;i<64;i++)w.push(new Float32Array(512).fill(level),.94);
  const end=w.clock;
  for(let i=0;i<wait+delay;i++)w.push(new Float32Array(512).fill(quiet),.03);
  if(after)w.push(new Float32Array(512).fill(.82),.85);
  return {w,end,heard:end+wait*512};
 };
 const words='ここでみんなと約束をしたんだよ。';
 for(const delay of [1,2]){
  const {w,end,heard}=make(.01,.5,3,delay);
  const job=w.hint(words,w.utterance,w.id,heard,guide);
  assert.equal(job?.final,true);
  assert.equal(job.endSample,end+2048);
  assert.equal(job.audio.length,job.endSample-job.startSample);
  assert.deepEqual(job.audio.slice(-2048),new Float32Array(2048).fill(.01));
  for(let i=0;i<12;i++)w.push(new Float32Array(512).fill(.8),.88);
  const next=w.finish();
  assert.equal(next.startSample,job.endSample);
  assert.equal(next.audio.filter(v=>v>.7).length,12*512);
 }
 for(const arg of [[.11,.5],[.03,.04],[.01,.5,1,3],[.01,.5,3,0],[.01,.5,3,0,true]]){
  const {w,heard}=make(...arg);
  assert.equal(w.hint(words,w.utterance,w.id,heard,guide),undefined);
 }
 for(const text of ['明日はみんなと一緒に行くんだよ！','明日は、みんなと一緒に行くんだよ。','もう決まったって話なんだよ。','来年はみんなと一緒に行きたいよ。','今日はみんなで一緒に帰りたいよ。','「その人と話しました」','昨日の帰りに言われたけど','大切な人と相談してから']){
  const {w,heard}=make();
  assert.equal(w.hint(text,w.utterance,w.id,heard,guide),undefined);
 }
 for(const hint of [null,{pauseSamples:4800},{closedTurn:true,pauseSamples:12800}]){
  const {w,heard}=make();
  assert.equal(w.hint(words,w.utterance,w.id,heard,hint),undefined);
 }
});

test('a pending quiet packet never simulates silence or takes an active new word',()=>{
 const make=()=>{
  const w=new SpeechWindows({shortCues:true});
  for(let i=0;i<64;i++)w.push(new Float32Array(512).fill(.5),.98);
  const end=w.clock;
  for(let i=0;i<3;i++)w.push(new Float32Array(512).fill(.001),.03);
  assert.equal(w.hint('来年はみんなと一緒に行くんだよ。',w.utterance,w.id,w.clock,{closedTurn:true,pauseSamples:4800}),undefined);
  return {w,end};
 };
 for(const [level,voice]of [[.4,.98],[.4,.01],[.02,.98]]){
  const {w}=make();
  assert.notEqual(w.push(new Float32Array(512).fill(level),voice)?.final,true);
  assert.equal(w.quietUntil,0);
 }
 const {w,end}=make();
 const job=w.push(new Float32Array(512).fill(.001),.03);
 assert.equal(job?.endSample,end+2048);
 assert.equal(job.audio.length,job.endSample-job.startSample);
 const x=make().w;
 x.reset();
 assert.equal(x.quietUntil,0);
 const y=make().w;
 y.hint('言いたかったんだけど',y.utterance,y.id,y.clock,{pauseSamples:19200});
 assert.notEqual(y.push(new Float32Array(512).fill(.001),.03)?.final,true);
});

test('a delayed reading can see the next voiced packet but leaves it entirely in the ring',()=>{
 const w=new SpeechWindows({shortCues:true});
 for(let i=0;i<64;i++)w.push(new Float32Array(512).fill(.5),.98);
 const end=w.clock;
 for(let i=0;i<4;i++)w.push(new Float32Array(512).fill(.001),.01);
 for(let i=0;i<3;i++)w.push(new Float32Array(512).fill(.75),.98);
 const snapshot=w.pcm.snapshot.bind(w.pcm);
 let delivered;
 w.pcm.snapshot=(...args)=>delivered=snapshot(...args);
 const job=w.hint('今日はみんなで一緒に帰るんだよ。',w.utterance,w.id,end+1536,{closedTurn:true,pauseSamples:4800});
 assert.equal(job?.endSample,end+2048);
 assert.equal(job.audio,delivered);
 assert.equal(job.audio.buffer.byteLength,job.audio.byteLength);
 assert.equal(job.audio.includes(.75),false);
 for(let i=0;i<11;i++)w.push(new Float32Array(512).fill(.75),.98);
 const next=w.finish();
 assert.equal(next.startSample,job.endSample);
 assert.equal(next.audio.filter(v=>v===.75).length,14*512);
});

test('two scattered weak onsets carry a hint without changing the audio, ordinary replies do not',()=>{
 function probe({level=.4,pause=20,onset=2,later=7,id=1}={}){
  const w=new SpeechWindows({shortCues:true});
  w.id=id;
  const jobs=[];
  function feed(n,p){for(let i=0;i<n;i++){
   const j=w.push(new Float32Array(512).fill(.03),p,.5,true);
   if(j)jobs.push(j);
  }}
  feed(24,.02);feed(onset,level);feed(pause,.01);feed(later,.45);feed(60,.01);
  return jobs.at(-1);
 }
 const a=probe(),b=probe({level:.95});
 assert.equal(a.final,true);assert.equal(a.fragmentedOnset,true);
 assert.equal(a.speechSeconds,b.speechSeconds);
 assert.equal(a.lastSpeechSample,b.lastSpeechSample);
 assert.deepEqual(a.audio,b.audio);
 for(const v of [b,probe({id:0}),probe({pause:3}),probe({onset:5}),probe({later:15})]){
  assert.equal(v.final,true);
  assert.equal(v.fragmentedOnset,undefined);
 }
});

test('a very brief quiet tail can be verified locally but a reply or ongoing sound is never marked',()=>{
 function probe({loud=.4,before=.05,after=0,length=7,id=2,short=true}={}){
  const w=new SpeechWindows({shortCues:short});
  w.id=id;
  const jobs=[];
  function feed(n,p,level){for(let i=0;i<n;i++){
   const j=w.push(new Float32Array(512).fill(level),p,.5,true);
   if(j)jobs.push(j);
  }}
  feed(38,.01,before);feed(2,loud,.1);feed(length-2,.24,.1);feed(62,.01,after);
  assert.ok(jobs.length>0);
  assert.ok(!jobs.filter(j=>!j.final).some(j=>j.faintTail));
  return jobs.find(j=>j.final);
 }
 const final=probe();
 assert.equal(final.faintTail,true);
 assert.equal(final.fragmentedOnset,undefined);
 assert.equal(final.audio.length,final.endSample-final.startSample);
 assert.equal(final.speechSeconds,.064);
 for(const options of [{before:0},{after:.025},{length:11},{loud:.5},{short:false},{id:0}])
  assert.equal(probe(options).faintTail,undefined);
});


test('Japanese tab filter retains speech and attenuates aliases at every tested input phase',()=>{
 // Orthogonal real tones measure the full complex gain even at DC and Nyquist.
 function response(hz,enabled){
  const tone=f=>Float32Array.from({length:300},(_,i)=>f(2*Math.PI*hz*i/48000));
  const last=f=>new Resampler(48000,{speechLowpass:enabled}).push(tone(f)).at(-1);
  return Math.hypot(last(Math.cos),last(Math.sin));
 }
 for(let hz=0;hz<=6000;hz+=125)assert.ok(Math.abs(response(hz,true)-1)<.015,'pass '+hz);
 assert.ok(Math.abs(response(7000,true)-.5)<.015);
 for(let hz=8000;hz<=24000;hz+=125)assert.ok(response(hz,true)<.0125,'stop '+hz);
 // 12 kHz aliases to 4 kHz under the old three-point mean.
 assert.ok(Math.abs(response(12000,false)-1/3)<1e-6);
});
test('48 kHz filtered output is invariant to packets, borrowing and ring wrap',()=>{
 const pcm=Float32Array.from({length:48002},(_,i)=>.3*Math.sin(.19*i)+.2*Math.cos(1.71*i));
 const make=()=>new Resampler(48000,{speechLowpass:true});
 const reference=make().push(pcm);
 assert.equal(reference.length,16000);
 for(const sizes of [[2048],[1,2,3,100,98,127,255,1999]]){
  const r=make(),result=new Float32Array(reference.length);
  let i=0,j=0,n=0;
  while(i<pcm.length){
   const block=pcm.subarray(i,i+sizes[n++%sizes.length]);
   const chunk=r.push(block,true);result.set(chunk,j);
   i+=block.length;j+=chunk.length;
   assert.equal(j,Math.floor(i/3));assert.equal(r.weight,i%3);
  }
  assert.deepEqual(result,reference);
  assert.equal(r.push(new Float32Array()).length,0);
  assert.equal(r.push(Float32Array.of(0)).length,1);
 }
 const r=make(),a=r.push(pcm.subarray(0,257),true),saved=a.slice();
 const b=r.push(a,true);assert.notEqual(b.buffer,a.buffer);assert.deepEqual(a,saved);
 r.reset();assert.ok(r.push(new Float32Array(513)).every(x=>x===0));
});
test('48 kHz packet windows match the short-packet ring bit for bit across every carried phase',()=>{
 const make=()=>new Resampler(48000,{speechLowpass:true});
 const bits=a=>new Uint32Array(a.buffer,a.byteOffset,a.length);
 const r=make(),ring=make();
 const pcm=Float32Array.from({length:2064},(_,i)=>((i*73)%257-128)/131);
 pcm.set([-0,2**-149,-.25,0,1],7+96);
 pcm.set([.5,-1,-0,0,2**-149],7+2043);
 const check=block=>{
  const expected=new Float32Array(Math.ceil(block.length/3));
  let count=0;
  for(let i=0;i<block.length;i+=128){
   const piece=ring.push(block.subarray(i,i+128),true);
   expected.set(piece,count);count+=piece.length;
  }
  const actual=r.push(block,true);
  assert.deepEqual(bits(actual),bits(expected.subarray(0,count)));
  assert.deepEqual(bits(r.history),bits(ring.history));
  assert.deepEqual([r.head,r.weight,r.remaining],[ring.head,ring.weight,ring.remaining]);
 };
 for(const phase of [0,1,2]){
  r.reset();ring.reset();
  check(pcm.subarray(0,phase));
  for(const n of [2048,2048,2048,0,197,198,199,99,98,1,2,511,512,2047,3])check(pcm.subarray(7,7+n));
  check(new Float32Array(2048));
  check(Float64Array.from({length:2048},(_,i)=>Math.sin(i*.17)));
 }
});
test('48 kHz worklet packets avoid redundant history writes without removing filter taps',()=>{
 const r=new Resampler(48000,{speechLowpass:true});
 let writes=0,reads=0,samples=0;
 r.history=new Proxy(r.history,{get:(t,k)=>t[k],set(t,k,v){writes++;t[k]=v;return true;}});
 r.kernel=new Proxy(r.kernel,{get(t,k){reads++;return t[k];}});
 const packet=new Float32Array(2048).fill(.25);
 for(let i=0;i<3;i++)samples+=r.push(packet,true).length;
 assert.equal(samples,2048);
 assert.equal(reads,50*samples);
 assert.equal(writes,3*2*(98+99)); // The original mirrored ring wrote 3*2*2048.
});
test('48 kHz causal FIR keeps cadence, impulse delay, real tails and reset isolation',()=>{
 const make=()=>new Resampler(48000,{speechLowpass:true});
 const peak=data=>data.reduce((best,x,i)=>Math.abs(x)>Math.abs(data[best])?i:best,0);
 const source=new Float32Array(300);source[1]=1;
 const impulse=make().push(source);
 assert.equal(impulse.length,100);assert.equal(peak(impulse),16);
 assert.ok(impulse[16]>.28&&impulse[16]<.30);
 assert.ok(impulse.subarray(33).every(x=>x===0));
 const r=make();source.fill(0);source[298]=1;
 assert.equal(r.push(source).length,100);
 assert.equal(r.push(new Float32Array()).length,0);
 const tail=r.push(new Float32Array(150));
 assert.equal(peak(tail),15);assert.equal(tail[15],impulse[16]);
 r.push(Float32Array.of(1,1));r.reset();
 assert.equal(r.push(Float32Array.of(0)).length,0);
 assert.ok(r.push(new Float32Array(512)).every(x=>x===0));
});
test('filter opt-in keeps non-48 kHz and all old constructors on their original path',()=>{
 const pcm=Float32Array.from({length:2049},(_,i)=>Math.sin(i*.23));
 for(const rate of [16000,22050,32000,44100,48000,96000]){
  const old=new Resampler(rate).push(pcm);
  assert.deepEqual(new Resampler(rate,{speechLowpass:false}).push(pcm),old);
  if(rate!==48000)assert.deepEqual(new Resampler(rate,{speechLowpass:true}).push(pcm),old);
 }
});
