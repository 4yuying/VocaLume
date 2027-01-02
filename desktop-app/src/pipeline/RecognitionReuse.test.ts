import { EventEmitter } from 'events'
import { expect, it, vi } from 'vitest'
import { StreamingProcessor, type StreamingDeps } from './StreamingProcessor'
import { LocalAgreement } from './LocalAgreement'
import { ContextBuffer } from './ContextBuffer'
import { PerformanceMonitor } from '../main/performance-state'
import * as pressure from '../main/performance-state'
import type { STTResult } from '../engines/types'

function setup(serial=false) {
 let text='今日は配信しません。'
 const emitter=new EventEmitter(), finals: Array<{sourceText:string;timestamp:number}> = []
 emitter.on('result',result=>finals.push(result))
 const stt={id:'mlx-whisper',setVocabularyHints:vi.fn(),processAudio:vi.fn(async():Promise<STTResult>=>({text,language:'ja',isFinal:true,timestamp:1}))}
 const translate=async(source:string)=>'譯：'+source
 const translator={id:'hunyuan-mt-15',translate,...(serial&&{translateSimulMt:translate})}
 const p=new StreamingProcessor({emitter,agreement:new LocalAgreement(),contextBuffer:new ContextBuffer(),
  getSTTEngine:()=>stt,getTranslator:()=>translator,
  getGlossary:()=>[],getSourceLanguage:()=> 'ja',getSimulMtConfig:()=>({enabled:serial,waitK:3}),
  resolveTargetLanguage:()=> 'zh',incrementProcessing(){},decrementProcessing(){}
 } as unknown as StreamingDeps)
 return {p,stt,finals,setText:(value:string)=>{text=value}}
}

it('avoids repeated decode of identical voiced audio and retains the complete final negation',async()=>{
 const f=setup(), audio=new Float32Array(16000).fill(.1)
 const evidence={segment:'1:1',speechSeconds:1,speechEndSample:16000}
 try{
  await f.p.processStreaming(audio,16000,evidence)
  await f.p.processStreaming(audio.slice(),16000,evidence)
  const final=await f.p.finalizeStreaming(audio,16000,evidence)
  expect(final?.sourceText).toBe('今日は配信しません。')
  expect(final?.translatedText).toContain('しません')
  expect(f.stt.processAudio).toHaveBeenCalledTimes(1)
  expect(f.finals).toHaveLength(1)
 }finally{f.p.reset()}
})

it('uses this cue\'s recognition vocabulary and clears it before a new cue or context reset',async()=>{
 const f=setup(), audio=new Float32Array(16000).fill(.1)
 try{
  f.setText('コンマホ、カノマホローです。')
  await f.p.processStreaming(audio,16000,{segment:'1:1',speechSeconds:1,speechEndSample:16000})
  expect(f.stt.setVocabularyHints).toHaveBeenLastCalledWith([])
  f.setText('こんまほ、鹿乃まほろです。')
  await f.p.finalizeStreaming(audio,16000,{segment:'1:1',speechSeconds:1,speechEndSample:16000})
  expect(f.stt.setVocabularyHints).toHaveBeenLastCalledWith(['こんまほ','鹿乃まほろ'])
  f.setText('明日は休みます。')
  await f.p.processStreaming(audio,16000,{segment:'1:2',speechSeconds:1,speechEndSample:16000})
  expect(f.stt.setVocabularyHints).toHaveBeenLastCalledWith([])
  const count=f.stt.processAudio.mock.calls.length
  f.p.resetSourceContext()
  await f.p.finalizeStreaming(audio,16000,{segment:'1:2',speechSeconds:1,speechEndSample:16000})
  expect(f.stt.processAudio).toHaveBeenCalledTimes(count+1)
 }finally{f.p.reset()}
})

it('does not repopulate reset recognition context from an older in-flight result',async()=>{
 const f=setup(), audio=new Float32Array(16000).fill(.1)
 let finish!: (value:STTResult)=>void
 f.stt.processAudio.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve}))
 try{
  const pending=f.p.processStreaming(audio,16000,{segment:'1:1',speechSeconds:1,speechEndSample:16000})
  f.p.resetSourceContext()
  finish({text:'コンマホ、カノマホローです。',language:'ja',isFinal:true,timestamp:1})
  await pending
  await f.p.finalizeStreaming(audio,16000,{segment:'1:1',speechSeconds:1,speechEndSample:16000})
  expect(f.stt.setVocabularyHints).toHaveBeenLastCalledWith([])
  expect(f.stt.processAudio).toHaveBeenCalledTimes(2)
 }finally{f.p.reset()}
})

