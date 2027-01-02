import test from 'node:test';
import assert from 'node:assert/strict';
import {SpeechWindows} from '../streaming.mjs';

function replay({phrase='いまから電車に乗って',guide={pauseSamples:14400},glance=.25,interval=.5,
 shortCues=true,frames=[100,40,66,36],refuse=false}={}){
 const windows=new SpeechWindows({shortCues});
 const jobs=[];
 let serial=0,refused=false;
 frames.forEach((length,part)=>{
  for(let i=0;i<length;i++){
   const pcm=new Float32Array(512).fill((++serial%127)/200);
   const j=windows.push(pcm,part%2?.01:.9,interval,true,false,glance);
   if(!j)continue;
   jobs.push(j);
   if(!j.final&&!j.glance){
    if(refuse&&!refused&&j.endSample-j.speechStartSample>=16000){
     windows.refused(j.utteranceId,j.id);refused=true;continue;
    }
    windows.hint(phrase,j.utteranceId,j.id,j.sampleCount,guide);
   }
  }
 });
 return jobs;
}
const extras=jobs=>jobs.filter(x=>x.glance).map(x=>x.endSample);
const ordinary=jobs=>jobs.filter(x=>!x.glance);
test('a readable guide preserves every granted extra look during continuous speech',()=>{
 const partial=replay(),empty=replay({phrase:''});
 assert.ok(extras(partial).length>0);
 assert.deepEqual(extras(partial),extras(empty));
 for(const id of [1,2]){
  const starts=jobs=>jobs.filter(x=>x.id===id&&x.glance&&x.endSample-x.speechStartSample<16000).map(x=>x.endSample);
  assert.ok(starts(partial).length>0);
  assert.deepEqual(starts(partial),starts(empty));
 }
 assert.deepEqual(ordinary(partial),ordinary(replay({glance:0})));
});
test('short replies, punctuation-only readings and missing or closing guides keep their extra looks',()=>{
 const all=extras(replay({phrase:''}));
 for(const args of [{phrase:'そうだ'},{phrase:'　？！…'},{guide:{}},{guide:{closedTurn:true,pauseSamples:14400}},
  {guide:{pauseSamples:14400,replyEndSample:1}}]){
  const current=extras(replay(args));
  assert.deepEqual(current.slice(0,5),all.slice(0,5));
 }
});
test('ordinary retries and audio boundaries survive a busy recognizer, short rests and later onsets',()=>{
 for(let n=33;n<110;n+=3){
  const args={frames:[n,2,27,7,23,39],refuse:true};
  assert.deepEqual(ordinary(replay(args)),ordinary(replay({...args,glance:0})));
 }
});
test('reset and throttled intervals cannot retain a guide from a previous utterance',()=>{
 const instance=new SpeechWindows({shortCues:true});
 for(let i=0;i<32;i++)instance.push(new Float32Array(512),.9,.5,true,false,.25);
 instance.hint('読みかけです',instance.utterance,instance.id,instance.clock,{pauseSamples:14400});
 assert.equal(instance.hintSample,instance.clock);
 instance.reset();assert.equal(instance.hintSample,0);
 const alt={interval:1.1};
 assert.deepEqual(extras(replay(alt)),extras(replay({...alt,phrase:''})));
});

test('an earlier gap in this cue keeps the extra look even after speech recovers',()=>{
 const options={frames:[12,2,92,38]};
 const plain=replay({...options,phrase:''});
 const guarded=replay(options);
 assert.ok(extras(plain).length>=3);
 assert.deepEqual(extras(guarded),extras(plain));
});
