import {completeSpokenClause,unfinishedSentence} from './sentence-boundary.mjs';
/** Owns captured PCM and returns an independent, chronological copy only on delivery. */
export class PcmRing {
 constructor(capacity){this.data=new Float32Array(capacity);this.clear();}
 get capacity(){return this.data.length;}
 clear(){this.end=0;this.length=0;}
 push(samples){
  const values=samples.length>this.capacity?samples.subarray(samples.length-this.capacity):samples;
  const first=Math.min(values.length,this.capacity-this.end);
  if(first===values.length)this.data.set(values,this.end);
  else{this.data.set(values.subarray(0,first),this.end);this.data.set(values.subarray(first),0);}
  this.end=(this.end+values.length)%this.capacity;this.length=Math.min(this.capacity,this.length+values.length);
 }
 // Copy the prefix of the latest count samples. A wider output pads on the left.
 snapshot(count=this.length,size=Math.min(count,this.length)){
  count=Math.min(count,this.length);
  const start=(this.end-count+this.capacity)%this.capacity;
  const take=Math.min(size,count),offset=size-take,first=Math.min(take,this.capacity-start);
  const out=new Float32Array(size);
  out.set(this.data.subarray(start,start+first),offset);
  if(first<take)out.set(this.data.subarray(0,take-first),offset+first);
  return out;
 }
}

// 48 kHz tab speech only. 99-tap, unity-DC Hamming-windowed sinc:
// 6 kHz speech passband, 7 kHz cutoff, 8 kHz output Nyquist.
// Evaluate just the retained phase of each triple. The 49-sample group
// delay is exactly 16 output samples more than the three-sample mean.
const FILTER_HALF=49,FILTER_SIZE=2*FILTER_HALF+1;
function speechKernel48(){
 const w=2*Math.PI*7000/48000,h=new Float64Array(FILTER_HALF+1);
 let total=h[0]=w/Math.PI;
 for(let k=1;k<=FILTER_HALF;k++){
  h[k]=Math.sin(w*k)/(Math.PI*k)*(.54+.46*Math.cos(Math.PI*k/FILTER_HALF));
  total+=2*h[k];
 }
 for(let k=0;k<h.length;k++)h[k]/=total;
 return h;
}
function speechSample48(pcm,h,center){
 let value=h[0]*pcm[center];
 for(let k=1;k<=FILTER_HALF;k++)value+=h[k]*(pcm[center-k]+pcm[center+k]);
 return value;
}

