import {it, expect} from 'vitest'
import {RecognitionCheckpoint} from './RecognitionCheckpoint'
import {speechEvidenceFor} from '../engines/stt/transcript-guard'
import type {STTResult} from '../engines/types'

const result: STTResult = {text:'今日は行きません。',language:'ja',isFinal:true,timestamp:1}
const evidence = {segment:'1:1',speechSeconds:1,speechEndSample:16000}
const audio = new Float32Array(24000);audio.fill(.1,0,16000)

it('reuses only an identical voiced prefix followed by verified quiet audio in the same cue',()=>{
 const cache=new RecognitionCheckpoint();cache.remember(audio,16000,evidence,result)
 const final=new Float32Array(32000);final.set(audio)
 expect(cache.reuse(final,16000,evidence)?.text).toBe(result.text)
 expect(cache.reuse(final,16000,{...evidence,segment:'1:2'})).toBeNull()
 expect(cache.reuse(final,16000,{...evidence,speechEndSample:25000})).toBeNull()
 expect(cache.reuse(final,16000,{...evidence,speechSeconds:1.1})).toBeNull()
 expect(cache.reuse(final,16000)).toBeNull()
 final[25000]=1
 expect(cache.reuse(final,16000,evidence)).toBeNull()
 final[25000]=0;final[100]=.2
 expect(cache.reuse(final,16000,evidence)).toBeNull()
 final[100]=audio[100]!
 cache.clear();expect(cache.reuse(final,16000,evidence)).toBeNull()
})

it('never retains unfinished audio, empty results, or audio supplied without capture evidence',()=>{
 const cache=new RecognitionCheckpoint()
 cache.remember(audio.slice(0,17000),16000,evidence,result)
 expect(cache.reuse(audio,16000,evidence)).toBeNull()
 cache.remember(audio,16000,undefined,result)
 expect(cache.reuse(audio,16000,evidence)).toBeNull()
 cache.remember(audio,16000,evidence,{...result,text:''})
 expect(cache.reuse(audio,16000,evidence)).toBeNull()
})

it('accepts bounded capture evidence and ignores invalid or missing window metadata',()=>{
 expect(speechEvidenceFor(1,1.5,{segment:'1:1',speechEndSample:16000})).toEqual(evidence)
 for(const speechEndSample of [NaN,-1,0,24001,1.5])expect(speechEvidenceFor(1,1.5,{segment:'1:1',speechEndSample})).toEqual({speechSeconds:1})
 expect(speechEvidenceFor(2,1.5,{segment:'1:1',speechEndSample:16000})).toBeUndefined()
})

it('reuses an exact repeated speech window without requiring more quiet audio',()=>{
 const cache=new RecognitionCheckpoint(), speech=audio.slice(0,16000)
 cache.remember(speech,16000,evidence,result,'ja:terms1')
 expect(cache.reuse(speech.slice(),16000,evidence,'ja:terms1')?.text).toBe(result.text)
 expect(cache.reuse(speech,16000,evidence,'ja:terms2')).toBeNull()
 expect(cache.reuse(speech,16000,{...evidence,captureStartSample:512},'ja:terms1')).toBeNull()
 // One unfinished hypothesis cannot substitute for a final decode.
 expect(cache.reuse(audio,16000,evidence,'ja:terms1')).toBeNull()
})

it('reuses two agreeing speech hypotheses only after verified quiet and unchanged evidence',()=>{
 const cache=new RecognitionCheckpoint(), speech=audio.slice(0,16000)
 cache.remember(speech,16000,evidence,result)
 const moreSpeech=speech.slice();moreSpeech[500]=.2
 cache.remember(moreSpeech,16000,evidence,result)
 const padded=new Float32Array(24000);padded.set(moreSpeech)
 // An edited prefix is not a second hypothesis on the same captured speech.
 expect(cache.reuse(padded,16000,evidence)).toBeNull()
 cache.remember(moreSpeech,16000,evidence,result)
 expect(cache.reuse(padded,16000,evidence)?.text).toBe(result.text)
 expect(cache.reuse(padded.slice(0,18000),16000,evidence)).toBeNull()
 padded.fill(.02,18000,18512)
 expect(cache.reuse(padded,16000,evidence)).toBeNull()
 padded.fill(0,18000,18512)
 expect(cache.reuse(padded,16000,{...evidence,speechEndSample:18512})).toBeNull()
 expect(cache.reuse(padded,16000,{...evidence,speechSeconds:1.032})).toBeNull()
})

