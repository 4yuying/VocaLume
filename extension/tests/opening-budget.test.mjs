import {test} from 'node:test'
import assert from 'node:assert/strict'
import {SpeechWindows} from '../streaming.mjs'
const frame=new Float32Array(512)
const step=(s,n,p=.92,cadence=.5,allow=true,opening=true)=>{
 const jobs=[]
 for(let i=0;i<n;i++){
   const job=s.push(frame,p,cadence,allow,opening)
   if(job)jobs.push(job)
 }
 return jobs
}
test('one clear, guided first preview preserves subsequent normal pacing',()=>{
 const s=new SpeechWindows({shortCues:true})
 const [first]=step(s,13)
 assert.equal(first.speechSeconds,.416)
 assert.equal(first.final,false)
 s.hint('今から一緒に',first.utteranceId,first.id,first.sampleCount,{pauseSamples:12800})
 assert.equal(step(s,18).length,0)
 assert.equal(step(s,1)[0].sampleCount,16384)
 assert.equal(step(s,15).length,0)
 assert.equal(step(s,1)[0].sampleCount,24576)
})
test('empty opener can retry at the ordinary point with new speech; stale hints cannot open a slot',()=>{
 for(const ok of [true,false]){
  const s=new SpeechWindows({shortCues:true})
  const [j]=step(s,13)
  s.hint('',j.utteranceId,j.id+(ok?0:1),j.sampleCount,{pauseSamples:22400})
  assert.equal(step(s,2).length,0)
  assert.equal(step(s,1).length,ok?1:0)
 }
})
test('initial display still respects budget, non-guided, weak and user cadence controls',()=>{
 const fresh=()=>new SpeechWindows({shortCues:true})
 assert.equal(step(fresh(),13,.9,.5,true,false).length,0)
 assert.equal(step(new SpeechWindows(),13).length,0)
 assert.equal(step(fresh(),24,.9,.5,false).length,0)
 assert.equal(step(fresh(),13,.44).length,0)
 for(const n of [.65,.9,1.2,1.5,2.5,Infinity])assert.equal(step(fresh(),13,.99,n).length,0)
 const s=fresh()
 step(s,20,0,.9)
 assert.equal(step(s,28,.9,.9).length,0)
 assert.equal(step(s,1,.9,.9).length,1)
 const t=fresh()
 step(t,20,0,1.5)
 assert.equal(step(t,26,.9,1.5).length,0)
 assert.equal(step(t,1,.9,1.5).length,1)
 assert.equal(step(t,46,.9,1.5).length,0)
 assert.equal(step(t,1,.9,1.5).length,1)
})
test('soft activity before speech cannot use the first opportunity with too few voiced frames',()=>{
 const s=new SpeechWindows({shortCues:true})
 step(s,4,.42)
 step(s,19,0)
 assert.equal(step(s,5).length,0)
 assert.equal(step(s,4).length,1)
 s.reset()
 assert.equal(step(s,13).length,1)
})

test('continuous low-confidence voice still has its normal preview slot',()=>{
 const s=new SpeechWindows({shortCues:true});
 step(s,2,.38);
 assert.equal(step(s,18,.18).length,0);
 assert.equal(step(s,1,.18).length,1);
});