// PCM sample positions, rather than timer cadence, define every audio boundary.
export class Resampler {
 constructor(rate,{speechLowpass=false}={}){
  this.ratio=rate/16000;this.whole=this.ratio>0&&Number.isSafeInteger(this.ratio);
  if(rate===48000&&speechLowpass===true){
   this.kernel=speechKernel48();this.history=new Float32Array(2*FILTER_SIZE);
  }
  this.reset();
 }
 reset(){
  this.sum=0;this.weight=0;this.remaining=this.ratio;this.scratch=null;
  if(this.history){this.history.fill(0);this.head=0;}
 }
 filtered(input,out){
  const history=this.history,h=this.kernel;
  let head=this.head,weight=this.weight,offset=0;
  // Only the first 98 samples can still need the previous packet. Keep the
  // ordinary ring for short packets and inputs that need Float32 rounding.
  const direct=input.length>=2*FILTER_SIZE&&input instanceof Float32Array&&input.buffer instanceof ArrayBuffer&&
   input.buffer!==history.buffer&&input.buffer!==out.buffer;
  const prefix=direct?FILTER_SIZE-1:input.length;
  for(let i=0;i<prefix;i++){
   // A mirrored ring keeps the whole window contiguous across a wrap.
   history[head]=history[head+FILTER_SIZE]=input[i];
   if(++head===FILTER_SIZE)head=0;
   if(++weight<3)continue;
   weight=0;
   out[offset++]=speechSample48(history,h,head+FILTER_HALF);
  }
  if(direct){
   // Each i is the last input of a complete triple, including carried phase.
   for(let i=prefix+2-weight;i<input.length;i+=3)out[offset++]=speechSample48(input,h,i-FILTER_HALF);
   weight=(this.weight+input.length)%3;
   // Restore both copies of the last window at the original ring positions.
   head=(this.head+input.length)%FILTER_SIZE;
   for(let i=input.length-FILTER_SIZE;i<input.length;i++){
    history[head]=history[head+FILTER_SIZE]=input[i];
    if(++head===FILTER_SIZE)head=0;
   }
  }
  this.head=head;this.weight=weight;this.remaining=3-weight;
  return out.subarray(0,offset);
 }
 // Borrowed output is valid only until the next push. Other callers own their PCM.
 push(input,borrow=false){
  const size=Math.ceil(input.length/this.ratio)+1;
  let out=borrow?this.scratch:null;
  if(!out||out.length<size||out.buffer===input.buffer){
   out=new Float32Array(size);
   if(borrow)this.scratch=out;
  }
  if(this.kernel)return this.filtered(input,out);
  const ratio=this.ratio;
  let offset=0,sum=this.sum,weight=this.weight,remaining=this.remaining;
  if(this.whole){
   // Integer ratios consume whole samples, including across packets.
   for(let i=0;i<input.length;i++){
    sum+=input[i];
    if(++weight===ratio){out[offset++]=sum/ratio;sum=0;weight=0;}
   }
   remaining=ratio-weight;
  }else{
   for(let i=0;i<input.length;i++){
    const value=input[i];
    let left=1;
    while(left>1e-8){
     const take=Math.min(left,remaining);
     sum+=value*take;weight+=take;remaining-=take;left-=take;
     if(remaining<1e-8){out[offset++]=sum/weight;sum=0;weight=0;remaining=ratio;}
    }
   }
  }
  this.sum=sum;this.weight=weight;this.remaining=remaining;
  return out.subarray(0,offset);
 }
}
export class SpeechGain {
 constructor(){this.gain=1;}
 push(frame,out=new Float32Array(frame.length)){
  let energy=0;
  for(let i=0;i<frame.length;i++){const x=frame[i];energy+=x*x;}
  const rms=Math.sqrt(energy/frame.length);
  const target=rms>1e-5?Math.max(1,Math.min(12,.06/rms)):1;
  this.gain+=.2*(target-this.gain);
  // Even the smallest nonzero Float32 has a nonzero square in JS.
  // Keep gain decay above, but preserve in-place signed zeros as they are.
  if(energy===0&&out===frame&&frame instanceof Float32Array)return out;
  for(let i=0;i<frame.length;i++)out[i]=Math.max(-1,Math.min(1,frame[i]*this.gain));
  return out;
 }
}
// A recognizer with word times tells where the open caption ends. Without its
// replies for two seconds, the capture ends captions by its own rules again.
const GUIDE_LIFETIME=32000,GUIDED_CEILING=192000,LONGEST_PAUSE=22400,SHORTEST_PAUSE=4800,PAUSE_TO_HEAR=3072;
// Speech needed for the first look at a caption, and before another one.
const FIRST_LOOK=5600,LOOK_AGAIN=1536;
// Quiet after which only the reading that ends a caption may start.
const LOOK_QUIET=1024;
// Wait before asking a busy recognizer again, doubled up to half a second.
const RETRY=1600;
export class SpeechWindows {
 constructor({shortCues=false}={}){
  this.shortCues=shortCues;this.sentenceMode=shortCues;this.maxSamples=shortCues?128000:80000;this.overlapFrames=shortCues?0:32;
  this.pcm=new PcmRing(this.maxSamples+(shortCues?64000:0)+512);
  this.frameLengths=new Uint32Array(32);
  this.reset();
 }
 reset(){this.quietUntil=0;this.earlySample=0;this.clearAudio();this.clock=0;this.onset=0;this.silent=0;this.voiced=0;this.confident=0;this.active=false;this.id=0;this.lastEmission=0;this.unheard();this.overlap=false;this.utterance=0;this.sentenceComplete=false;this.sentenceUnfinished=false;this.lastSpeechSample=0;this.hintSample=0;this.guidedPause=0;this.guideClock=0;this.closeThrough=0;this.captionEnd=0;this.captionSpeechEnd=0;this.continued=false;}
 /** Nothing of the caption that starts here was heard yet. */
 unheard(){this.lastPreviewVoiced=this.heardVoiced=undefined;this.lookedAt=this.lookedVoiced=this.retryAt=this.refusals=0;this.preferRegular=this.combined=false;}
 clearAudio(){this.pcm.clear();this.frameIndex=0;this.frameCount=0;this.samples=0;this.frames=[];}
 recentSamples(count){
  let samples=0;
  for(let i=1;i<=Math.min(count,this.frameCount);i++)samples+=this.frameLengths[(this.frameIndex+this.frameLengths.length-i)%this.frameLengths.length];
  return samples;
 }
 appendFrame(frame){
  const required=this.samples+frame.length;
  if(required>this.pcm.capacity){
   const previous=this.pcm.snapshot(this.samples);
   this.pcm=new PcmRing(Math.max(required,this.maxSamples+(this.shortCues?64000:0)+frame.length));
   this.pcm.push(previous);
  }
  this.pcm.push(frame);
  this.frameLengths[this.frameIndex]=frame.length;
  this.frameIndex=(this.frameIndex+1)%this.frameLengths.length;
  this.frameCount=Math.min(this.frameCount+1,this.frameLengths.length);
 }
 /** The recognizer was busy with a finished caption and heard nothing of this one. */
 refused(utteranceId,id){
  if(!this.active||utteranceId!==this.utterance||id!==this.id)return;
  this.lastPreviewVoiced=this.heardVoiced;this.retryAt=this.clock+Math.min(8000,RETRY*2**this.refusals++);
 }
 /** Returns the finished caption when the guide ends it. */
 hint(text,utteranceId,id=this.id,sampleCount=this.clock,guide){
  if(!this.active||utteranceId!==this.utterance||id!==this.id)return;
  // A recognizer's period alone is weak evidence. Japanese hanging particles
  // and Chinese continuation words need the longer pause even with punctuation.
  const value=String(text||'').trim();
  if(!Number.isFinite(sampleCount)||sampleCount<this.start||sampleCount>this.clock||sampleCount<this.hintSample)return;
  this.hintSample=sampleCount;this.quietUntil=0;this.refusals=0;
  // No usable words on that read: retain the first regular opportunity.
  // It still needs three newly voiced frames, a free worker and budget.
  if(this.earlySample===sampleCount){
   this.earlySample=0;
   if(!value&&this.id===1&&this.lastEmission===this.speechStart+8000&&
      this.clock-this.speechStart<12800)this.lastEmission=this.speechStart;
  }
  this.sentenceUnfinished=unfinishedSentence(value)||/(?:から|とか|でも)[、，,。.!！?？\s]*$/u.test(value);
  this.sentenceComplete=completeSpokenClause(value)&&!this.sentenceUnfinished;
  this.guidedPause=guide?.pauseSamples>0?Math.min(LONGEST_PAUSE,Math.max(SHORTEST_PAUSE,guide.pauseSamples)):0;
  this.preferRegular=guide?.preferRegular===true&&!guide.closedTurn&&guide.endSample==null&&
   guide.replyEndSample==null&&sampleCount===this.lastEmission&&
   this.guidedPause===5120&&this.sentenceComplete;
  this.guideClock=this.clock;
  this.closeThrough=0;
  const end=guide?.endSample;
  if(this.guidedPause&&Number.isSafeInteger(end)&&end>this.start&&end<=sampleCount)return this.endAt(end);
  // A short reply can already have ended while the recognizer was busy.
  // Word times only identify the region to inspect. Require voiced frames,
  // a real gap before the word and a second gap after it. Keep every new
  // onset in the ring, even if the callback arrived in the next word.
  const reply=guide?.replyEndSample;
  if(this.shortCues&&this.captionEnd>0&&this.start===this.captionEnd&&
     Number.isSafeInteger(reply)&&reply>=this.start+9600&&reply<=sampleCount&&
     sampleCount-reply<=21600&&this.speechStart-this.captionSpeechEnd>=4096&&
     /^[一-龯々]{2,5}[、。！!]?$/u.test(value)){
   const near=this.speechBetween(this.start,reply-1280);
   if(near.confident>=3584){
    let tail=near.last;
    for(const frame of this.frames){
     if(!frame.speech||frame.end<=tail)continue;
     if(frame.end-frame.length-tail>=6144)break;
     tail=frame.end;
    }
    if(tail>=reply-2560&&tail<=reply+8704){
     if(this.clock-tail>=6144)return this.endAt(tail+2048);
     if(tail===this.lastSpeechSample&&tail<=sampleCount)this.guidedPause=6144;
    }
   }
  }
  // A brief breath may be followed by a laugh before the asynchronous
  // result comes back. Test the audio at the recognizer's actual boundary.
  // Do not infer silence from a delayed worker or discard a later onset.
  if(this.shortCues&&guide?.closedTurn===true&&guide.pauseSamples===SHORTEST_PAUSE){
   const heard=this.speechBetween(this.start,sampleCount);
   if(heard.confident>=28800&&heard.last){
    // A fully heard sentence may end just before the next onset. Permit
    // the ordinary 128 ms of trailing audio only when the recognizer itself
    // heard at least 96 ms of that gap. Never reduce the VAD threshold or
    // alter the audio after the cut, even when the callback is delayed.
    const gap=this.clock-heard.last;
    if(this.sentenceComplete&&!this.sentenceUnfinished&&sampleCount-heard.last>=1536&&
       /^[^「」『』“”"。、，,.！？!?\r\n]+。$/u.test(value)&&!/って|という/u.test(value)&&gap<=6144){
     // At equal audio boundaries, an earlier callback may still need one
     // more genuinely quiet packet. A fresh onset cancels that opportunity.
     if(gap<2048&&this.lastSpeechSample===heard.last)this.quietUntil=heard.last+2048;
     else if(gap>=2048&&!this.speechBetween(heard.last,heard.last+2048).voiced&&
          this.clearBreath(2048,gap-2048))return this.endAt(heard.last+2048);
    }
    // The reply can arrive a few frames into the same syllable. Inspect
    // those queued frames under the same rules as subsequent push() calls.
    // Allow at most 256 ms of contiguous tail; the final will hear every
    // sample. Never borrow an onset after a hesitation.
    let tail=heard.last;
    const through=tail===sampleCount?sampleCount+4096:sampleCount;
    for(const frame of this.frames){
     if(frame.end<=tail||!frame.speech)continue;
     const gap=frame.end-frame.length-tail;
     if(gap>=PAUSE_TO_HEAR)break;
     if(gap>=1024||frame.end>through)return;
     tail=frame.end;
    }
    if(this.clock-tail>=PAUSE_TO_HEAR)return this.endAt(tail+2048);
    this.closeThrough=through;
    this.guidedPause=PAUSE_TO_HEAR;
   }
  }
 }
 // Validate low energy independently of VAD. Compare against real
 // preceding speech, so low-volume words alone cannot count as a pause.
 clearBreath(gap,later=0){
  const before=6144,all=before+gap+later;
  if(this.samples<all||this.pcm.length<all)return false;
  const recent=this.pcm.snapshot(all);
  let talking=0,rest=0;
  for(let i=0;i<before;i++)talking+=recent[i]*recent[i];
  for(let i=before;i<all-later;i++)rest+=recent[i]*recent[i];
  return talking>0&&rest/gap<=.035**2&&rest/gap<=talking/before*.45**2;
 }
 speechBetween(start,end){
  const found={voiced:0,confident:0,first:0,last:0};
  for(const frame of this.frames){
   const from=Math.max(start,frame.end-frame.length),to=Math.min(end,frame.end);
   if(!frame.speech||to<=from)continue;
   if(!found.voiced)found.first=from;
   found.voiced+=to-from;if(frame.confident)found.confident+=to-from;
   found.last=to;
  }
  return found;
 }
 /** End the caption at an earlier sample. Sound after it opens the next one. */
 endAt(end){
  const spoken=this.speechBetween(this.start,end),rest=this.speechBetween(end,this.clock);
  const job={id:this.id,utteranceId:this.utterance,utteranceEnd:!rest.voiced,audio:this.pcm.snapshot(this.samples,end-this.start),final:true,overlap:this.overlap,voicedSeconds:spoken.voiced/16000,speechSeconds:spoken.confident/16000,sampleCount:end,startSample:this.start,endSample:end,speechStartSample:spoken.first||this.start,lastSpeechSample:spoken.last||end};
  // The last word can precede the cut. Count real quiet retained at the
  // end of this caption exactly once when checking the next reply.
  this.captionSpeechEnd=spoken.last||end;
  this.unheard();
  this.quietUntil=0;this.start=this.captionEnd=end;this.hintSample=0;this.overlap=false;this.sentenceComplete=false;this.sentenceUnfinished=false;
  this.frames=this.frames.filter(frame=>frame.end>end);
  this.continued=this.active=rest.voiced>0;
  if(!this.active){this.samples=0;this.onset=0;return job;}
  this.id++;this.samples=this.clock-end;this.voiced=rest.voiced;this.confident=rest.confident;this.speechStart=rest.first;this.lastSpeechSample=rest.last;
  return job;
 }
 // One fresh snapshot after a burst of packets. Never append artificial
 // silence or close a caption based on elapsed network time.
 packetPreview(){
  if(!this.active||this.samples<28000||this.voiced<16384||this.clock-this.lastEmission<3072||
    this.voiced-(this.lastPreviewVoiced??0)<1536)return null;
  this.lastEmission=this.clock;this.lastPreviewVoiced=this.voiced;
  return this.job(false,false);
 }
 finish(){
  if(!this.active)return null;
  this.active=false;
  const job=this.voiced>=3584?this.job(true,true):null;
  this.clearAudio();return job;
 }
 // Flag only a tentative onset followed by a separate, weak sound.
 // Keep the waveform, frame counts, identifiers and closing times intact.
 fragmentedOnset(){
  if(!this.shortCues||this.id<=1||this.overlap||this.continued||
     this.voiced>7680||this.confident>5120||this.confident<1024)return false;
  let last=0,voiced=0,gap=false;
  for(const frame of this.frames){
   if(frame.end<=this.start)continue;
   if(frame.strong)return false;
   if(!frame.speech||frame.end<=this.speechStart)continue;
   if(last&&voiced<=1536&&frame.end-frame.length-last>=9216)gap=true;
   last=frame.end;voiced+=frame.length;
  }
  return gap;
 }
 // A brief uncertain activation inside a louder sound as playback
 // goes quiet. A hint only; never change the audio or discard a cue.
 faintTail(audio){
  if(!this.shortCues||this.id<=1||this.overlap||this.continued||
     this.voiced>5120||this.confident>3584||this.confident<1024||
     this.silent<15360||this.frames.some(f=>f.end>this.start&&f.clear))return false;
  const onset=this.speechStart-this.start,end=this.lastSpeechSample-this.start;
  const span=5120; // 320 ms of context on either side.
  if(onset<span||end<=onset||end-onset>5120||end+2*span>audio.length)return false;
  const power=(a,b)=>{
   let sum=0;
   for(let i=a;i<b;i++)sum+=audio[i]*audio[i];
   return sum/(b-a);
  };
  const pulse=power(onset,end);
  // Keep isolated soft answers after a true pause, sustained background
  // speech and noisy rooms out of this path, even at low VAD confidence.
  return pulse>1e-6&&power(onset-span,onset)>=pulse/16&&
   power(end,end+span)<pulse/9&&power(end+span,audio.length)<pulse/100;
 }
 job(final,utteranceEnd){
  const audio=this.pcm.snapshot(this.samples);
  return {id:this.id,utteranceId:this.utterance,utteranceEnd,audio,final,...(this.fragmentedOnset()&&{fragmentedOnset:true}),...(final&&this.faintTail(audio)&&{faintTail:true}),overlap:this.overlap,voicedSeconds:this.voiced/16000,speechSeconds:this.confident/16000,sampleCount:this.clock,startSample:this.start,endSample:this.clock,speechStartSample:this.speechStart,lastSpeechSample:this.lastSpeechSample};
 }
 /** `glance` is the time in seconds from one reading to an extra look before the next regular preview, or 0. */
 push(frame,probability,interval=.65,previewAllowed=true,opening=false,glance=0){
  const n=frame.length;this.clock+=n;
  this.appendFrame(frame);
  const speech=probability>=(this.active?.15:.30);
  this.frames.push({end:this.clock,length:n,speech,confident:probability>=.30,strong:probability>=.60,clear:probability>=.50});
  this.onset=speech?this.onset+n:0;
  if(!this.active){
   if(this.frames.length>this.frameLengths.length)this.frames.shift();
   if(this.onset<1024)return null;
   this.active=true;this.continued=false;this.id++;this.utterance++;
   // A soft onset after a pause can precede the first confident frame.
   // Never cross a caption boundary or change the voiced-sample count.
   const leadFrames=this.shortCues&&this.id>1?32:16;
   this.frameCount=Math.min(this.frameCount,leadFrames);this.samples=Math.min(this.recentSamples(leadFrames),this.clock-this.captionEnd);
   this.unheard();
   this.start=this.clock-this.samples;this.speechStart=this.clock-this.onset;this.voiced=this.onset;this.confident=this.onset;this.silent=0;
   // The first cadence starts at acoustic onset, not after VAD activation.
   // Otherwise the two-frame onset confirmation is added to the configured
   // preview delay and a nominal 500 ms preview arrives closer to 600 ms.
   this.lastEmission=this.speechStart;this.overlap=false;this.sentenceComplete=false;this.sentenceUnfinished=false;this.lastSpeechSample=this.clock;this.hintSample=0;
   return null;
  }
  this.samples+=n;
  if(speech){
   if(this.silent>=1024)this.closeThrough=0;
   this.voiced+=n;this.lastSpeechSample=this.clock;
  }
  // Speech at the onset probability, which the companion's outro check was calibrated on.
  if(probability>=.30)this.confident+=n;
  this.silent=speech?0:this.silent+n;
  if(this.quietUntil&&(speech||this.clock>=this.quietUntil)){
   const until=this.quietUntil;
   this.quietUntil=0;
   if(!speech&&this.lastSpeechSample===until-2048&&this.clock===until&&this.clearBreath(2048))
    return this.endAt(until);
  }
  const freshHint=this.hintSample>=this.lastSpeechSample||
   this.hintSample>this.start&&this.closeThrough>=this.lastSpeechSample;
  const guided=this.guidedPause>0&&this.clock-Math.max(this.guideClock,this.speechStart)<GUIDE_LIFETIME;
  const pause=guided?(freshHint?this.guidedPause:LONGEST_PAUSE):this.sentenceMode?(this.sentenceComplete&&freshHint?7680:22400):9216;
  // A hanging ending only describes audio the recognizer has actually heard.
  // Do not let an old "今日は一緒に" veto a later breath after the speaker has
  // already said its predicate. Protect up to 384ms of newly voiced tail while
  // allowing older evidence to expire; elapsed silence alone never expires it.
  const hangingHere=this.sentenceUnfinished&&this.hintSample>=this.lastSpeechSample-6144;
  // A clear breath can close a useful fragment without a grammatical full stop.
  // Keep very short phrases together; use 320ms after 2.5s of context, or the
  // existing 160ms boundary after 4s. Capture/preview cadence is unchanged.
  const cuePause=this.shortCues&&!guided&&!hangingHere&&(
   this.samples>=40000&&this.silent>=5120||this.samples>=64000&&this.silent>=2560);
  // Keep the existing 8s ceiling and bounded 12s protection for a recently
  // recognized hanging clause. No future audio or extra inference is awaited.
  const recentUnfinished=this.shortCues&&this.sentenceUnfinished&&this.hintSample>=this.clock-24000;
  const ceiling=guided?GUIDED_CEILING:recentUnfinished?this.maxSamples+64000:this.maxSamples;
  const ended=this.silent>=pause, cut=this.samples>=ceiling||cuePause;
  const speechSamples=this.clock-this.speechStart;
  // Clear speech can produce a useful rolling hypothesis at 500 ms. Keep the
  // former 650 ms guard for weak/noisy input, where an early Whisper pass tends
  // to create unstable one-token captions.
  const confidentRatio=this.voiced?this.confident/this.voiced:0;
  const previewReady=speechSamples>=(confidentRatio>=.75?8000:10400);
  // On the first guided read only, wait for real voiced samples rather
  // than a brief onset followed by silence. A weak onset, an overloaded
  // decoder, or a pending final still uses the normal schedule.
  const first=this.shortCues&&opening&&this.id===1&&this.lastPreviewVoiced===undefined;
  const clear=first&&this.confident>=6656&&confidentRatio>=.80&&this.onset>=4608&&probability>=.60;
  const fast=clear&&interval===.5&&speechSamples<8000;
  // An idle interval before the very first voiced frame has already
  // counted toward the memory-only floor. All intervals between reads
  // still go through the unmodified admission and duty-cycle limits.
  const rested=clear&&interval===1.5&&this.clock>=24000&&this.confident>=8192;
  const again=this.retryAt>0&&this.clock>=this.retryAt;
  const normal=previewReady&&(again||this.clock-this.lastEmission>=interval*16000)&&
   !(first&&interval===.5&&this.confident<6656&&this.voiced<8192&&speechSamples<22400);
  let job=null;
  const newSpeech=this.lastPreviewVoiced===undefined||this.voiced-this.lastPreviewVoiced>=1536;
  // A guided caption ends soon after its last words, so hear them during the pause.
  const closing=guided&&this.silent>=PAUSE_TO_HEAR&&this.voiced>(this.lastPreviewVoiced??0);
  // A six-frame reply (192 ms) used to disappear behind the 200 ms
  // gate when a complete turn had just closed. Admit it only in that
  // conversation, after a real pause and with six confident frames.
  // It still needs the normal short-word confirmation at recognition.
  const reply=this.shortCues&&this.captionEnd>0&&this.speechStart>=this.captionEnd&&
   this.speechStart-this.captionEnd<=32000&&this.confident>=3072&&this.silent>=3072;
  if((this.voiced>=3200||this.continued||reply) && ((ended||cut) || (previewAllowed&&(closing||newSpeech&&(normal||fast||rested))))){
   // A quick guided stop can include the soft beginning of the next word.
   // Leave unvoiced tail samples in the ring for that next onset instead of
   // discarding them. Never move the boundary into confirmed speech.
   if(ended&&guided&&this.shortCues&&this.silent>=3072&&this.silent<=10400&&this.voiced>=3200){
    return this.endAt(this.lastSpeechSample+2048);
   }
   job=this.job(ended||cut,ended);
   if(!job.final){this.lookedAt=this.clock;this.lookedVoiced=this.voiced;}
   // Keep the following read aligned to the regular cadence. The faster
   // first preview is a replacement for that read, not an extra request.
   this.earlySample=fast&&!job.final?this.clock:0;
   this.lastEmission=fast&&!job.final?this.speechStart+8000:this.clock;
   this.retryAt=0;
   if(!job.final){this.heardVoiced=this.lastPreviewVoiced;this.lastPreviewVoiced=this.voiced;}
  }
  // An extra look between two regular previews, which keep their own times. It must
  // not occupy the recognizer when the reading that ends this caption is due.
  else if(glance&&previewAllowed&&!ended&&!cut&&this.voiced>=3200&&speechSamples>=FIRST_LOOK&&
   !(guided&&this.silent>=LOOK_QUIET&&this.voiced>(this.lastPreviewVoiced??0))&&
   this.clock-Math.max(this.lookedAt,this.speechStart)>=glance*16000&&this.voiced-this.lookedVoiced>=LOOK_AGAIN){
   // Combine at most one on-time halfway slot with the next ordinary read.
   // A delayed look may already be catching up with a correction. Keep it.
   // Count the slot even if the next frame starts a pause. Never advance
   // the regular clock or pretend that the recognizer heard this audio.
   const elapsed=this.clock-this.lastEmission;
   const combine=this.preferRegular&&!this.combined&&this.shortCues&&this.id>1&&
    guided&&interval===.5&&glance===interval/2&&elapsed-n<glance*16000&&
    this.lookedAt===this.lastEmission&&
    this.hintSample===this.lastEmission&&!this.retryAt&&!this.refusals&&
    this.heardVoiced!==undefined&&this.lastEmission-this.speechStart>=16000&&
    this.onset>=speechSamples&&this.voiced===speechSamples&&confidentRatio>=.75;
   this.lookedAt=this.clock;this.lookedVoiced=this.voiced;
   if(combine){this.combined=true;return null;}
   job=this.job(false,false);job.glance=true;
  }
  if(ended){this.active=false;this.clearAudio();this.onset=0;}
  else if(cut){
   const keep=this.overlapFrames??32;this.frameCount=Math.min(this.frameCount,keep);this.samples=this.recentSamples(keep);
   this.unheard();
   this.start=this.clock-this.samples;this.id++;this.overlap=keep>0;this.voiced=0;this.confident=0;this.speechStart=this.clock;
   this.continued=false;this.frames=[];
   this.sentenceComplete=false;this.sentenceUnfinished=false;
  }
  return job;
 }
}
export function commonPrefix(a,b){let i=0;while(i<a.length&&i<b.length&&a[i]===b[i])i++;return a.slice(0,i);}
export function trimOverlap(previous,text){
 const normalized=previous.replace(/[\p{P}\s]/gu,'');
 let prefix='';const ends=[];
 for(let i=0;i<text.length;i++){if(!/[\p{P}\s]/u.test(text[i])){prefix+=text[i];ends.push(i+1);}}
 for(let n=Math.min(normalized.length,prefix.length,80);n>=3;n--)if(normalized.endsWith(prefix.slice(0,n))){
  // No new words follow the overlap. Trailing punctuation alone is not a cue.
  return n===prefix.length?'':text.slice(ends[n-1]).replace(/^[、。\s]+/u,'');
 }
 return text;
}
export class Agreement {
 constructor(){this.reset();}
 reset(){this.id=null;this.previous='';this.stable='';this.tail='';this.prefixTail='';this.lastSample=-1;}
 preview(text,job){
  if(this.id!==null&&job.id<this.id)return null;
  const tail=this.id===job.id?this.prefixTail:job.overlap?this.tail:'';
  text=tail?trimOverlap(tail,text):text;
  if(!text)return null;
  if(this.id===job.id&&text.length<=this.previous.length)return null;
  if(this.id===job.id){
   const boundary=Math.max(this.previous.lastIndexOf('。'),this.previous.lastIndexOf('！'),this.previous.lastIndexOf('？'));
   if(boundary>=0){
    const prefix=this.previous.slice(0,boundary+1).replace(/[\p{P}\s]/gu,'');
    let normalized='',end=0;
    for(let i=0;i<text.length&&normalized.length<prefix.length;i++){if(!/[\p{P}\s]/u.test(text[i]))normalized+=text[i];end=i+1;}
    if(normalized===prefix)text=text.slice(end).replace(/^[\p{P}\s]+/u,'');
    // A changed earlier sentence cannot be aligned safely during generation.
    // Wait for the completed decode instead of redisplaying old sentences.
    else return null;
   }
  }
  if(!text)return null;
  return {text,stableText:'',provisional:true,revision:job.sampleCount};
 }
 accept(text,job){
  if(this.id!==null&&job.id<this.id)return null;
  if(this.id!==job.id){this.prefixTail=job.overlap?this.tail:'';this.id=job.id;this.previous='';this.stable='';this.lastSample=-1;}
  if(job.sampleCount<=this.lastSample)return null;
  this.lastSample=job.sampleCount;
  const hypothesis=text;
  text=this.prefixTail?trimOverlap(this.prefixTail,text):text;
  if(!text){
   // An overlap-only segment can confirm its own suffix for the next cut,
   // but not earlier words from two segments ago. Keep prefixTail for revisions.
   if(!this.previous)this.tail=hypothesis.slice(-100);
   return null;
  }
  const common=commonPrefix(this.previous,text);
  // Only advertise a prefix as stable if the current hypothesis still supports it.
  this.stable=job.final?text:common;
  this.previous=text;this.tail=text.slice(-100);
  return {text,stableText:this.stable,provisional:!job.final,revision:job.sampleCount};
 }
}
export class DecodeQueue {
 constructor({retainFinals=false,retainInterim=false}={}){this.jobs=[];this.dropped=0;this.retainFinals=retainFinals;this.retainInterim=retainInterim;}
 clear(){this.jobs=[];}
 push(job){
  if(this.retainFinals){
   if(!job.final){
    if(!this.retainInterim||this.jobs.some(x=>x.id>=job.id&&(x.final||x.sampleCount>=job.sampleCount)))return;
    this.jobs=this.jobs.filter(x=>x.final);
    this.jobs.push(job);return;
   }
   const finals=this.jobs.filter(x=>x.final&&x.id!==job.id);
   // Keep the identity of every accepted cue. Merging audio under the newest
   // ID leaves earlier visible drafts without a matching final translation.
   if(finals.length>=60)throw new Error('辨識積壓超過上限，已停止收音以保護已記錄內容');
   const preview=this.jobs.find(x=>!x.final&&x.id>job.id);
   this.jobs=[...finals,job,...(preview?[preview]:[])];return;
  }
  this.jobs=this.jobs.filter(x=>x.id!==job.id);
  this.jobs.push(job);
  // Keep one final and the newest revision. Never accumulate an unbounded delay.
  while(!this.retainFinals&&this.jobs.length>2){this.jobs.shift();this.dropped++;}
 }
 retry(job){
  // A completed job was already accepted before later queued work, so retry it
  // at the front without coalescing or changing its order. A rolling preview,
  // however, must pass through push() so a newer preview/final can supersede it.
  if(this.retainFinals&&job.final){this.jobs=[job,...this.jobs.filter(x=>x.id!==job.id)];return;}
  this.push(job);
 }
 shift(){return this.jobs.shift();}
 takeFresh(now,epoch){
  while(this.jobs.length){const job=this.shift();if(job.epoch===epoch&&(this.retainFinals||now-job.audioEndAt<=4000))return job;this.dropped++;}
  return null;
 }
}
export class Measurements {
 constructor(){this.values={};}
 add(name,value){if(!Number.isFinite(value))return;const a=this.values[name]??=[];a.push(Math.max(0,value));if(a.length>120)a.shift();}
 summary(){return Object.fromEntries(Object.entries(this.values).map(([name,a])=>{const s=[...a].sort((a,b)=>a-b);return[name,{count:s.length,p50:Math.round(s[Math.floor((s.length-1)*.5)]),p95:Math.round(s[Math.floor((s.length-1)*.95)])}];}));}
}
