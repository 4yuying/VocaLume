import { CaptionLoopError } from '../engines/translator/caption-loop'
import {it, expect, vi} from 'vitest'
import {EventEmitter} from 'events'
import {StreamingProcessor, type StreamingDeps} from './StreamingProcessor'
import {LocalAgreement} from './LocalAgreement'
import {ContextBuffer} from './ContextBuffer'
import type {TranslateContext, GlossaryEntry} from '../engines/types'
import * as pressure from '../main/performance-state'

const evidence={segment:'1:1',speechSeconds:1,speechEndSample:16000}
const audio=new Float32Array(24000);audio.fill(.1,0,16000)
const finalAudio=new Float32Array(32000);finalAudio.set(audio)
function fixture(from: 'ja' | 'zh' = 'ja', serial = false, engine = 'hunyuan-mt-15') {
 let source=from==='ja'?'今日は遊びません。':'今天不會玩遊戲。'
 let glossary: GlossaryEntry[]=[]
 let finish!: (text:string)=>void, signal: AbortSignal | undefined
 const events: Array<{isInterim?:boolean;translatedText:string}>=[]
 const emitter=new EventEmitter();emitter.on('interim-result',r=>events.push(r));emitter.on('result',r=>events.push(r))
 const stt=vi.fn(async()=>({text:source,language:from,isFinal:true,timestamp:1}))
 const translate=vi.fn((_text:string,_from:string,_to:string,ctx?:TranslateContext)=>{
  signal=ctx?.signal
  return new Promise<string>(resolve=>{finish=resolve})
 })
 const translator={id:engine,translate,...(serial && {translateSimulMt:translate})}
 const translateFinal=vi.fn(async (): Promise<string> => from==='ja'?'今天不玩遊戲。':'今日はゲームをしません。')
 const contextBuffer=new ContextBuffer()
 const processor=new StreamingProcessor({
  emitter,agreement:new LocalAgreement(),contextBuffer,getSTTEngine:()=>({processAudio:stt}),
  getTranslator:()=>translator,getGlossary:()=>glossary,translateFinal,getSimulMtConfig:()=>({enabled:serial,waitK:3}),
  getSourceLanguage:()=>from,resolveTargetLanguage:()=>from==='ja'?'zh':'ja',incrementProcessing(){},decrementProcessing(){},getGeneration:()=>1
 } as unknown as StreamingDeps)
 return {processor,stt,translate,translateFinal,events,emitter,contextBuffer,finish:(s:string)=>finish(s),signal:()=>signal,
  setSource:(s:string)=>{source=s},setGlossary:(g:GlossaryEntry[])=>{glossary=g}}
}

for(const from of ['ja','zh'] as const)it(`prepares ${from} without publishing partial translation and reuses unchanged final audio`,async()=>{
 const f=fixture(from)
 try {
  await f.processor.processStreaming(audio,16000,evidence)
  expect(f.translate).toHaveBeenCalledOnce()
  expect(f.events.every(r=>!r.translatedText)).toBe(true)
  const final=await f.processor.prepareFinalStreaming(finalAudio,16000,evidence)
  expect(final?.sourceText).toBeTruthy();expect(f.stt).toHaveBeenCalledOnce()
  expect(f.signal()?.aborted).toBe(false)
  const expected=from==='ja'?'今天不玩遊戲。':'今日はゲームをしません。'
  f.finish(expected)
  expect((await final?.completion)?.translatedText).toBe(expected)
  expect(f.translateFinal).not.toHaveBeenCalled()
  expect(f.events.filter(r=>r.translatedText)).toHaveLength(1)
 } finally {f.processor.reset()}
})

it('the saved SimulMT setting also reuses the Japanese complete-sentence preparation', async () => {
 const f=fixture('ja',true)
 try {
  await f.processor.processStreaming(audio,16000,evidence)
  f.finish('今天不玩遊戲。')
  const result=await f.processor.finalizeStreaming(finalAudio,16000,evidence)
  expect(result?.translatedText).toBe('今天不玩遊戲。')
  expect(f.stt).toHaveBeenCalledOnce();expect(f.translate).toHaveBeenCalledOnce()
  expect(f.translateFinal).not.toHaveBeenCalled()
 } finally { f.processor.reset() }
})