it('accepts punctuation-only agreement but never treats a changed negative or tense as stable',()=>{
 const cache=new RecognitionCheckpoint(), speech=audio.slice(0,16000)
 cache.remember(speech,16000,evidence,result)
 cache.remember(speech,16000,evidence,{...result,text:'今日は、行きません…'})
 expect(cache.reuse(audio,16000,evidence)?.text).toBe('今日は、行きません…')
 cache.clear();cache.remember(speech,16000,evidence,result)
 cache.remember(speech,16000,evidence,{...result,text:'今日は行きます。'})
 expect(cache.reuse(audio,16000,evidence)).toBeNull()
 cache.clear();cache.remember(speech,16000,evidence,result)
 cache.remember(speech,16000,evidence,{...result,text:'今日は行きませんでした。'})
 expect(cache.reuse(audio,16000,evidence)).toBeNull()
})

it.each([
 {name:'quiet extension',next:evidence,peak:0,expected:result},
 {name:'later speech end',next:{...evidence,speechEndSample:17000},peak:0,expected:null},
 {name:'longer speech',next:{...evidence,speechSeconds:1.05},peak:0,expected:null},
 {name:'unreported sound',next:evidence,peak:.2,expected:null},
 {name:'invalid sample',next:evidence,peak:NaN,expected:null}
])('checks the interval between agreeing previews: $name',({next,peak,expected})=>{
 const cache=new RecognitionCheckpoint(), padded=audio.slice()
 cache.remember(padded.slice(0,16000),16000,evidence,result)
 padded[16500]=peak
 cache.remember(padded.slice(0,17600),16000,next,result)
 expect(cache.reuse(padded,16000,next)).toEqual(expected)
})

it('limits a completed subsecond preview to its exact local final',()=>{
 const cache=new RecognitionCheckpoint()
 const engine={id:'speech',name:'speech',isOffline:true,warming:false,
  async initialize(){},async dispose(){},async processAudio(){return result}}
 const short=audio.slice(0,12288)
 short.fill(0,8192)
 const cue={segment:'tab:1',speechSeconds:.512,speechEndSample:8192,captureStartSample:0,captureEndSample:short.length}
 cache.remember(short,16000,cue,result,'ja',engine)
 expect(cache.reuse(short.slice(),16000,{...cue},'ja',engine)).toEqual(result)
 expect(cache.reuse(short,16000,cue,'ja')).toBeNull() // another preview
 expect(cache.reuse(short,16000,cue,'ja',{...engine})).toBeNull()
 expect(cache.reuse(short,16000,cue,'ja:terms',engine)).toBeNull()
 expect(cache.reuse(short,16000,{...cue,continuationExpected:true},'ja',engine)).toBeNull()
 engine.warming=true
 expect(cache.reuse(short,16000,cue,'ja',engine)).toBeNull()
 engine.warming=false
 const more=new Float32Array(short.length+1)
 more.set(short)
 expect(cache.reuse(more,16000,{...cue,captureEndSample:more.length},'ja',engine)).toBeNull()
 short[4000]=.3
 expect(cache.reuse(short,16000,cue,'ja',engine)).toBeNull()
 for(const invalid of [{...cue,captureStartSample:undefined},{...cue,captureEndSample:1},{...cue,speechSeconds:.7}]){
  cache.remember(short,16000,invalid,result,'ja',engine)
  expect(cache.reuse(short,16000,invalid,'ja',engine)).toBeNull()
 }
 cache.remember(short,16000,cue,{...result,isFinal:false},'ja',engine)
 expect(cache.reuse(short,16000,cue,'ja',engine)).toBeNull()
 engine.isOffline=false
 cache.remember(short,16000,cue,result,'ja',engine)
 engine.isOffline=true
 expect(cache.reuse(short,16000,cue,'ja',engine)).toBeNull()
})

it('never counts a short preview as a second vote for quiet growth',()=>{
 const cache=new RecognitionCheckpoint()
 const engine={id:'speech',name:'speech',isOffline:true,async initialize(){},async dispose(){},async processAudio(){return result}}
 const short=audio.slice(0,15872)
 const cue={segment:'tab:1',speechSeconds:.992,speechEndSample:short.length,captureStartSample:0,captureEndSample:short.length}
 const longer=new Float32Array(16000)
 longer.set(short)
 const padded=new Float32Array(24000)
 padded.set(longer)
 cache.remember(short,16000,cue,result,'ja',engine)
 cache.remember(longer,16000,{...cue,captureEndSample:longer.length},result,'ja',engine)
 expect(cache.reuse(padded,16000,{...cue,captureEndSample:padded.length},'ja',engine)).toBeNull()
})