it('pauses optional previews at critical memory pressure while preserving every accepted final',async()=>{
 const monitor=new PerformanceMonitor();monitor.update({thermalState:'nominal',memoryPressure:'critical'})
 const spy=vi.spyOn(pressure,'performanceState').mockImplementation(()=>monitor.snapshot())
 const f=setup(), audio=new Float32Array(16000).fill(.1)
 try{
  expect(await f.p.processStreaming(audio,16000)).toBeNull()
  expect(f.stt.processAudio).not.toHaveBeenCalled()
  const completed=[]
  for(const text of ['今日は配信しません。','明日は九時からです。','また来てください。']){
   f.setText(text)
   const result=await f.p.prepareFinalStreaming(audio,16000)
   completed.push(result?.completion)
  }
  const results=await Promise.all(completed)
  expect(results.map(result=>result?.sourceText)).toEqual(['今日は配信しません。','明日は九時からです。','また来てください。'])
  expect(results.every(result=>result?.translatedText)).toBe(true)
  expect(f.finals).toHaveLength(3)
 }finally{f.p.reset();spy.mockRestore()}
})

it('interrupts an in-flight speculative decode when a final contains new speech', async () => {
 const f=setup(), audio=new Float32Array(16000).fill(.1)
 const current={segment:'capture:0',speechSeconds:1,speechEndSample:16000}
 let previewSignal: AbortSignal | undefined
 f.stt.processAudio.mockImplementationOnce(((_audio: Float32Array, _rate: number, _evidence: unknown, signal: AbortSignal) => {
  previewSignal=signal
  return new Promise(resolve=>signal.addEventListener('abort',()=>resolve(null),{once:true}))
 }) as unknown as () => Promise<STTResult>)
 try {
  const preview=f.p.processStreaming(audio,16000,current)
  f.p.interruptStreamingPreview(current)
  expect(previewSignal?.aborted).toBe(false)
  const finalEvidence={...current,speechSeconds:1.1,speechEndSample:17600}
  f.p.interruptStreamingPreview(finalEvidence)
  expect(previewSignal?.aborted).toBe(true)
  expect(await preview).toBeNull()
  const final=await f.p.finalizeStreaming(new Float32Array(17600).fill(.1),16000,finalEvidence)
  expect(final?.sourceText).toBe('今日は配信しません。')
  expect(f.stt.processAudio).toHaveBeenCalledTimes(2)
 } finally {f.p.reset()}
})

for(const samples of [16000,8192])it.each([true,false])('preserves adjacent speech on a preview hit (forced cut: %s), samples='+samples,async continuationExpected=>{
 const f=setup(), first=new Float32Array(32000).fill(.1), next=new Float32Array(samples).fill(.2)
 Object.assign(f.stt,{isOffline:true})
 const evidence={segment:'clip:2',speechSeconds:samples/16000,speechEndSample:samples,captureStartSample:32000,captureEndSample:32000+samples}
 const delay=vi.spyOn(f.p,'previewDelayMs').mockReturnValue(0)
 try{
  f.setText('魚が逃げて')
  await f.p.finalizeStreaming(first,16000,{segment:'clip:1',speechSeconds:2,speechEndSample:32000,
   captureStartSample:0,captureEndSample:32000,continuationExpected})
  f.setText('しまいました。')
  await f.p.processStreaming(next,16000,evidence)
  expect(f.stt.processAudio).toHaveBeenCalledTimes(2)
  f.setText('逃げてしまいました。')
  const final=await f.p.finalizeStreaming(next.slice(),16000,evidence)
  expect(f.stt.processAudio).toHaveBeenCalledTimes(continuationExpected ? 3 : 2)
  // A dependent auxiliary needs its subject in both cases. Only a forced cut
  // may add the previous PCM to this cue, regardless of the displayed text.
  const calls = f.stt.processAudio.mock.calls as unknown as Array<[Float32Array, number, object]>
  expect(calls[1]![0]).toBe(next)
  expect(calls[1]![2]).toEqual(evidence)
  if (continuationExpected) {
   const [joined,rate,joinedEvidence] = calls[2]!
   expect(rate).toBe(16000)
   expect(joined.length).toBe(first.length+next.length)
   expect(joined.subarray(0,first.length).every(sample=>sample===first[0])).toBe(true)
   expect(joined.subarray(first.length).every(sample=>sample===next[0])).toBe(true)
   expect(joinedEvidence).toEqual({...evidence,captureStartSample:0,speechEndSample:first.length+samples,speechSeconds:2+samples/16000})
  }
  expect(final?.sourceText).toBe('魚が逃げてしまいました。')
  expect(final?.translatedText).toContain('魚が逃げてしまいました。')
  expect(f.finals.map(r=>r.sourceText)).toEqual(['魚が逃げて','魚が逃げてしまいました。'])
 }finally{delay.mockRestore();f.p.reset()}
})