it('does not pretranslate desktop rolling text until there is acoustic evidence of a pause', async () => {
 const f=fixture()
 const rolling=audio.subarray(0,16000)
 const desktopEvidence={...evidence,checkpointOnly:true as const,captureStartSample:0}
 const activeEvidence={...desktopEvidence,captureEndSample:rolling.length}
 const pausedEvidence={...desktopEvidence,captureEndSample:audio.length}
 try {
  await f.processor.processStreaming(rolling,16000,activeEvidence)
  await f.processor.processStreaming(rolling,16000,activeEvidence)
  expect(f.translate).not.toHaveBeenCalled()
  await f.processor.processStreaming(audio,16000,pausedEvidence)
  expect(f.translate).toHaveBeenCalledOnce()
  expect(f.events.every(result=>!result.translatedText)).toBe(true)
  f.finish('今天不玩遊戲。')
  expect((await f.processor.finalizeStreaming(audio,16000,pausedEvidence))?.translatedText).toBe('今天不玩遊戲。')
  expect(f.translateFinal).not.toHaveBeenCalled()
 } finally { f.processor.reset() }
})

it('stopping while a failed preparation settles does not launch a fallback translation', async () => {
 const f=fixture()
 try {
  await f.processor.processStreaming(audio,16000,evidence)
  const final=await f.processor.prepareFinalStreaming(finalAudio,16000,evidence)
  f.processor.reset(); f.finish('')
  expect(await final?.completion).toBeNull()
  expect(f.translateFinal).not.toHaveBeenCalled()
 } finally { f.processor.reset() }
})

it('a continued negation cancels preparation and translates the entire final source',async()=>{
 const f=fixture()
 try {
  await f.processor.processStreaming(audio,16000,evidence)
  f.setSource('今日は遊びませんと言ったけど、少しだけ遊びます。')
  const pending=await f.processor.prepareFinalStreaming(finalAudio,16000,{...evidence,speechSeconds:1.3,speechEndSample:28000})
  expect(f.signal()?.aborted).toBe(true)
  expect((await pending?.completion)?.translatedText).toBe('今天不玩遊戲。')
  expect(f.translateFinal).toHaveBeenCalledWith('今日は遊びませんと言ったけど、少しだけ遊びます。','ja','zh',undefined,undefined,undefined,undefined)
  f.finish('過期的候選譯文');await Promise.resolve();await Promise.resolve()
  expect(f.events.some(r=>r.translatedText==='過期的候選譯文')).toBe(false)
 } finally {f.processor.reset()}
})

it('changed terminology invalidates a candidate even if the final audio is unchanged',async()=>{
 const f=fixture()
 try {
  await f.processor.processStreaming(audio,16000,evidence)
  f.setGlossary([{source:'遊び',target:'遊玩'}])
  const final=await f.processor.prepareFinalStreaming(finalAudio,16000,evidence)
  expect(f.signal()?.aborted).toBe(true)
  await final?.completion
  expect(f.translateFinal).toHaveBeenCalledOnce()
  f.finish('舊詞庫');await Promise.resolve()
 } finally {f.processor.reset()}
})

it('failed preparation falls back once; session stop suppresses a promoted late result',async()=>{
 const f=fixture()
 try {
  await f.processor.processStreaming(audio,16000,evidence)
  f.finish('')
  expect((await f.processor.finalizeStreaming(finalAudio,16000,evidence))?.translatedText).toBe('今天不玩遊戲。')
  expect(f.translateFinal).toHaveBeenCalledOnce()
  await f.processor.processStreaming(audio,16000,{...evidence,segment:'1:2'})
  const final=await f.processor.prepareFinalStreaming(finalAudio,16000,{...evidence,segment:'1:2'})
  const count=f.events.length
  f.processor.reset();expect(f.signal()?.aborted).toBe(true)
  f.finish('已停止的譯文');await final?.completion
  expect(f.events).toHaveLength(count)
 } finally {f.processor.reset()}
})

