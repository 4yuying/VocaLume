import { expect, it } from 'vitest'
import { isDetachedJapaneseParticle, isImplausibleTranscript, isOutroArtifact } from './transcript-guard'
it('rejects a detached particle without suppressing genuine brief reactions or words', () => {
 for (const text of ['ど。', 'を', 'は']) expect(isDetachedJapaneseParticle(text)).toBe(true)
 for (const text of ['はい', 'え？', 'うん', '雨', 'どうぞ']) expect(isDetachedJapaneseParticle(text)).toBe(false)
})
it('rejects the short-audio repetition that blocked translation for a minute', () => {
 expect(isImplausibleTranscript('北朝鮮の中での'+ '国民の'.repeat(70), .8)).toBe(true)
 expect(isImplausibleTranscript('北朝鮮の挑発行為に対する日本政府や他国の反応が注目されます', 5.47)).toBe(false)
})
it('keeps brief repeated reactions and normal fast speech', () => {
 for(const text of ['ああああ！','やばいやばいやばい！','待って待って！']) expect(isImplausibleTranscript(text, .8)).toBe(false)
 expect(isImplausibleTranscript('ご視聴ありがとうございました', 2)).toBe(false)
})

it('preserves duration, punctuation and UTF-16 loop limits even for very short replies', () => {
  for (const seconds of [0, -1, Infinity, NaN]) expect(isImplausibleTranscript('OK', seconds)).toBe(true)
  for (const unit of ['ab', '行、く ', '📻']) {
    expect(isImplausibleTranscript(unit.repeat(12), 1)).toBe(false)
    expect(isImplausibleTranscript(unit.repeat(14), 1)).toBe(true)
    expect(isImplausibleTranscript(unit.repeat(14), 2)).toBe(false)
    expect(isImplausibleTranscript(unit.repeat(16), 2)).toBe(true)
  }
  const unique = Array.from({ length: 49 }, (_, i) => String.fromCharCode(0x4e00 + i)).join('')
  expect(isImplausibleTranscript(unique.slice(1), .25)).toBe(false)
  expect(isImplausibleTranscript(unique, .25)).toBe(true)
})

it('rejects a whole-transcript outro artifact but keeps genuine speech', () => {
  expect(isOutroArtifact('ご視聴ありがとうございました')).toBe(true)
  expect(isOutroArtifact('ご視聴ありがとうございました。')).toBe(true)
  expect(isOutroArtifact(' Thanks for watching! ')).toBe(true)
  // A phrase inside a longer utterance is real speech and must survive.
  expect(isOutroArtifact('今日もご視聴ありがとうございました、また明日ね')).toBe(false)
  expect(isOutroArtifact('ありがとうございます')).toBe(false)
  expect(isOutroArtifact('よろしくお願いします')).toBe(false)
  expect(isOutroArtifact('はい。')).toBe(false)
})

it('keeps an outro only with enough speech evidence for its own audio', async () => {
  const { isUnspokenOutro, speechEvidenceFor, OUTRO_MIN_SPEECH_SECONDS } = await import('./transcript-guard')
  expect(OUTRO_MIN_SPEECH_SECONDS).toBe(1.0)
  expect(isUnspokenOutro('ご視聴ありがとうございました', { speechSeconds: 1.98 })).toBe(false)
  expect(isUnspokenOutro('ご視聴ありがとうございました', { speechSeconds: 1.0 })).toBe(false)
  expect(isUnspokenOutro('ご視聴ありがとうございました', { speechSeconds: 0.13 })).toBe(true)
  expect(isUnspokenOutro('ご視聴ありがとうございました', { speechSeconds: 0 })).toBe(true)
  expect(isUnspokenOutro('ご視聴ありがとうございました')).toBe(true)
  expect(isUnspokenOutro('ご視聴ありがとうございました', { speechSeconds: Number.NaN })).toBe(true)
  // Evidence never affects other text.
  expect(isUnspokenOutro('こんにちは', { speechSeconds: 0 })).toBe(false)
  expect(isUnspokenOutro('こんにちは')).toBe(false)
})

it('accepts speech evidence only when it can describe the audio it arrived with', async () => {
  const { speechEvidenceFor } = await import('./transcript-guard')
  expect(speechEvidenceFor(1.5, 2)).toEqual({ speechSeconds: 1.5 })
  expect(speechEvidenceFor(0, 2)).toEqual({ speechSeconds: 0 })
  expect(speechEvidenceFor(2, 2)).toEqual({ speechSeconds: 2 })
  for (const value of [undefined, null, '1.5', -0.1, Number.NaN, Number.POSITIVE_INFINITY, { speechSeconds: 2 }, [2], 2.5]) {
    expect(speechEvidenceFor(value, 2)).toBeUndefined()
  }
  expect(speechEvidenceFor(1, Number.NaN)).toBeUndefined()
})