it('keeps an independent sentence separate on a normal pause with adjacent PCM',async()=>{
 const f=setup(), prior=new Float32Array(32000).fill(.1), next=new Float32Array(16000).fill(.2)
 const evidence={segment:'clip:2',speechSeconds:1,speechEndSample:16000,captureStartSample:32000,captureEndSample:48000}
 const delay=vi.spyOn(f.p,'previewDelayMs').mockReturnValue(0)
 try{
  f.setText('魚が逃げて')
  await f.p.finalizeStreaming(prior,16000,{segment:'clip:1',speechSeconds:2,speechEndSample:32000,
   captureStartSample:0,captureEndSample:32000,continuationExpected:false})
  f.setText('明日は休みます。')
  await f.p.processStreaming(next,16000,evidence)
  const final=await f.p.finalizeStreaming(next.slice(),16000,evidence)
  expect(f.stt.processAudio).toHaveBeenCalledTimes(2)
  expect(final?.sourceText).toBe('明日は休みます。')
  expect(f.finals.map(r=>r.sourceText)).toEqual(['魚が逃げて','明日は休みます。'])
 }finally{delay.mockRestore();f.p.reset()}
})

it.each([false,true])('applies the detached particle rule on cache hits without decoding again (serial: %s)',async serial=>{
 const audio=new Float32Array(16000).fill(.1)
 for(const continuationExpected of [false,true]){
  const f=setup(serial)
  const evidence={segment:'tab:0',speechSeconds:1,speechEndSample:16000,continuationExpected}
  try{
   f.setText('の')
   await f.p.processStreaming(audio,16000,evidence)
   const final=await f.p.finalizeStreaming(audio.slice(),16000,evidence)
   expect(f.stt.processAudio).toHaveBeenCalledOnce()
   if(continuationExpected) expect(final?.sourceText).toBe('の')
   else expect(final).toBeNull()
   expect(f.finals).toHaveLength(continuationExpected?1:0)
  }finally{f.p.reset()}
 }
})

it.each([false,true])('keeps four genuinely repeated cues separately correctable in one millisecond (serial: %s)',async serial=>{
 const f=setup(serial), audio=new Float32Array(16000).fill(.1)
 const clock=vi.spyOn(Date,'now').mockReturnValue(1000)
 try{
  for(let n=0;n<4;n++)await f.p.finalizeStreaming(audio,16000,{segment:'tab:'+n,speechSeconds:1,speechEndSample:16000})
  expect(f.stt.processAudio).toHaveBeenCalledTimes(4)
  expect(f.finals.map(r=>r.sourceText)).toEqual(Array(4).fill('今日は配信しません。'))
  expect(f.finals.map(r=>r.timestamp)).toEqual([1000,1001,1002,1003])
 }finally{clock.mockRestore();f.p.reset()}
})

it('keeps the next recognition locked and interruptible when an old preview returns after reset',async()=>{
 const f=setup(), audio=new Float32Array(16000).fill(.1)
 const old=Promise.withResolvers<STTResult>(), next=Promise.withResolvers<STTResult>()
 f.stt.processAudio.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise)
 const delay=vi.spyOn(f.p,'previewDelayMs').mockReturnValue(0)
 try{
  const first=f.p.processStreaming(audio,16000,{segment:'old:1',speechSeconds:1,speechEndSample:16000})
  const queued=f.p.finalizeStreaming(audio,16000,{segment:'old:1',speechSeconds:1,speechEndSample:16000})
  f.p.reset()
  const second=f.p.processStreaming(audio,16000,{segment:'new:1',speechSeconds:1,speechEndSample:16000})
  old.resolve({text:'前の発話',language:'ja',isFinal:true,timestamp:1})
  expect(await first).toBeNull()
  expect(await queued).toBeNull()
  expect(f.p.isLocked).toBe(true)
  f.p.interruptStreamingPreview()
  const call=f.stt.processAudio.mock.calls[1] as unknown as [Float32Array,number,unknown,AbortSignal]
  expect(call[3].aborted).toBe(true)
  next.resolve({text:'次の発話',language:'ja',isFinal:true,timestamp:2})
  expect(await second).toBeNull()
  expect(f.p.isLocked).toBe(false)
  expect(f.finals).toHaveLength(0)
 }finally{delay.mockRestore();f.p.reset()}
})

it.each([false,true])('drops abandoned preview hints when a new cue arrives without its final, serial=%s',async serial=>{
 const f=setup(serial),audio=new Float32Array(16000).fill(.1)
 const cue={speechSeconds:1,speechEndSample:16000}
 try{
  f.setText('コンマホ、カノマホローです。')
  await f.p.processStreaming(audio,16000,{...cue,segment:'a:1'})
  f.setText('明日は休みます。')
  const result=await f.p.finalizeStreaming(audio,16000,{...cue,segment:'b:1'})
  expect(f.stt.setVocabularyHints).toHaveBeenLastCalledWith([])
  expect(f.stt.processAudio).toHaveBeenCalledTimes(2)
  expect(result?.sourceText).toBe('明日は休みます。')
 }finally{f.p.reset()}
})