it('hanging clauses and thermal pressure never start optional preparation',async()=>{
 const f=fixture()
 try {
  f.setSource('魚が逃げて。')
  await f.processor.processStreaming(audio,16000,evidence)
  expect(f.translate).not.toHaveBeenCalled()
  const monitor = new pressure.PerformanceMonitor()
  monitor.update({ thermalState: 'fair' })
  const policy = vi.spyOn(pressure, 'performanceState').mockImplementation(() => monitor.snapshot())
  try {
   f.setSource('魚が逃げてしまいました。')
   await f.processor.processStreaming(audio,16000,{...evidence,segment:'1:2'})
   expect(f.translate).not.toHaveBeenCalled()
  } finally {policy.mockRestore()}
 } finally {f.processor.reset()}
})

it.each(['plamo-3', 'hunyuan-mt-3'])('prepares unpunctuated Japanese on %s and confirms the final text independently', async engine => {
 const f = fixture('ja', true, engine)
 const checkpoint = { ...evidence, checkpointOnly:true as const, captureStartSample:0 }
 try {
  f.setSource('今日は遊びません')
  await f.processor.processStreaming(audio.subarray(0, 16000), 16000, { ...checkpoint, captureEndSample:16000 })
  expect(f.translate).not.toHaveBeenCalled()
  await f.processor.processStreaming(audio, 16000, { ...checkpoint, captureEndSample:audio.length, preparationOnly:true })
  expect(f.translate).toHaveBeenCalledOnce()
  expect(f.events.every(result => !result.translatedText)).toBe(true)
  f.finish('今天不玩遊戲。')
  const result = await f.processor.finalizeStreaming(finalAudio, 16000, { ...checkpoint, captureEndSample:finalAudio.length })
  expect(result?.translatedText).toBe('今天不玩遊戲。')
  expect(f.stt).toHaveBeenCalledTimes(3)
  expect(f.translateFinal).not.toHaveBeenCalled()
 } finally { f.processor.reset() }
})

it('prepares a PLaMo caption with the caption pairs the final would send and reuses it', async () => {
 const f = fixture('ja', false, 'plamo-3')
 const checkpoint = { ...evidence, checkpointOnly:true as const, captureStartSample:0 }
 try {
  f.contextBuffer.add('明日は配信します。', '明天會直播。')
  f.setSource('今日は遊びません')
  await f.processor.processStreaming(audio, 16000, { ...checkpoint, captureEndSample:audio.length, preparationOnly:true })
  expect(f.translate).toHaveBeenCalledOnce()
  expect(f.translate.mock.calls[0][3]?.previousSegments).toEqual([{ source:'明日は配信します。', translated:'明天會直播。' }])
  f.finish('今天不玩遊戲。')
  const result = await f.processor.finalizeStreaming(finalAudio, 16000, { ...checkpoint, captureEndSample:finalAudio.length })
  expect(result?.translatedText).toBe('今天不玩遊戲。')
  expect(f.translateFinal).not.toHaveBeenCalled()
 } finally { f.processor.reset() }
})

it('does not reuse a preparation made with different caption pairs', async () => {
 const f = fixture('ja', false, 'plamo-3')
 const checkpoint = { ...evidence, checkpointOnly:true as const, captureStartSample:0 }
 try {
  f.setSource('今日は遊びません')
  await f.processor.processStreaming(audio, 16000, { ...checkpoint, captureEndSample:audio.length, preparationOnly:true })
  expect(f.translate).toHaveBeenCalledOnce()
  f.contextBuffer.add('明日は配信します。', '明天會直播。')
  f.finish('沒有上下文的譯文')
  const result = await f.processor.finalizeStreaming(finalAudio, 16000, { ...checkpoint, captureEndSample:finalAudio.length })
  expect(f.translateFinal).toHaveBeenCalledOnce()
  expect(result?.translatedText).toBe('今天不玩遊戲。')
 } finally { f.processor.reset() }
})

