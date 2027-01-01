import type { SpeechEvidence } from '../types'

/** Isolated particles and incomplete question stems are not full Japanese
 * utterances. Keep short interjections, lexical kanji and connected speech. */
export function isDetachedJapaneseParticle(text: string): boolean {
  const compact = text.normalize('NFKC').trim().replace(/[。．.!！?？…]+$/u, '')
  return /^[どがのはをにへでもやぞぜ]$/u.test(compact)
}

/** Reject impossible short-window decoder loops; keep genuine brief reactions. */
export function isImplausibleTranscript(text: string, audioSeconds: number): boolean {
  if (!Number.isFinite(audioSeconds) || audioSeconds <= 0) return true
  const maxLength = Math.max(48, audioSeconds * 32 + 24)
  const maxLoop = Math.max(24, audioSeconds * 14)
  // Removing punctuation cannot lengthen the string. Any matched loop
  // is a substring, and all three lengths count UTF-16 code units.
  if (typeof text === 'string' && text.length <= maxLength && text.length <= maxLoop) return false
  const compact = text.replace(/[\p{P}\s]/gu, '')
  // Generous multilingual rate; this catches hundreds of symbols from <1s audio.
  if (compact.length > maxLength) return true
  if (compact.length <= maxLoop) return false
  const loop = /(.{2,24}?)\1{5,}/u.exec(compact)
  return !!loop && loop[0].length > maxLoop
}

/** Whisper's null output for audio without speech. Measured on this model: pure
 * digital silence and a speechless music bed both decode to these phrases with
 * `no_speech_prob` 0 and `avg_logprob` above -0.11, so neither confidence nor
 * amplitude separates them from genuine quiet speech. Only a transcript whose
 * entire content is one of these is rejected; a phrase inside a longer
 * utterance is kept. */
const OUTRO_ARTIFACTS = [
  'ご視聴ありがとうございました',
  'ご覧いただきありがとうございました',
  'チャンネル登録お願いします',
  'チャンネル登録をお願いします',
  // Further video sign-offs, some from the Japanese filter of
  // ionic-bond/stream-translator-gpt (MIT, Copyright (c) 2022 fortypercnt).
  // Everyday farewells such as またね or お疲れ様でした stay out: streamers say them.
  'ご視聴ありがとうございます',
  'ご視聴いただきありがとうございます',
  'ご視聴いただきありがとうございました',
  'ご視聴頂きありがとうございました',
  'ご覧いただきありがとうございます',
  '字幕視聴ありがとうございました',
  '動画をご覧頂きましてありがとうございました',
  '最後までご視聴いただきありがとうございます',
  '最後までご視聴いただきありがとうございました',
  '最後までご視聴頂きありがとうございました',
  '最後まで見ていただきありがとうございます',
  '次の動画でお会いしましょう',
  'また次の動画でお会いしましょう',
  'また次回の動画でお会いしましょう',
  '次の動画もお楽しみに',
  '次回もお楽しみに',
  'thanks for watching',
  'thank you for watching',
  'please subscribe'
]

/** Credit lines burned into training subtitles, matched as the whole transcript. */
const CREDIT_ARTIFACT = /^(?:字幕(?:作成|制作|提供)(?:者)?\s*[:：]?\s*\S{0,20}|この動画の字幕\S{0,20}|字幕\s*by\s*\S{1,30}|作詞\s*[・･/／、,，]?\s*作曲\s*[・･/／、,，]?\s*編曲.{0,30})$/iu

export function isOutroArtifact(text: string): boolean {
  const compact = text.trim().replace(/[\s。、．，.,!！?？…]+$/u, '').toLowerCase()
  return OUTRO_ARTIFACTS.includes(compact) || CREDIT_ARTIFACT.test(compact)
}

/** Voiced seconds a chunk needs before its outro transcript counts as spoken.
 * Declared in `tests/corpus/outro-rule.json` (`secondMethod.minVoicedSeconds`)
 * before the frozen outro set was measured; do not tune it on that set. */
export const OUTRO_MIN_SPEECH_SECONDS = 1.0

/** An outro transcript is kept only when the audio it came from carries enough
 * detected speech. Without evidence, as from a caller that has no voice
 * activity detector, it is rejected exactly as before. */
export function isUnspokenOutro(text: string, evidence?: SpeechEvidence): boolean {
  if (!isOutroArtifact(text)) return false
  return !(evidence && Number.isFinite(evidence.speechSeconds) && evidence.speechSeconds >= OUTRO_MIN_SPEECH_SECONDS)
}

/** Evidence from an untrusted message, or undefined when it cannot describe
 * this audio: not a number, negative, or longer than the audio itself. */
export function speechEvidenceFor(value: unknown, audioSeconds: number, window?: { segment?: unknown; speechEndSample?: unknown; captureStartSample?: unknown; captureEndSample?: unknown; continuationExpected?: unknown; guided?: unknown; fragmentedOnset?: unknown; faintTail?: unknown; glance?: unknown; final?: unknown }): SpeechEvidence | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined
  // The browser counts frames of this audio, so a larger value is not about it.
  if (!Number.isFinite(audioSeconds) || value > audioSeconds + 1e-6) return undefined
  const evidence: SpeechEvidence = { speechSeconds: value }
  if (typeof window?.segment === 'string' && window.segment.length > 0 && window.segment.length <= 200 &&
      typeof window.speechEndSample === 'number' && Number.isSafeInteger(window.speechEndSample) &&
      window.speechEndSample > 0 && window.speechEndSample <= Math.round(audioSeconds * 16000)) {
    evidence.segment = window.segment
    evidence.speechEndSample = window.speechEndSample
    const start = window.captureStartSample, end = window.captureEndSample
    if (typeof start === 'number' && typeof end === 'number' && Number.isSafeInteger(start) &&
        Number.isSafeInteger(end) && start >= 0 && end - start === Math.round(audioSeconds * 16000)) {
      evidence.captureStartSample = start
      evidence.captureEndSample = end
      if (typeof window.continuationExpected === 'boolean') evidence.continuationExpected = window.continuationExpected
      if (window.guided === true) {
        evidence.guided = true
        if (window.glance === true && window.final !== true) evidence.glance = true
        if (window.fragmentedOnset === true && value <= .32) evidence.fragmentedOnset = true
        if (window.faintTail === true && value >= .064 && value <= .224 &&
            end - start - window.speechEndSample >= 15360) evidence.faintTail = true
      }
    }
  }
  return evidence
}