it('accepts continuity positions only when their duration matches this PCM window', async () => {
  const { speechEvidenceFor } = await import('./transcript-guard')
  const window = {segment:'session:1',speechEndSample:12000,captureStartSample:128000,captureEndSample:160000}
  expect(speechEvidenceFor(1,2,window)).toEqual({speechSeconds:1,...window})
  for(const value of [-1,Infinity,NaN,'128000',128001]) {
    expect(speechEvidenceFor(1,2,{...window,captureStartSample:value})?.captureStartSample).toBeUndefined()
  }
  expect(speechEvidenceFor(1,2,{captureStartSample:0,captureEndSample:32000})?.captureStartSample).toBeUndefined()
})

it('accepts a guided capture only with valid positions', async () => {
  const { speechEvidenceFor } = await import('./transcript-guard')
  const window = { segment: 'session:1', speechEndSample: 12000, captureStartSample: 128000, captureEndSample: 160000 }
  expect(speechEvidenceFor(1, 2, { ...window, guided: true })?.guided).toBe(true)
  expect(speechEvidenceFor(1, 2, { ...window, guided: 'true' })).not.toHaveProperty('guided')
  expect(speechEvidenceFor(1, 2, { ...window, captureEndSample: 1, guided: true })).not.toHaveProperty('guided')
})

it('accepts an extra look only in an open, guided caption', async () => {
  const { speechEvidenceFor } = await import('./transcript-guard')
  const window = { segment: 'session:1', speechEndSample: 12000, captureStartSample: 128000, captureEndSample: 160000 }
  expect(speechEvidenceFor(1, 2, { ...window, guided: true, glance: true })?.glance).toBe(true)
  for (const wrong of [{ guided: true, glance: true, final: true }, { guided: true, glance: 'true' }, { glance: true }]) {
    expect(speechEvidenceFor(1, 2, { ...window, ...wrong })).not.toHaveProperty('glance')
  }
})

it('rejects further video sign-offs and subtitle credits, not everyday farewells', () => {
  for (const text of ['また次回の動画でお会いしましょう。', 'ご視聴いただきありがとうございます', '字幕作成者 山田', '字幕 by someone', '作詞・作曲・編曲 初音ミク']) {
    expect(isOutroArtifact(text), text).toBe(true)
  }
  for (const text of ['またね', 'お疲れ様でした', 'おやすみなさい', 'ありがとうございました', '字幕を作るのは大変です', '次の動画もお楽しみにしてくれたら嬉しいな']) {
    expect(isOutroArtifact(text), text).toBe(false)
  }
})

it('requires a guided, verified capture window for the optional weak-onset flag', async () => {
  const { speechEvidenceFor } = await import('./transcript-guard')
  const w = { segment: 'x:2', speechEndSample: 24960, captureStartSample: 40000, captureEndSample: 80000,
    guided: true, fragmentedOnset: true }
  expect(speechEvidenceFor(.256, 2.5, w)?.fragmentedOnset).toBe(true)
  for (const delta of [{ guided: false }, { fragmentedOnset: 'true' }, { captureEndSample: 75000 }]) {
    expect(speechEvidenceFor(.256, 2.5, { ...w, ...delta })?.fragmentedOnset).toBeUndefined()
  }
  expect(speechEvidenceFor(.5, 2.5, w)?.fragmentedOnset).toBeUndefined()
})

it('validates capture length, speech time, quiet period and guided mode for a fading tail', async () => {
  const { speechEvidenceFor } = await import('./transcript-guard')
  const w = { segment: 't:2', speechEndSample: 20000, captureStartSample: 40000, captureEndSample: 80000,
    guided: true, faintTail: true }
  expect(speechEvidenceFor(.16, 2.5, w)?.faintTail).toBe(true)
  for (const delta of [{ guided: false }, { faintTail: 'true' }, { captureEndSample: 75000 }, { speechEndSample: 29000 }]) {
    expect(speechEvidenceFor(.16, 2.5, { ...w, ...delta })?.faintTail).toBeUndefined()
  }
  for (const value of [.032, .225, NaN]) expect(speechEvidenceFor(value, 2.5, w)?.faintTail).toBeUndefined()
})