it('discards a PLaMo desktop preparation when later speech changes the original', async () => {
 const f = fixture('ja', false, 'plamo-3')
 const checkpoint = { ...evidence, checkpointOnly:true as const, captureStartSample:0 }
 try {
  f.setSource('今日は遊びません')
  await f.processor.processStreaming(audio, 16000, { ...checkpoint, captureEndSample:audio.length, preparationOnly:true })
  expect(f.translate).toHaveBeenCalledOnce()
  f.setSource('今日は遊びませんと言ったけど、少しだけ遊びます。')
  await f.processor.finalizeStreaming(finalAudio, 16000, { ...checkpoint, captureEndSample:finalAudio.length })
  expect(f.signal()?.aborted).toBe(true)
  expect(f.translateFinal).toHaveBeenCalledWith('今日は遊びませんと言ったけど、少しだけ遊びます。','ja','zh',undefined,undefined,expect.any(AbortSignal),expect.any(Function))
  f.finish('過期的候選譯文')
  expect(f.events.some(result => result.translatedText === '過期的候選譯文')).toBe(false)
 } finally { f.processor.reset() }
})

it('does not retry an exhausted matching PLaMo preparation again at speech end', async () => {
  const f = fixture('ja', false, 'plamo-3')
  const failed = vi.fn()
  f.emitter.on('error', () => {}).on('translation-failed', failed)
  f.translate.mockRejectedValueOnce(new CaptionLoopError('Caption recovery failed'))
  try {
    await f.processor.processStreaming(audio, 16000, evidence)
    expect(await f.processor.finalizeStreaming(finalAudio, 16000, evidence)).toBeNull()
    expect(f.translate).toHaveBeenCalledOnce()
    expect(f.translateFinal).not.toHaveBeenCalled()
    expect(failed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ translatedText: '' }))
    f.setSource('明日も遊びません。')
    f.translateFinal.mockResolvedValueOnce('明天也不玩遊戲。')
    const next = await f.processor.finalizeStreaming(finalAudio, 16000, { ...evidence, segment: '1:2' })
    expect(next?.translatedText).toBe('明天也不玩遊戲。')
    expect(f.translateFinal).toHaveBeenCalledOnce()
  } finally { f.processor.reset() }
})

it('allows a different final to replace a failed PLaMo preparation', async () => {
  const f = fixture('ja', false, 'plamo-3')
  f.translate.mockRejectedValueOnce(new CaptionLoopError('Caption recovery failed'))
  try {
    await f.processor.processStreaming(audio, 16000, evidence)
    f.setSource('今日は遊びませんと言ったけど、少しだけ遊びます。')
    f.translateFinal.mockResolvedValueOnce('雖然說今天不玩，但還是玩一下。')
    const next = await f.processor.finalizeStreaming(finalAudio, 16000,
      { ...evidence, speechSeconds: 1.3, speechEndSample: 28000 })
    expect(next?.translatedText).toBe('雖然說今天不玩，但還是玩一下。')
    expect(f.translateFinal).toHaveBeenCalledOnce()
  } finally { f.processor.reset() }
})

for (const serial of [false, true]) it('isolates confirmed PLaMo speaker turns, pauses and streams, serial='+serial, async () => {
 const f=fixture('ja',serial,'plamo-3')
 const speaker=vi.spyOn(f.processor as unknown as {currentSpeaker():{speakerIndex:number}|null},'currentSpeaker')
 async function cue(label:number|null,stream:string,start:number) {
  speaker.mockReturnValue(label===null?null:{speakerIndex:label})
  await f.processor.finalizeStreaming(finalAudio,16000,{...evidence,segment:stream+':'+start,captureStartSample:start*16000,captureEndSample:(start+2)*16000})
  return f.contextBuffer.getContext().previousSegments.length
 }
 try {
  expect(await cue(0,'one',0)).toBe(1)
  expect(await cue(null,'one',2)).toBe(2)
  expect(await cue(1,'one',4)).toBe(1)
  expect(await cue(1,'one',14)).toBe(1)
  expect(await cue(1,'two',0)).toBe(1)
 } finally {f.processor.reset()}
})
